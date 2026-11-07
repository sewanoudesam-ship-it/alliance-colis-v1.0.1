-- Freeze the legacy KYC write path after the canonical kyc_cases cutover.
-- Historical rows are preserved; no legacy row is rewritten or deleted.
-- Two legacy rows have no provable canonical case, so no synthetic mapping is created.

REVOKE INSERT, UPDATE, DELETE ON TABLE public.kyc_documents
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.kyc_reviews
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.review_legacy_kyc_document(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.kyc_documents DISABLE TRIGGER activate_role_trigger;
ALTER TABLE public.kyc_documents DISABLE TRIGGER kyc_notification_trigger;
ALTER TABLE public.kyc_documents DISABLE TRIGGER kyc_updated_at;
ALTER TABLE public.kyc_documents DISABLE TRIGGER validate_kyc_role_trigger;
ALTER TABLE public.kyc_documents DISABLE TRIGGER zz_enqueue_legacy_kyc_email;
