-- Alliance Colis — choix professionnel libre jusqu'à la première soumission KYC;
-- routage KYC uniquement Partners et journaux FCM idempotents par appareil.
BEGIN;

-- Les statuts post-soumission sont une preuve historique de soumission. Les
-- deux rejets automatiques sans reviewer (ancienne exclusivité sur brouillon)
-- restent volontairement non verrouillants.
UPDATE public.kyc_cases
SET submitted_at = COALESCE(reviewed_at, updated_at, created_at)
WHERE submitted_at IS NULL
  AND (
    status IN ('submitted', 'under_review', 'needs_correction', 'approved')
    OR (status = 'rejected' AND reviewed_by IS NOT NULL)
  );

-- Les anciens clics « devenir vendeur/coursier » ajoutaient un rôle pending
-- avant toute soumission. Retirer uniquement ces intentions non soumises afin
-- qu’elles ne verrouillent plus le parcours ni n’accordent un rôle métier.
UPDATE public.profiles AS p
SET roles = CASE
      WHEN pg_catalog.cardinality(pg_catalog.array_remove(pg_catalog.array_remove(p.roles, 'seller_pending'::public.user_role), 'courier_pending'::public.user_role)) = 0
        THEN ARRAY['customer'::public.user_role]
      ELSE pg_catalog.array_remove(pg_catalog.array_remove(p.roles, 'seller_pending'::public.user_role), 'courier_pending'::public.user_role)
    END,
    updated_at = pg_catalog.now()
WHERE ('seller_pending'::public.user_role = ANY(p.roles) OR 'courier_pending'::public.user_role = ANY(p.roles))
  AND NOT EXISTS (
    SELECT 1 FROM public.kyc_cases AS c
    WHERE c.user_id = p.id AND c.submitted_at IS NOT NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.kyc_documents AS d
    WHERE d.user_id = p.id
      AND (d.status IN ('pending'::public.kyc_status, 'approved'::public.kyc_status)
           OR (d.status = 'rejected'::public.kyc_status AND d.reviewed_by IS NOT NULL))
  );

-- Deux brouillons métier peuvent désormais coexister; une soumission réussie
-- applique ensuite le verrou dans les RPC ci-dessous.
DROP INDEX IF EXISTS public.kyc_cases_one_non_rejected_per_user;
CREATE UNIQUE INDEX kyc_cases_one_non_rejected_per_user
  ON public.kyc_cases(user_id, requested_role)
  WHERE status <> 'rejected';

CREATE OR REPLACE FUNCTION public.create_kyc_case_draft(p_requested_role public.user_role)
RETURNS public.kyc_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller_id uuid := (SELECT auth.uid());
  caller_roles public.user_role[];
  latest_case public.kyc_cases;
  next_revision integer;
BEGIN
  IF caller_id IS NULL THEN RAISE EXCEPTION 'KYC_AUTH_REQUIRED'; END IF;
  IF p_requested_role IS NULL OR p_requested_role NOT IN ('seller'::public.user_role, 'courier'::public.user_role) THEN
    RAISE EXCEPTION 'KYC_INVALID_TARGET';
  END IF;

  -- Sérialise les créations et soumissions concurrentes du même compte.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller_id::text, 734219));

  SELECT p.roles INTO caller_roles
  FROM public.profiles AS p
  WHERE p.id = caller_id AND p.is_active IS TRUE
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'KYC_ACTIVE_PROFILE_REQUIRED'; END IF;
  IF 'admin'::public.user_role = ANY(caller_roles) THEN RAISE EXCEPTION 'KYC_ADMIN_PROFILE_NOT_ELIGIBLE'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.users AS u
    WHERE u.id = caller_id AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'KYC_EMAIL_NOT_VERIFIED';
  END IF;

  -- La preuve de soumission (moderne ou dossier legacy réellement examiné)
  -- verrouille les deux appels, même si le statut final est rejeté.
  IF EXISTS (
    SELECT 1 FROM public.kyc_cases AS c
    WHERE c.user_id = caller_id AND c.requested_role <> p_requested_role
      AND c.submitted_at IS NOT NULL
  ) OR EXISTS (
    SELECT 1 FROM public.kyc_documents AS d
    WHERE d.user_id = caller_id AND d.requested_role <> p_requested_role
      AND (d.status IN ('pending'::public.kyc_status, 'approved'::public.kyc_status)
           OR (d.status = 'rejected'::public.kyc_status AND d.reviewed_by IS NOT NULL))
  ) THEN
    RAISE EXCEPTION 'KYC_PROFESSIONAL_CHOICE_LOCKED';
  END IF;

  IF p_requested_role = 'seller' AND (
    'courier'::public.user_role = ANY(caller_roles)
  ) THEN
    RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
  END IF;
  IF p_requested_role = 'courier' AND (
    'seller'::public.user_role = ANY(caller_roles)
  ) THEN
    RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
  END IF;

  SELECT c.* INTO latest_case
  FROM public.kyc_cases AS c
  WHERE c.user_id = caller_id AND c.requested_role = p_requested_role
  ORDER BY c.revision DESC
  LIMIT 1
  FOR UPDATE;
  IF FOUND AND latest_case.status <> 'rejected' THEN RETURN latest_case; END IF;

  IF EXISTS (
    SELECT 1 FROM public.kyc_documents AS d
    WHERE d.user_id = caller_id AND d.requested_role = p_requested_role
      AND d.status IN ('pending'::public.kyc_status, 'approved'::public.kyc_status)
  ) THEN
    RAISE EXCEPTION 'KYC_LEGACY_ACTIVE_OR_APPROVED_EXISTS';
  END IF;

  SELECT COALESCE(MAX(c.revision), 0) + 1 INTO next_revision
  FROM public.kyc_cases AS c
  WHERE c.user_id = caller_id AND c.requested_role = p_requested_role;
  INSERT INTO public.kyc_cases(user_id, requested_role, status, revision)
  VALUES (caller_id, p_requested_role, 'draft', next_revision)
  RETURNING * INTO latest_case;
  RETURN latest_case;
END;
$$;
REVOKE ALL ON FUNCTION public.create_kyc_case_draft(public.user_role) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_kyc_case_draft(public.user_role) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_kyc_case(p_case_id uuid)
RETURNS public.kyc_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller_id uuid := (SELECT auth.uid());
  caller_roles public.user_role[];
  result public.kyc_cases;
  v_phone text;
  v_missing text[] := ARRAY[]::text[];
BEGIN
  IF caller_id IS NULL THEN RAISE EXCEPTION 'KYC_AUTH_REQUIRED'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller_id::text, 734219));

  SELECT p.roles INTO caller_roles
  FROM public.profiles AS p
  WHERE p.id = caller_id AND p.is_active IS TRUE
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'KYC_ACTIVE_PROFILE_REQUIRED'; END IF;
  IF 'admin'::public.user_role = ANY(caller_roles) THEN RAISE EXCEPTION 'KYC_ADMIN_PROFILE_NOT_ELIGIBLE'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.users AS u
    WHERE u.id = caller_id AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'KYC_EMAIL_NOT_VERIFIED';
  END IF;

  SELECT c.* INTO result
  FROM public.kyc_cases AS c
  WHERE c.id = p_case_id AND c.user_id = caller_id
    AND c.status IN ('draft', 'needs_correction')
  FOR UPDATE;
  IF result.id IS NULL THEN RAISE EXCEPTION 'KYC_CASE_NOT_EDITABLE'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.kyc_cases AS c
    WHERE c.user_id = caller_id AND c.requested_role <> result.requested_role
      AND c.submitted_at IS NOT NULL
  ) OR EXISTS (
    SELECT 1 FROM public.kyc_documents AS d
    WHERE d.user_id = caller_id AND d.requested_role <> result.requested_role
      AND (d.status IN ('pending'::public.kyc_status, 'approved'::public.kyc_status)
           OR (d.status = 'rejected'::public.kyc_status AND d.reviewed_by IS NOT NULL))
  ) THEN
    RAISE EXCEPTION 'KYC_PROFESSIONAL_CHOICE_LOCKED';
  END IF;

  SELECT NULLIF(pg_catalog.btrim(COALESCE(p.phone, u.phone, u.raw_user_meta_data->>'phone')), '') INTO v_phone
  FROM public.profiles AS p
  JOIN auth.users AS u ON u.id = p.id
  WHERE p.id = caller_id;
  IF v_phone IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'phone'); END IF;

  IF result.requested_role = 'courier' THEN
    IF NULLIF(pg_catalog.btrim(result.residence_area), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'residence_area'); END IF;
    IF NULLIF(pg_catalog.btrim(result.vehicle_type), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'vehicle_type'); END IF;
    IF NULLIF(pg_catalog.btrim(result.emergency_contact_name), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'emergency_contact_name'); END IF;
    IF NULLIF(pg_catalog.btrim(result.emergency_contact_relation), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'emergency_contact_relation'); END IF;
    IF NULLIF(pg_catalog.btrim(result.emergency_contact_phone), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'emergency_contact_phone'); END IF;
  ELSE
    IF NULLIF(pg_catalog.btrim(result.shop_commune), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'shop_commune'); END IF;
    IF NULLIF(pg_catalog.btrim(result.shop_neighborhood), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'shop_neighborhood'); END IF;
    IF NULLIF(pg_catalog.btrim(result.shop_address), '') IS NULL THEN v_missing := pg_catalog.array_append(v_missing, 'shop_address'); END IF;
    IF result.shop_employee_count IS NULL OR result.shop_employee_count < 0 THEN v_missing := pg_catalog.array_append(v_missing, 'shop_employee_count'); END IF;
  END IF;

  IF result.requested_role = 'courier' AND NOT EXISTS (
    SELECT 1 FROM public.kyc_case_documents AS d
    WHERE d.case_id = result.id AND d.document_type IN ('identity_front', 'identity_back', 'selfie')
    GROUP BY d.case_id HAVING count(DISTINCT d.document_type) = 3
  ) THEN
    v_missing := pg_catalog.array_append(v_missing, 'identity_documents');
  END IF;
  IF result.requested_role = 'seller' AND NOT EXISTS (
    SELECT 1 FROM public.kyc_case_documents AS d
    WHERE d.case_id = result.id AND d.document_type IN ('identity_front', 'identity_back', 'selfie', 'shop_photo')
    GROUP BY d.case_id HAVING count(DISTINCT d.document_type) = 4
  ) THEN
    v_missing := pg_catalog.array_append(v_missing, 'identity_and_shop_documents');
  END IF;
  IF pg_catalog.cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION 'KYC_REQUIRED_FIELDS:%', pg_catalog.array_to_string(v_missing, ',');
  END IF;

  UPDATE public.kyc_cases AS c
  SET status = 'under_review',
      signup_phone = v_phone,
      emergency_contact_review_status = CASE WHEN c.requested_role = 'courier' THEN 'pending' ELSE c.emergency_contact_review_status END,
      emergency_contact_reviewed_by = CASE WHEN c.requested_role = 'courier' THEN NULL ELSE c.emergency_contact_reviewed_by END,
      emergency_contact_reviewed_at = CASE WHEN c.requested_role = 'courier' THEN NULL ELSE c.emergency_contact_reviewed_at END,
      emergency_contact_review_reason = CASE WHEN c.requested_role = 'courier' THEN NULL ELSE c.emergency_contact_review_reason END,
      submitted_at = COALESCE(c.submitted_at, pg_catalog.now()),
      updated_at = pg_catalog.now()
  WHERE c.id = result.id
  RETURNING c.* INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_kyc_case(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.submit_kyc_case(uuid) TO authenticated;

-- Les avis liés à un parcours KYC vont toujours dans Partners, quel que soit
-- le rôle encore attribué au profil; leur contenu privé n'est pas un signal de routage.
CREATE OR REPLACE FUNCTION public.classify_notification_surface()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_roles public.user_role[];
  v_professional boolean;
BEGIN
  IF NEW.type::text = 'kyc' OR NEW.reference_type IN ('kyc', 'kyc_case') THEN
    NEW.target_surface := 'professional';
    RETURN NEW;
  END IF;
  IF NEW.target_surface IS NOT NULL THEN RETURN NEW; END IF;

  SELECT roles INTO v_roles FROM public.profiles WHERE id = NEW.user_id;
  v_professional := v_roles IS NOT NULL AND (
    'seller'::public.user_role = ANY(v_roles)
    OR 'courier'::public.user_role = ANY(v_roles)
    OR 'seller_pending'::public.user_role = ANY(v_roles)
    OR 'courier_pending'::public.user_role = ANY(v_roles)
  );

  IF NEW.type::text = 'payment' THEN
    NEW.target_surface := 'customer';
  ELSIF NEW.type::text = 'wallet' AND v_professional THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.reference_type = 'scheduled_wallet_payout' AND v_professional THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.reference_type = 'delivery' AND v_roles IS NOT NULL
    AND 'courier'::public.user_role = ANY(v_roles) THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.reference_type = 'referral_campaign' AND v_professional THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.title IN ('Nouvelle commande reçue', 'Nouvelle commande à préparer')
    AND v_roles IS NOT NULL AND 'seller'::public.user_role = ANY(v_roles) THEN
    NEW.target_surface := 'professional';
  ELSE
    NEW.target_surface := 'customer';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.classify_notification_surface() FROM PUBLIC, anon, authenticated;

UPDATE public.notifications
SET target_surface = 'professional'
WHERE (type::text = 'kyc' OR reference_type IN ('kyc', 'kyc_case'))
  AND target_surface IS DISTINCT FROM 'professional';

-- Conserver la déduplication historique pour les autres canaux, mais donner
-- une clé distincte à chaque appareil FCM (provider_reference = device UUID).
ALTER TABLE public.notification_logs
  DROP CONSTRAINT IF EXISTS notification_logs_channel_check,
  ADD CONSTRAINT notification_logs_channel_check
    CHECK (channel = ANY (ARRAY['app'::text, 'email'::text, 'sms'::text, 'push'::text, 'fcm'::text])) NOT VALID,
  ADD CONSTRAINT notification_logs_fcm_reference_check
    CHECK (channel <> 'fcm' OR (notification_id IS NOT NULL AND provider_reference IS NOT NULL)) NOT VALID;
ALTER TABLE public.notification_logs VALIDATE CONSTRAINT notification_logs_channel_check;
ALTER TABLE public.notification_logs VALIDATE CONSTRAINT notification_logs_fcm_reference_check;

DROP INDEX IF EXISTS public.notification_logs_notification_channel_uidx;
CREATE UNIQUE INDEX notification_logs_notification_channel_uidx
  ON public.notification_logs(notification_id, channel)
  WHERE notification_id IS NOT NULL AND channel <> 'fcm';
CREATE UNIQUE INDEX notification_logs_fcm_device_uidx
  ON public.notification_logs(notification_id, channel, provider_reference)
  WHERE notification_id IS NOT NULL AND channel = 'fcm' AND provider_reference IS NOT NULL;

-- Ajuster les deux workers email existants au nouveau prédicat d'unicité.
CREATE OR REPLACE FUNCTION public.enqueue_kyc_case_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  event_status text;
  event_title text;
  event_message text;
  notification_row_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN event_status := NEW.status;
  ELSE
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
    event_status := NEW.status;
  END IF;
  IF event_status = 'draft' THEN RETURN NEW; END IF;
  IF event_status IN ('submitted', 'under_review') THEN
    event_title := 'Dossier KYC reçu';
    event_message := 'Votre dossier KYC a été reçu et est en attente de vérification par notre équipe.';
  ELSIF event_status = 'needs_correction' THEN
    event_title := 'Correction KYC demandée';
    event_message := COALESCE(NULLIF(NEW.decision_reason, ''), 'Une correction est nécessaire sur votre dossier KYC. Connectez-vous à Alliance Colis pour le corriger et le resoumettre.');
  ELSIF event_status = 'approved' THEN
    event_title := 'Dossier KYC approuvé';
    event_message := 'Votre dossier KYC a été approuvé par l’administration Alliance Colis.';
  ELSIF event_status = 'rejected' THEN
    event_title := 'Dossier KYC refusé';
    event_message := COALESCE(NULLIF(NEW.decision_reason, ''), 'Votre dossier KYC a été refusé. Connectez-vous à Alliance Colis pour consulter les remarques de l’administration.');
  ELSE RETURN NEW;
  END IF;
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id)
  VALUES (NEW.user_id, event_title, event_message, 'kyc'::public.notification_type, 'kyc_case', NEW.id)
  RETURNING id INTO notification_row_id;
  INSERT INTO public.notification_logs(user_id, notification_id, channel, status, next_attempt_at)
  VALUES (NEW.user_id, notification_row_id, 'email', 'pending', now())
  ON CONFLICT (notification_id, channel) WHERE notification_id IS NOT NULL AND channel <> 'fcm' DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_kyc_case_email() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enqueue_legacy_kyc_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  notification_row_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  SELECT n.id INTO notification_row_id
  FROM public.notifications AS n
  WHERE n.user_id = NEW.user_id AND n.reference_type = 'kyc' AND n.reference_id = NEW.id
  ORDER BY n.created_at DESC
  LIMIT 1;
  IF notification_row_id IS NOT NULL THEN
    INSERT INTO public.notification_logs(user_id, notification_id, channel, status, next_attempt_at)
    VALUES (NEW.user_id, notification_row_id, 'email', 'pending', pg_catalog.now())
    ON CONFLICT (notification_id, channel) WHERE notification_id IS NOT NULL AND channel <> 'fcm' DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_legacy_kyc_email() FROM PUBLIC, anon, authenticated, service_role;

-- Claim atomique du couple notification/appareil: un succès ne peut masquer
-- l'échec d'un autre appareil; les échecs et pending stale restent réessayables.
CREATE OR REPLACE FUNCTION public.claim_fcm_notification_delivery(
  p_notification_id uuid,
  p_user_id uuid,
  p_device_id uuid,
  p_stale_after_seconds integer DEFAULT 180
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  claimed_id uuid;
BEGIN
  IF p_notification_id IS NULL OR p_user_id IS NULL OR p_device_id IS NULL THEN
    RAISE EXCEPTION 'FCM_DELIVERY_KEY_REQUIRED';
  END IF;
  IF p_stale_after_seconds IS NULL OR p_stale_after_seconds < 30 OR p_stale_after_seconds > 3600 THEN
    RAISE EXCEPTION 'FCM_STALE_WINDOW_INVALID';
  END IF;

  INSERT INTO public.notification_logs AS existing_log
    (user_id, notification_id, channel, status, provider_reference, attempt_count, locked_at, next_attempt_at)
  VALUES
    (p_user_id, p_notification_id, 'fcm', 'pending', p_device_id::text, 1, pg_catalog.now(), pg_catalog.now())
  ON CONFLICT (notification_id, channel, provider_reference)
    WHERE notification_id IS NOT NULL AND channel = 'fcm' AND provider_reference IS NOT NULL
  DO UPDATE SET
    status = 'pending',
    error_message = NULL,
    sent_at = NULL,
    locked_at = pg_catalog.now(),
    next_attempt_at = pg_catalog.now(),
    created_at = pg_catalog.now(),
    attempt_count = existing_log.attempt_count + 1
  WHERE existing_log.status = 'failed'
     OR (existing_log.status = 'pending'
         AND COALESCE(existing_log.locked_at, existing_log.created_at)
             < pg_catalog.now() - pg_catalog.make_interval(secs => p_stale_after_seconds))
  RETURNING id INTO claimed_id;
  RETURN claimed_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_fcm_notification_delivery(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_fcm_notification_delivery(uuid, uuid, uuid, integer) TO service_role;

COMMIT;
