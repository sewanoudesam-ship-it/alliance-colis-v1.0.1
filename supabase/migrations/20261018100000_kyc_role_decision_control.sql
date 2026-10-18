-- Lot 3 — une décision KYC et l’activation d’un rôle professionnel passent
-- exclusivement par des RPC audités. Le modèle historique reste lisible et
-- soumissible, mais ses statuts ne sont plus modifiables directement.

BEGIN;

-- L’interface et le RPC d’attribution manuelle sont retirés : seul le KYC
-- approuvé peut activer seller/courier.
REVOKE ALL ON FUNCTION public.admin_set_profile_role(uuid, public.user_role)
  FROM PUBLIC, anon, authenticated, service_role;

-- KYC historique : seules les colonnes de soumission sont modifiables.
REVOKE INSERT, UPDATE ON TABLE public.kyc_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.kyc_documents TO authenticated;
GRANT INSERT (user_id, requested_role, document_type, document_url)
  ON TABLE public.kyc_documents TO authenticated;

DROP POLICY IF EXISTS kyc_documents_update_admin ON public.kyc_documents;

-- Le dossier moderne accepte les champs de formulaire; son état, sa cible,
-- son auteur et ses champs de décision restent serveur uniquement.
REVOKE INSERT, UPDATE ON TABLE public.kyc_cases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.kyc_cases TO authenticated;
GRANT INSERT (user_id, requested_role) ON TABLE public.kyc_cases TO authenticated;
GRANT UPDATE (
  vehicle_type, residence_area, emergency_contact_name,
  emergency_contact_relation, emergency_contact_phone,
  shop_commune, shop_neighborhood, shop_address, shop_employee_count
) ON TABLE public.kyc_cases TO authenticated;

DROP POLICY IF EXISTS kyc_cases_admin_update ON public.kyc_cases;
DROP POLICY IF EXISTS kyc_cases_update_own_draft_or_correction ON public.kyc_cases;
CREATE POLICY kyc_cases_update_own_draft_or_correction
ON public.kyc_cases
FOR UPDATE
TO authenticated
USING (user_id = auth.uid() AND status IN ('draft', 'needs_correction'))
WITH CHECK (user_id = auth.uid() AND status IN ('draft', 'needs_correction'));

-- Le client peut ajouter une version de pièce, mais ne peut ni la valider,
-- ni la rejeter, ni modifier les décisions déjà prises.
REVOKE INSERT, UPDATE ON TABLE public.kyc_case_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.kyc_case_documents TO authenticated;
GRANT INSERT (case_id, document_type, file_path, version)
  ON TABLE public.kyc_case_documents TO authenticated;
DROP POLICY IF EXISTS kyc_case_documents_update_own_correction ON public.kyc_case_documents;
DROP POLICY IF EXISTS kyc_case_documents_admin_update ON public.kyc_case_documents;

-- Les deux fonctions métier sont SECURITY DEFINER avec search_path vide et
-- objets explicitement qualifiés.
CREATE OR REPLACE FUNCTION private.kyc_required_documents_present(
  p_case_id uuid,
  p_requested_role public.user_role
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(
      CASE WHEN p_requested_role = 'seller'::public.user_role
        THEN ARRAY['identity_front', 'identity_back', 'selfie', 'shop_photo']::text[]
        ELSE ARRAY['identity_front', 'identity_back', 'selfie']::text[]
      END
    ) AS required(document_type)
    LEFT JOIN LATERAL (
      SELECT d.status
      FROM public.kyc_case_documents AS d
      WHERE d.case_id = p_case_id AND d.document_type = required.document_type
      ORDER BY d.version DESC
      LIMIT 1
    ) AS latest ON TRUE
    WHERE latest.status IS NULL
       OR latest.status NOT IN ('submitted', 'under_review', 'approved')
  );
$$;
REVOKE ALL ON FUNCTION private.kyc_required_documents_present(uuid, public.user_role)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_kyc_case(p_case_id uuid)
RETURNS public.kyc_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  result public.kyc_cases;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid()) AND p.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'KYC_ACTIVE_PROFILE_REQUIRED';
  END IF;
  UPDATE public.kyc_cases AS c
  SET status = 'under_review',
      submitted_at = COALESCE(c.submitted_at, pg_catalog.now()),
      updated_at = pg_catalog.now()
  WHERE c.id = p_case_id
    AND c.user_id = (SELECT auth.uid())
    AND c.status IN ('draft', 'needs_correction')
  RETURNING c.* INTO result;

  IF result.id IS NULL THEN
    RAISE EXCEPTION 'KYC_CASE_NOT_EDITABLE';
  END IF;
  IF NOT private.kyc_required_documents_present(result.id, result.requested_role) THEN
    RAISE EXCEPTION 'KYC_REQUIRED_DOCUMENTS_MISSING';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_kyc_case(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_kyc_case(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_kyc_case(
  p_case_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.kyc_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  result public.kyc_cases;
  target_roles public.user_role[];
  target_profile_active boolean;
  updated_count integer;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'KYC_ADMIN_REQUIRED'; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'needs_correction', 'rejected') THEN
    RAISE EXCEPTION 'KYC_INVALID_DECISION';
  END IF;
  IF p_decision IN ('needs_correction', 'rejected')
     AND NULLIF(pg_catalog.btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'KYC_REASON_REQUIRED';
  END IF;
  IF p_reason IS NOT NULL AND pg_catalog.length(p_reason) > 2000 THEN RAISE EXCEPTION 'KYC_REASON_TOO_LONG'; END IF;

  UPDATE public.kyc_cases AS c
  SET status = p_decision,
      decision_reason = NULLIF(pg_catalog.btrim(p_reason), ''),
      reviewed_by = (SELECT auth.uid()),
      reviewed_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  WHERE c.id = p_case_id
    AND c.status IN ('under_review', 'submitted')
  RETURNING c.* INTO result;
  IF result.id IS NULL THEN RAISE EXCEPTION 'KYC_CASE_NOT_REVIEWABLE'; END IF;
  IF p_decision = 'approved'
     AND NOT private.kyc_required_documents_present(result.id, result.requested_role) THEN
    RAISE EXCEPTION 'KYC_REQUIRED_DOCUMENTS_MISSING';
  END IF;

  INSERT INTO public.kyc_case_reviews(case_id, admin_id, decision, reason)
  VALUES (p_case_id, (SELECT auth.uid()), p_decision, NULLIF(pg_catalog.btrim(p_reason), ''));

  IF p_decision = 'approved' THEN
    SELECT p.roles, p.is_active INTO target_roles, target_profile_active
    FROM public.profiles AS p
    WHERE p.id = result.user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'KYC_PROFILE_NOT_FOUND'; END IF;
    IF target_profile_active IS NOT TRUE THEN RAISE EXCEPTION 'KYC_TARGET_PROFILE_INACTIVE'; END IF;
    IF 'admin'::public.user_role = ANY(target_roles) THEN
      RAISE EXCEPTION 'KYC_ADMIN_PROFILE_CANNOT_RECEIVE_PROFESSIONAL_ROLE';
    END IF;
    IF result.requested_role = 'seller' AND (
      'courier'::public.user_role = ANY(target_roles)
      OR 'courier_pending'::public.user_role = ANY(target_roles)
    ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;
    IF result.requested_role = 'courier' AND (
      'seller'::public.user_role = ANY(target_roles)
      OR 'seller_pending'::public.user_role = ANY(target_roles)
    ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;

    UPDATE public.profiles AS p
    SET roles = CASE
          WHEN result.requested_role = 'seller'
            THEN ARRAY['customer', 'seller']::public.user_role[]
          ELSE ARRAY['customer', 'courier']::public.user_role[]
        END,
        verified = TRUE,
        updated_at = pg_catalog.now()
    WHERE p.id = result.user_id;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 1 THEN RAISE EXCEPTION 'KYC_PROFILE_ACTIVATION_FAILED'; END IF;

    UPDATE public.kyc_case_documents AS d
    SET status = 'approved', reviewed_by = (SELECT auth.uid()), reviewed_at = pg_catalog.now()
    WHERE d.case_id = p_case_id AND d.status <> 'approved';
  ELSIF p_decision = 'needs_correction' THEN
    UPDATE public.kyc_case_documents AS d
    SET status = 'needs_correction',
        correction_reason = NULLIF(pg_catalog.btrim(p_reason), ''),
        reviewed_by = (SELECT auth.uid()), reviewed_at = pg_catalog.now()
    WHERE d.case_id = p_case_id AND d.status <> 'approved';
  ELSE
    UPDATE public.kyc_case_documents AS d
    SET status = 'rejected', reviewed_by = (SELECT auth.uid()), reviewed_at = pg_catalog.now()
    WHERE d.case_id = p_case_id AND d.status <> 'approved';
  END IF;

  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.review_kyc_case(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_kyc_case(uuid, text, text) TO authenticated;

-- Le déclencheur legacy ne peut activer un rôle que sur transition vers
-- approved; il refuse les profils admin et les rôles incompatibles.
CREATE OR REPLACE FUNCTION public.activate_role_after_kyc()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_roles public.user_role[];
  target_profile_active boolean;
  updated_count integer;
BEGIN
  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT p.roles, p.is_active INTO target_roles, target_profile_active
    FROM public.profiles AS p
    WHERE p.id = NEW.user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'KYC_PROFILE_NOT_FOUND'; END IF;
    IF target_profile_active IS NOT TRUE THEN RAISE EXCEPTION 'KYC_TARGET_PROFILE_INACTIVE'; END IF;
    IF 'admin'::public.user_role = ANY(target_roles) THEN
      RAISE EXCEPTION 'KYC_ADMIN_PROFILE_CANNOT_RECEIVE_PROFESSIONAL_ROLE';
    END IF;
    IF NEW.requested_role = 'seller' AND (
      'courier'::public.user_role = ANY(target_roles)
      OR 'courier_pending'::public.user_role = ANY(target_roles)
    ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;
    IF NEW.requested_role = 'courier' AND (
      'seller'::public.user_role = ANY(target_roles)
      OR 'seller_pending'::public.user_role = ANY(target_roles)
    ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;

    UPDATE public.profiles AS p
    SET roles = CASE
          WHEN NEW.requested_role = 'seller'
            THEN ARRAY['customer', 'seller']::public.user_role[]
          WHEN NEW.requested_role = 'courier'
            THEN ARRAY['customer', 'courier']::public.user_role[]
          ELSE p.roles
        END,
        verified = TRUE,
        updated_at = pg_catalog.now()
    WHERE p.id = NEW.user_id;
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> 1 THEN RAISE EXCEPTION 'KYC_PROFILE_ACTIVATION_FAILED'; END IF;

    INSERT INTO public.kyc_reviews (kyc_id, admin_id, decision)
    VALUES (NEW.id, NEW.reviewed_by, 'approved');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.activate_role_after_kyc() FROM PUBLIC, anon, authenticated, service_role;

-- Voie de décision exclusive pour la table KYC historique.
CREATE OR REPLACE FUNCTION public.review_legacy_kyc_document(
  p_document_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.kyc_documents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  document_row public.kyc_documents;
  target_roles public.user_role[];
  target_profile_active boolean;
  updated_row public.kyc_documents;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'KYC_ADMIN_REQUIRED'; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'KYC_INVALID_DECISION'; END IF;
  IF p_decision = 'rejected' AND NULLIF(pg_catalog.btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'KYC_REASON_REQUIRED';
  END IF;
  IF p_reason IS NOT NULL AND pg_catalog.length(p_reason) > 2000 THEN RAISE EXCEPTION 'KYC_REASON_TOO_LONG'; END IF;

  SELECT d.* INTO document_row
  FROM public.kyc_documents AS d
  WHERE d.id = p_document_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'KYC_LEGACY_NOT_FOUND'; END IF;
  IF document_row.status <> 'pending'::public.kyc_status THEN
    RAISE EXCEPTION 'KYC_LEGACY_NOT_REVIEWABLE';
  END IF;
  IF p_decision = 'approved'
     AND (NULLIF(pg_catalog.btrim(document_row.document_type), '') IS NULL
          OR NULLIF(pg_catalog.btrim(document_row.document_url), '') IS NULL) THEN
    RAISE EXCEPTION 'KYC_LEGACY_DOCUMENT_INCOMPLETE';
  END IF;

  IF p_decision = 'approved' THEN
    SELECT p.roles, p.is_active INTO target_roles, target_profile_active
    FROM public.profiles AS p
    WHERE p.id = document_row.user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'KYC_PROFILE_NOT_FOUND'; END IF;
    IF target_profile_active IS NOT TRUE THEN RAISE EXCEPTION 'KYC_TARGET_PROFILE_INACTIVE'; END IF;
    IF 'admin'::public.user_role = ANY(target_roles) THEN
      RAISE EXCEPTION 'KYC_ADMIN_PROFILE_CANNOT_RECEIVE_PROFESSIONAL_ROLE';
    END IF;
    IF document_row.requested_role = 'seller' AND (
      'courier'::public.user_role = ANY(target_roles)
      OR 'courier_pending'::public.user_role = ANY(target_roles)
    ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;
    IF document_row.requested_role = 'courier' AND (
      'seller'::public.user_role = ANY(target_roles)
      OR 'seller_pending'::public.user_role = ANY(target_roles)
    ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;
  END IF;

  UPDATE public.kyc_documents AS d
  SET status = p_decision::public.kyc_status,
      rejection_reason = CASE WHEN p_decision = 'rejected' THEN pg_catalog.btrim(p_reason) ELSE NULL END,
      reviewed_by = (SELECT auth.uid()),
      reviewed_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  WHERE d.id = p_document_id AND d.status = 'pending'::public.kyc_status
  RETURNING d.* INTO updated_row;
  IF updated_row.id IS NULL THEN RAISE EXCEPTION 'KYC_LEGACY_NOT_REVIEWABLE'; END IF;

  IF p_decision = 'rejected' THEN
    INSERT INTO public.kyc_reviews (kyc_id, admin_id, decision, comment)
    VALUES (p_document_id, (SELECT auth.uid()), 'rejected', pg_catalog.btrim(p_reason));
  END IF;
  RETURN updated_row;
END;
$$;
REVOKE ALL ON FUNCTION public.review_legacy_kyc_document(uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.review_legacy_kyc_document(uuid, text, text) TO authenticated;

-- The existing legacy trigger creates the in-app notification. This second
-- trigger queues that exact notification for the existing idempotent email worker.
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
  WHERE n.user_id = NEW.user_id
    AND n.reference_type = 'kyc'
    AND n.reference_id = NEW.id
  ORDER BY n.created_at DESC
  LIMIT 1;

  IF notification_row_id IS NOT NULL THEN
    INSERT INTO public.notification_logs(user_id, notification_id, channel, status, next_attempt_at)
    VALUES (NEW.user_id, notification_row_id, 'email', 'pending', pg_catalog.now())
    ON CONFLICT (notification_id, channel) WHERE notification_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_legacy_kyc_email() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS zz_enqueue_legacy_kyc_email ON public.kyc_documents;
CREATE TRIGGER zz_enqueue_legacy_kyc_email
AFTER INSERT OR UPDATE OF status ON public.kyc_documents
FOR EACH ROW EXECUTE FUNCTION public.enqueue_legacy_kyc_email();

REVOKE ALL ON FUNCTION public.review_legacy_kyc_document(uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.review_legacy_kyc_document(uuid, text, text) TO authenticated;

COMMIT;
