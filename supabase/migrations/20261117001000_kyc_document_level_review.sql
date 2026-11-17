-- Alliance Colis V1 — revue KYC document par document.
BEGIN;

CREATE OR REPLACE FUNCTION public.review_kyc_document(
  p_document_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.kyc_case_documents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  result public.kyc_case_documents;
  v_case public.kyc_cases;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'KYC_ADMIN_REQUIRED'; END IF;
  IF p_decision NOT IN ('approved', 'needs_correction', 'rejected') THEN RAISE EXCEPTION 'KYC_INVALID_DOCUMENT_DECISION'; END IF;
  IF p_decision <> 'approved' AND v_reason IS NULL THEN RAISE EXCEPTION 'KYC_DOCUMENT_REASON_REQUIRED'; END IF;

  SELECT c.* INTO v_case
  FROM public.kyc_cases c
  JOIN public.kyc_case_documents d ON d.case_id = c.id
  WHERE d.id = p_document_id;
  IF v_case.id IS NULL OR v_case.status NOT IN ('submitted', 'under_review') THEN RAISE EXCEPTION 'KYC_DOCUMENT_NOT_REVIEWABLE'; END IF;

  UPDATE public.kyc_case_documents d
  SET status = p_decision,
      correction_reason = CASE WHEN p_decision = 'approved' THEN NULL ELSE v_reason END,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE d.id = p_document_id
  RETURNING d.* INTO result;

  INSERT INTO public.kyc_case_reviews(case_id, document_id, admin_id, decision, reason)
  VALUES (v_case.id, p_document_id, auth.uid(), p_decision, v_reason);

  IF p_decision IN ('needs_correction', 'rejected') THEN
    UPDATE public.kyc_cases
    SET status = 'needs_correction', decision_reason = v_reason, updated_at = now()
    WHERE id = v_case.id;
  END IF;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.review_kyc_document(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_kyc_document(uuid, text, text) TO authenticated;

COMMIT;
