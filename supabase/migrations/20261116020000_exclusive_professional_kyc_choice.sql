-- Alliance Colis V1: choix professionnel exclusif vendeur/coursier.
-- Un utilisateur ne peut conserver qu'un seul dossier non refusé.
BEGIN;

-- Les données historiques incohérentes sont conservées, mais les dossiers
-- concurrents non approuvés sont clôturés comme refusés avec une raison explicite.
UPDATE public.kyc_cases AS c
SET status = 'rejected',
    decision_reason = 'Dossier clôturé automatiquement : un autre choix professionnel est déjà approuvé pour ce compte.',
    reviewed_at = COALESCE(c.reviewed_at, now()),
    updated_at = now()
WHERE c.status <> 'rejected'
  AND EXISTS (
    SELECT 1
    FROM public.kyc_cases AS winner
    WHERE winner.user_id = c.user_id
      AND winner.status = 'approved'
      AND winner.requested_role <> c.requested_role
  );

WITH ranked AS (
  SELECT id,
         row_number() OVER (PARTITION BY user_id ORDER BY created_at ASC, id ASC) AS position
  FROM public.kyc_cases
  WHERE status <> 'rejected'
)
UPDATE public.kyc_cases AS c
SET status = 'rejected',
    decision_reason = 'Dossier clôturé automatiquement : le premier choix professionnel du compte est exclusif.',
    reviewed_at = COALESCE(c.reviewed_at, now()),
    updated_at = now()
FROM ranked AS r
WHERE r.id = c.id AND r.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS kyc_cases_one_non_rejected_per_user
  ON public.kyc_cases(user_id)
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

  SELECT p.roles INTO caller_roles
  FROM public.profiles AS p
  WHERE p.id = caller_id AND p.is_active IS TRUE
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'KYC_ACTIVE_PROFILE_REQUIRED'; END IF;
  IF 'admin'::public.user_role = ANY(caller_roles) THEN RAISE EXCEPTION 'KYC_ADMIN_PROFILE_NOT_ELIGIBLE'; END IF;

  -- Le choix initial est exclusif dès la création du dossier, y compris après
  -- un refus : seul un changement administratif explicite peut le clôturer.
  IF EXISTS (
    SELECT 1 FROM public.kyc_cases AS other
    WHERE other.user_id = caller_id
      AND other.requested_role <> p_requested_role
  ) THEN
    RAISE EXCEPTION 'KYC_PROFESSIONAL_CHOICE_EXCLUSIVE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.kyc_documents AS other
    WHERE other.user_id = caller_id
      AND other.requested_role <> p_requested_role
  ) THEN
    RAISE EXCEPTION 'KYC_PROFESSIONAL_CHOICE_EXCLUSIVE';
  END IF;
  IF p_requested_role = 'seller' AND ('courier'::public.user_role = ANY(caller_roles) OR 'courier_pending'::public.user_role = ANY(caller_roles)) THEN
    RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
  END IF;
  IF p_requested_role = 'courier' AND ('seller'::public.user_role = ANY(caller_roles) OR 'seller_pending'::public.user_role = ANY(caller_roles)) THEN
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

COMMIT;
