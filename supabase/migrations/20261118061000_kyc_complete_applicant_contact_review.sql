BEGIN;

ALTER TABLE public.kyc_cases
  ADD COLUMN IF NOT EXISTS signup_phone text,
  ADD COLUMN IF NOT EXISTS emergency_contact_review_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS emergency_contact_reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS emergency_contact_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS emergency_contact_review_reason text;

ALTER TABLE public.kyc_cases
  DROP CONSTRAINT IF EXISTS kyc_cases_emergency_contact_review_status_check;
ALTER TABLE public.kyc_cases
  ADD CONSTRAINT kyc_cases_emergency_contact_review_status_check
  CHECK (emergency_contact_review_status IN ('pending', 'approved', 'needs_correction', 'rejected'));

UPDATE public.kyc_cases c
SET signup_phone = COALESCE(NULLIF(btrim(p.phone), ''), NULLIF(btrim(u.phone), ''), NULLIF(btrim(u.raw_user_meta_data->>'phone'), ''))
FROM public.profiles p
JOIN auth.users u ON u.id = p.id
WHERE c.user_id = p.id AND c.signup_phone IS NULL;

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
  SELECT c.* INTO result FROM public.kyc_cases c
  WHERE c.id = p_case_id AND c.user_id = auth.uid() AND c.status IN ('draft', 'needs_correction');
  IF result.id IS NULL THEN RAISE EXCEPTION 'KYC_CASE_NOT_EDITABLE'; END IF;

  SELECT NULLIF(btrim(COALESCE(p.phone, u.phone, u.raw_user_meta_data->>'phone')), '') INTO v_phone
  FROM public.profiles p JOIN auth.users u ON u.id = p.id WHERE p.id = result.user_id;
  IF v_phone IS NULL THEN v_missing := array_append(v_missing, 'phone'); END IF;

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
    SELECT 1 FROM public.kyc_case_documents d WHERE d.case_id = result.id AND d.document_type IN ('identity_front', 'identity_back', 'selfie')
    GROUP BY d.case_id HAVING count(DISTINCT d.document_type) = 3
  ) THEN v_missing := array_append(v_missing, 'identity_documents'); END IF;
  IF result.requested_role = 'seller' AND NOT EXISTS (
    SELECT 1 FROM public.kyc_case_documents d WHERE d.case_id = result.id AND d.document_type IN ('identity_front', 'identity_back', 'selfie', 'shop_photo')
    GROUP BY d.case_id HAVING count(DISTINCT d.document_type) = 4
  ) THEN v_missing := array_append(v_missing, 'identity_and_shop_documents'); END IF;
  IF cardinality(v_missing) > 0 THEN RAISE EXCEPTION 'KYC_REQUIRED_FIELDS:%', array_to_string(v_missing, ','); END IF;

  UPDATE public.kyc_cases c
  SET status = 'under_review',
      signup_phone = v_phone,
      emergency_contact_review_status = CASE WHEN c.requested_role = 'courier' THEN 'pending' ELSE c.emergency_contact_review_status END,
      emergency_contact_reviewed_by = CASE WHEN c.requested_role = 'courier' THEN NULL ELSE c.emergency_contact_reviewed_by END,
      emergency_contact_reviewed_at = CASE WHEN c.requested_role = 'courier' THEN NULL ELSE c.emergency_contact_reviewed_at END,
      emergency_contact_review_reason = CASE WHEN c.requested_role = 'courier' THEN NULL ELSE c.emergency_contact_review_reason END,
      submitted_at = COALESCE(c.submitted_at, now()), updated_at = now()
  WHERE c.id = result.id RETURNING c.* INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_kyc_emergency_contact(
  p_case_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.kyc_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  result public.kyc_cases;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'KYC_ADMIN_REQUIRED'; END IF;
  IF p_decision NOT IN ('approved', 'needs_correction', 'rejected') THEN RAISE EXCEPTION 'KYC_INVALID_CONTACT_DECISION'; END IF;
  IF p_decision <> 'approved' AND v_reason IS NULL THEN RAISE EXCEPTION 'KYC_CONTACT_REASON_REQUIRED'; END IF;

  SELECT c.* INTO result FROM public.kyc_cases c
  WHERE c.id = p_case_id AND c.status IN ('submitted', 'under_review');
  IF result.id IS NULL OR result.requested_role <> 'courier' THEN RAISE EXCEPTION 'KYC_CONTACT_NOT_REVIEWABLE'; END IF;

  UPDATE public.kyc_cases c
  SET emergency_contact_review_status = p_decision,
      emergency_contact_reviewed_by = auth.uid(),
      emergency_contact_reviewed_at = now(),
      emergency_contact_review_reason = v_reason,
      status = CASE WHEN p_decision IN ('needs_correction', 'rejected') THEN 'needs_correction' ELSE c.status END,
      decision_reason = CASE WHEN p_decision IN ('needs_correction', 'rejected') THEN v_reason ELSE c.decision_reason END,
      updated_at = now()
  WHERE c.id = p_case_id
  RETURNING c.* INTO result;

  INSERT INTO public.kyc_case_reviews(case_id, document_id, admin_id, decision, reason)
  VALUES (p_case_id, NULL, auth.uid(), p_decision, v_reason);
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.review_kyc_emergency_contact(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_kyc_emergency_contact(uuid, text, text) TO authenticated;

COMMIT;
