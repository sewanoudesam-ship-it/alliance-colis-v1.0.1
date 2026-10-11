-- Alliance Colis V1 — architecture KYC additive et resoumission ciblée.
-- Ne supprime ni ne transforme les tables KYC historiques.

BEGIN;

CREATE TABLE IF NOT EXISTS public.kyc_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requested_role public.user_role NOT NULL CHECK (requested_role IN ('seller'::public.user_role, 'courier'::public.user_role)),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'under_review', 'needs_correction', 'approved', 'rejected')),
  vehicle_type text,
  residence_area text,
  emergency_contact_name text,
  emergency_contact_relation text,
  emergency_contact_phone text,
  shop_commune text,
  shop_neighborhood text,
  shop_address text,
  shop_employee_count integer CHECK (shop_employee_count IS NULL OR shop_employee_count >= 0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES public.profiles(id),
  reviewed_at timestamptz,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, requested_role, revision)
);

CREATE TABLE IF NOT EXISTS public.kyc_case_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.kyc_cases(id) ON DELETE CASCADE,
  document_type text NOT NULL,
  storage_bucket text NOT NULL DEFAULT 'kyc',
  file_path text NOT NULL,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'under_review', 'approved', 'needs_correction', 'rejected')),
  correction_reason text,
  reviewed_by uuid REFERENCES public.profiles(id),
  reviewed_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, document_type, version)
);

CREATE TABLE IF NOT EXISTS public.kyc_case_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.kyc_cases(id) ON DELETE CASCADE,
  document_id uuid REFERENCES public.kyc_case_documents(id) ON DELETE SET NULL,
  admin_id uuid NOT NULL REFERENCES public.profiles(id),
  decision text NOT NULL CHECK (decision IN ('approved', 'needs_correction', 'rejected')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kyc_cases_user_role_latest_idx ON public.kyc_cases (user_id, requested_role, created_at DESC);
CREATE INDEX IF NOT EXISTS kyc_cases_status_idx ON public.kyc_cases (status, created_at ASC);
CREATE INDEX IF NOT EXISTS kyc_case_documents_case_idx ON public.kyc_case_documents (case_id, document_type, version DESC);
CREATE INDEX IF NOT EXISTS kyc_case_reviews_case_idx ON public.kyc_case_reviews (case_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.set_kyc_case_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS kyc_cases_updated_at ON public.kyc_cases;
CREATE TRIGGER kyc_cases_updated_at BEFORE UPDATE ON public.kyc_cases
FOR EACH ROW EXECUTE FUNCTION public.set_kyc_case_updated_at();

DROP TRIGGER IF EXISTS kyc_case_documents_updated_at ON public.kyc_case_documents;
CREATE TRIGGER kyc_case_documents_updated_at BEFORE UPDATE ON public.kyc_case_documents
FOR EACH ROW EXECUTE FUNCTION public.set_kyc_case_updated_at();

ALTER TABLE public.kyc_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kyc_case_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kyc_case_reviews ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.kyc_cases TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.kyc_case_documents TO authenticated;
GRANT SELECT ON public.kyc_case_reviews TO authenticated;

DROP POLICY IF EXISTS kyc_cases_select_own_or_admin ON public.kyc_cases;
CREATE POLICY kyc_cases_select_own_or_admin ON public.kyc_cases FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_admin_user());

DROP POLICY IF EXISTS kyc_cases_insert_own_draft ON public.kyc_cases;
CREATE POLICY kyc_cases_insert_own_draft ON public.kyc_cases FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() AND status = 'draft');

DROP POLICY IF EXISTS kyc_cases_update_own_draft_or_correction ON public.kyc_cases;
CREATE POLICY kyc_cases_update_own_draft_or_correction ON public.kyc_cases FOR UPDATE TO authenticated
USING (user_id = auth.uid() AND status IN ('draft', 'needs_correction'))
WITH CHECK (user_id = auth.uid() AND status IN ('draft', 'submitted'));

DROP POLICY IF EXISTS kyc_cases_admin_update ON public.kyc_cases;
CREATE POLICY kyc_cases_admin_update ON public.kyc_cases FOR UPDATE TO authenticated
USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS kyc_case_documents_select_own_or_admin ON public.kyc_case_documents;
CREATE POLICY kyc_case_documents_select_own_or_admin ON public.kyc_case_documents FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.kyc_cases c WHERE c.id = case_id AND (c.user_id = auth.uid() OR public.is_admin_user())));

DROP POLICY IF EXISTS kyc_case_documents_insert_own ON public.kyc_case_documents;
CREATE POLICY kyc_case_documents_insert_own ON public.kyc_case_documents FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM public.kyc_cases c WHERE c.id = case_id AND c.user_id = auth.uid() AND c.status IN ('draft', 'needs_correction')));

DROP POLICY IF EXISTS kyc_case_documents_update_own_correction ON public.kyc_case_documents;
CREATE POLICY kyc_case_documents_update_own_correction ON public.kyc_case_documents FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.kyc_cases c WHERE c.id = case_id AND c.user_id = auth.uid() AND c.status IN ('draft', 'needs_correction')))
WITH CHECK (EXISTS (SELECT 1 FROM public.kyc_cases c WHERE c.id = case_id AND c.user_id = auth.uid() AND c.status IN ('draft', 'needs_correction')));

DROP POLICY IF EXISTS kyc_case_documents_admin_update ON public.kyc_case_documents;
CREATE POLICY kyc_case_documents_admin_update ON public.kyc_case_documents FOR UPDATE TO authenticated
USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS kyc_case_reviews_select_admin ON public.kyc_case_reviews;
CREATE POLICY kyc_case_reviews_select_admin ON public.kyc_case_reviews FOR SELECT TO authenticated
USING (public.is_admin_user());

CREATE OR REPLACE FUNCTION public.submit_kyc_case(p_case_id uuid)
RETURNS public.kyc_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result public.kyc_cases;
BEGIN
  UPDATE public.kyc_cases c
  SET status = 'under_review', submitted_at = COALESCE(c.submitted_at, now()), updated_at = now()
  WHERE c.id = p_case_id AND c.user_id = auth.uid() AND c.status IN ('draft', 'needs_correction')
  RETURNING c.* INTO result;
  IF result.id IS NULL THEN RAISE EXCEPTION 'KYC_CASE_NOT_EDITABLE'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_kyc_case(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_kyc_case(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_kyc_case(p_case_id uuid, p_decision text, p_reason text DEFAULT NULL)
RETURNS public.kyc_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result public.kyc_cases;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'KYC_ADMIN_REQUIRED'; END IF;
  IF p_decision NOT IN ('approved', 'needs_correction', 'rejected') THEN RAISE EXCEPTION 'KYC_INVALID_DECISION'; END IF;
  IF p_decision IN ('needs_correction', 'rejected') AND NULLIF(trim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'KYC_REASON_REQUIRED'; END IF;

  UPDATE public.kyc_cases c
  SET status = p_decision, decision_reason = NULLIF(trim(p_reason), ''), reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
  WHERE c.id = p_case_id AND c.status IN ('under_review', 'submitted')
  RETURNING c.* INTO result;
  IF result.id IS NULL THEN RAISE EXCEPTION 'KYC_CASE_NOT_REVIEWABLE'; END IF;

  INSERT INTO public.kyc_case_reviews(case_id, admin_id, decision, reason)
  VALUES (p_case_id, auth.uid(), p_decision, NULLIF(trim(p_reason), ''));

  IF p_decision = 'approved' THEN
    UPDATE public.profiles p
    SET roles = CASE WHEN result.requested_role = 'seller' THEN array_append(array_remove(array_remove(p.roles, 'seller_pending'::public.user_role), 'customer'::public.user_role), 'seller'::public.user_role)
                     ELSE array_append(array_remove(array_remove(p.roles, 'courier_pending'::public.user_role), 'customer'::public.user_role), 'courier'::public.user_role) END,
        verified = true, updated_at = now()
    WHERE p.id = result.user_id AND NOT ('admin'::public.user_role = ANY(p.roles));
    UPDATE public.kyc_case_documents SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = now() WHERE case_id = p_case_id AND status <> 'approved';
  ELSIF p_decision = 'needs_correction' THEN
    UPDATE public.kyc_case_documents SET status = 'needs_correction', correction_reason = NULLIF(trim(p_reason), ''), reviewed_by = auth.uid(), reviewed_at = now() WHERE case_id = p_case_id AND status <> 'approved';
  ELSE
    UPDATE public.kyc_case_documents SET status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now() WHERE case_id = p_case_id AND status <> 'approved';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.review_kyc_case(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_kyc_case(uuid, text, text) TO authenticated;

COMMIT;
