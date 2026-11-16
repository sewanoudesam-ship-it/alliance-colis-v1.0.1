-- Alliance Colis V1 — durcissement KYC et annuaire utilisateurs admin.
BEGIN;

CREATE OR REPLACE FUNCTION public.submit_kyc_case(p_case_id uuid)
RETURNS public.kyc_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_catalog
AS $$
DECLARE
  result public.kyc_cases;
  v_phone text;
  v_missing text[] := ARRAY[]::text[];
BEGIN
  SELECT c.* INTO result
  FROM public.kyc_cases c
  WHERE c.id = p_case_id
    AND c.user_id = auth.uid()
    AND c.status IN ('draft', 'needs_correction');

  IF result.id IS NULL THEN
    RAISE EXCEPTION 'KYC_CASE_NOT_EDITABLE';
  END IF;

  SELECT NULLIF(btrim(COALESCE(p.phone, u.phone)), '') INTO v_phone
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.id = result.user_id;

  IF v_phone IS NULL THEN
    v_missing := array_append(v_missing, 'phone');
  END IF;

  IF result.requested_role = 'courier' THEN
    IF NULLIF(btrim(result.residence_area), '') IS NULL THEN v_missing := array_append(v_missing, 'residence_area'); END IF;
    IF NULLIF(btrim(result.vehicle_type), '') IS NULL THEN v_missing := array_append(v_missing, 'vehicle_type'); END IF;
    IF NULLIF(btrim(result.emergency_contact_name), '') IS NULL THEN v_missing := array_append(v_missing, 'emergency_contact_name'); END IF;
    IF NULLIF(btrim(result.emergency_contact_relation), '') IS NULL THEN v_missing := array_append(v_missing, 'emergency_contact_relation'); END IF;
    IF NULLIF(btrim(result.emergency_contact_phone), '') IS NULL THEN v_missing := array_append(v_missing, 'emergency_contact_phone'); END IF;
  ELSE
    IF NULLIF(btrim(result.shop_commune), '') IS NULL THEN v_missing := array_append(v_missing, 'shop_commune'); END IF;
    IF NULLIF(btrim(result.shop_neighborhood), '') IS NULL THEN v_missing := array_append(v_missing, 'shop_neighborhood'); END IF;
    IF NULLIF(btrim(result.shop_address), '') IS NULL THEN v_missing := array_append(v_missing, 'shop_address'); END IF;
    IF result.shop_employee_count IS NULL OR result.shop_employee_count < 0 THEN v_missing := array_append(v_missing, 'shop_employee_count'); END IF;
  END IF;

  IF result.requested_role = 'courier' AND NOT EXISTS (
    SELECT 1 FROM public.kyc_case_documents d
    WHERE d.case_id = result.id AND d.document_type IN ('identity_front', 'identity_back', 'selfie')
    GROUP BY d.case_id HAVING count(DISTINCT d.document_type) = 3
  ) THEN
    v_missing := array_append(v_missing, 'identity_documents');
  END IF;

  IF result.requested_role = 'seller' AND NOT EXISTS (
    SELECT 1 FROM public.kyc_case_documents d
    WHERE d.case_id = result.id AND d.document_type IN ('identity_front', 'identity_back', 'selfie', 'shop_photo')
    GROUP BY d.case_id HAVING count(DISTINCT d.document_type) = 4
  ) THEN
    v_missing := array_append(v_missing, 'identity_and_shop_documents');
  END IF;

  IF cardinality(v_missing) > 0 THEN
    RAISE EXCEPTION 'KYC_REQUIRED_FIELDS:%', array_to_string(v_missing, ',');
  END IF;

  UPDATE public.kyc_cases c
  SET status = 'under_review', submitted_at = COALESCE(c.submitted_at, now()), updated_at = now()
  WHERE c.id = result.id
  RETURNING c.* INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_kyc_case(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_kyc_case(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_admin_user_directory()
RETURNS TABLE(
  id uuid,
  full_name text,
  email text,
  phone text,
  roles public.user_role[],
  is_active boolean,
  email_confirmed boolean,
  email_confirmed_at timestamptz,
  address text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, auth, pg_catalog
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, u.email),
    COALESCE(p.phone, u.phone),
    p.roles,
    p.is_active,
    (u.email_confirmed_at IS NOT NULL),
    u.email_confirmed_at,
    COALESCE(
      (SELECT NULLIF(btrim(c.shop_address), '') FROM public.kyc_cases c WHERE c.user_id = p.id AND c.shop_address IS NOT NULL ORDER BY c.created_at DESC LIMIT 1),
      (SELECT NULLIF(btrim(c.residence_area), '') FROM public.kyc_cases c WHERE c.user_id = p.id AND c.residence_area IS NOT NULL ORDER BY c.created_at DESC LIMIT 1)
    ),
    p.created_at
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE u.deleted_at IS NULL
  ORDER BY p.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_admin_user_directory() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_admin_user_directory() TO authenticated;

COMMIT;
