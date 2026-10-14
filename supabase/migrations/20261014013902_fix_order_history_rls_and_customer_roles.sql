-- Alliance Colis V1: fix order history RLS recursion and preserve customer role.
-- Safe scope: customer/seller/courier profiles only; admins are explicitly excluded.

BEGIN;

-- The previous customer order_items policy queried orders while the seller
-- orders policy queried order_items, causing PostgreSQL error 42P17 when the
-- frontend selected orders with nested order_items(*).
CREATE OR REPLACE FUNCTION public.is_order_customer(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.orders o
    WHERE o.id = p_order_id
      AND o.customer_id = (SELECT auth.uid())
  );
$$;

REVOKE ALL ON FUNCTION public.is_order_customer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_order_customer(uuid) TO authenticated;

DROP POLICY IF EXISTS customer_order_items_access ON public.order_items;
CREATE POLICY customer_order_items_access
ON public.order_items
FOR SELECT
TO authenticated
USING (public.is_order_customer(order_id));

-- Refuse an impossible pre-existing state before repairing roles.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE NOT ('admin'::public.user_role = ANY (roles))
      AND 'seller'::public.user_role = ANY (roles)
      AND 'courier'::public.user_role = ANY (roles)
  ) THEN
    RAISE EXCEPTION 'ROLE_CONFLICT_SELLER_COURIER_EXISTS';
  END IF;
END;
$$;

-- Repair only non-admin professional profiles that lost customer during the
-- buggy KYC activation. Keep seller/courier mutually exclusive.
UPDATE public.profiles
SET roles = CASE
  WHEN 'seller'::public.user_role = ANY (roles)
    THEN ARRAY['customer','seller']::public.user_role[]
  WHEN 'courier'::public.user_role = ANY (roles)
    THEN ARRAY['customer','courier']::public.user_role[]
  ELSE roles
END,
updated_at = now()
WHERE NOT ('admin'::public.user_role = ANY (roles))
  AND NOT ('customer'::public.user_role = ANY (roles))
  AND (
    'seller'::public.user_role = ANY (roles)
    OR 'courier'::public.user_role = ANY (roles)
  );

-- Future KYC approvals preserve the customer capability and reject an
-- incompatible seller/courier transition instead of silently overwriting it.
CREATE OR REPLACE FUNCTION public.review_kyc_case(
  p_case_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.kyc_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result public.kyc_cases;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'KYC_ADMIN_REQUIRED';
  END IF;
  IF p_decision NOT IN ('approved', 'needs_correction', 'rejected') THEN
    RAISE EXCEPTION 'KYC_INVALID_DECISION';
  END IF;
  IF p_decision IN ('needs_correction', 'rejected')
     AND NULLIF(trim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'KYC_REASON_REQUIRED';
  END IF;

  UPDATE public.kyc_cases c
  SET status = p_decision,
      decision_reason = NULLIF(trim(p_reason), ''),
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE c.id = p_case_id
    AND c.status IN ('under_review', 'submitted')
  RETURNING c.* INTO result;

  IF result.id IS NULL THEN
    RAISE EXCEPTION 'KYC_CASE_NOT_REVIEWABLE';
  END IF;

  INSERT INTO public.kyc_case_reviews(case_id, admin_id, decision, reason)
  VALUES (p_case_id, auth.uid(), p_decision, NULLIF(trim(p_reason), ''));

  IF p_decision = 'approved' THEN
    IF result.requested_role = 'seller'
       AND EXISTS (
         SELECT 1 FROM public.profiles p
         WHERE p.id = result.user_id
           AND 'courier'::public.user_role = ANY (p.roles)
       ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;
    IF result.requested_role = 'courier'
       AND EXISTS (
         SELECT 1 FROM public.profiles p
         WHERE p.id = result.user_id
           AND 'seller'::public.user_role = ANY (p.roles)
       ) THEN
      RAISE EXCEPTION 'KYC_ROLE_CONFLICT_SELLER_COURIER';
    END IF;

    UPDATE public.profiles p
    SET roles = CASE
      WHEN result.requested_role = 'seller'
        THEN ARRAY['customer','seller']::public.user_role[]
      ELSE ARRAY['customer','courier']::public.user_role[]
    END,
    verified = true,
    updated_at = now()
    WHERE p.id = result.user_id
      AND NOT ('admin'::public.user_role = ANY (p.roles));

    UPDATE public.kyc_case_documents
    SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
    WHERE case_id = p_case_id AND status <> 'approved';
  ELSIF p_decision = 'needs_correction' THEN
    UPDATE public.kyc_case_documents
    SET status = 'needs_correction',
        correction_reason = NULLIF(trim(p_reason), ''),
        reviewed_by = auth.uid(),
        reviewed_at = now()
    WHERE case_id = p_case_id AND status <> 'approved';
  ELSE
    UPDATE public.kyc_case_documents
    SET status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now()
    WHERE case_id = p_case_id AND status <> 'approved';
  END IF;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.review_kyc_case(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_kyc_case(uuid, text, text) TO authenticated;

COMMIT;
