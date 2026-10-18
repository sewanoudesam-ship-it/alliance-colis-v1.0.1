-- Lot 3 — une seule demande active par utilisateur/rôle entre les modèles KYC.
-- Les dossiers legacy restent consultables et traitables par leur RPC dédié,
-- mais les nouveaux dossiers passent par une création serveur sérialisée.
BEGIN;

REVOKE INSERT ON TABLE public.kyc_documents FROM PUBLIC, anon, authenticated;
REVOKE INSERT (user_id, requested_role, document_type, document_url)
  ON TABLE public.kyc_documents FROM authenticated;
REVOKE INSERT ON TABLE public.kyc_cases FROM PUBLIC, anon, authenticated;
REVOKE INSERT (user_id, requested_role) ON TABLE public.kyc_cases FROM authenticated;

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
  IF p_requested_role = 'seller' AND (
    'courier'::public.user_role = ANY(caller_roles)
    OR 'courier_pending'::public.user_role = ANY(caller_roles)
  ) THEN
    RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
  END IF;
  IF p_requested_role = 'courier' AND (
    'seller'::public.user_role = ANY(caller_roles)
    OR 'seller_pending'::public.user_role = ANY(caller_roles)
  ) THEN
    RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.kyc_documents AS d
    WHERE d.user_id = caller_id
      AND d.requested_role = p_requested_role
      AND d.status IN ('pending'::public.kyc_status, 'approved'::public.kyc_status)
  ) THEN
    RAISE EXCEPTION 'KYC_LEGACY_ACTIVE_OR_APPROVED_EXISTS';
  END IF;

  SELECT c.* INTO latest_case
  FROM public.kyc_cases AS c
  WHERE c.user_id = caller_id AND c.requested_role = p_requested_role
  ORDER BY c.revision DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND AND latest_case.status <> 'rejected' THEN
    RETURN latest_case;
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
