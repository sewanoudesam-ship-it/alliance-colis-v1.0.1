-- Advisor hardening: safe, idempotent, non-destructive.
-- This migration preserves existing business predicates and API RPC contracts.

-- 1) Cover every foreign key reported by the Supabase performance advisor.
CREATE INDEX IF NOT EXISTS idx_deliveries_origin_shop_id
  ON public.deliveries (origin_shop_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_origin_warehouse_id
  ON public.deliveries (origin_warehouse_id);
CREATE INDEX IF NOT EXISTS idx_delivery_incidents_resolved_by
  ON public.delivery_incidents (resolved_by);
CREATE INDEX IF NOT EXISTS idx_delivery_quotes_origin_warehouse_id
  ON public.delivery_quotes (origin_warehouse_id);
CREATE INDEX IF NOT EXISTS idx_delivery_requests_order_id
  ON public.delivery_requests (order_id);
CREATE INDEX IF NOT EXISTS idx_kyc_case_documents_reviewed_by
  ON public.kyc_case_documents (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_kyc_case_reviews_admin_id
  ON public.kyc_case_reviews (admin_id);
CREATE INDEX IF NOT EXISTS idx_kyc_case_reviews_document_id
  ON public.kyc_case_reviews (document_id);
CREATE INDEX IF NOT EXISTS idx_kyc_cases_reviewed_by
  ON public.kyc_cases (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_payment_event_history_actor_id
  ON public.payment_event_history (actor_id);
CREATE INDEX IF NOT EXISTS idx_product_status_audit_actor_id
  ON public.product_status_audit (actor_id);
CREATE INDEX IF NOT EXISTS idx_product_status_audit_product_id
  ON public.product_status_audit (product_id);
CREATE INDEX IF NOT EXISTS idx_shop_status_audit_actor_id
  ON public.shop_status_audit (actor_id);
CREATE INDEX IF NOT EXISTS idx_shop_status_audit_shop_id
  ON public.shop_status_audit (shop_id);
CREATE INDEX IF NOT EXISTS idx_wallet_withdrawal_audit_admin_id
  ON public.wallet_withdrawal_audit (admin_id);
CREATE INDEX IF NOT EXISTS idx_wallet_withdrawal_requests_account_id
  ON public.wallet_withdrawal_requests (account_id);

-- 2) Make intentional service-only tables explicit to the advisor.
-- RLS already denied anon/authenticated access because no policies existed.
-- These policies preserve that deny-by-default behavior while service_role
-- remains unaffected because it bypasses RLS in Supabase.
DO $advisor_deny$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'delivery_confirmation_tokens',
    'feexpay_payout_attempts',
    'payment_event_history',
    'scheduled_wallet_payouts',
    'wallet_withdrawal_accounts',
    'wallet_withdrawal_audit',
    'wallet_withdrawal_requests'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS advisor_deny_api_roles ON public.%I', v_table);
    EXECUTE format(
      'CREATE POLICY advisor_deny_api_roles ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
      v_table
    );
  END LOOP;
END
$advisor_deny$;

-- 3) Remove per-row auth.uid() evaluation from existing public policies.
-- Only the evaluation strategy changes: auth.uid() becomes a statement-level
-- InitPlan expression. The predicate and its authorization semantics remain
-- identical. Policies already using a SELECT wrapper may receive a harmless
-- nested wrapper and remain semantically equivalent.
DO $advisor_rls$
DECLARE
  p record;
  v_qual text;
  v_with_check text;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') ILIKE '%auth.uid()%'
        OR coalesce(with_check, '') ILIKE '%auth.uid()%'
      )
  LOOP
    v_qual := CASE
      WHEN p.qual IS NULL THEN NULL
      ELSE replace(p.qual, 'auth.uid()', '(select auth.uid())')
    END;
    v_with_check := CASE
      WHEN p.with_check IS NULL THEN NULL
      ELSE replace(p.with_check, 'auth.uid()', '(select auth.uid())')
    END;

    IF v_qual IS NOT NULL THEN
      EXECUTE format(
        'ALTER POLICY %I ON %I.%I USING %s',
        p.policyname, p.schemaname, p.tablename, v_qual
      );
    END IF;

    IF v_with_check IS NOT NULL THEN
      EXECUTE format(
        'ALTER POLICY %I ON %I.%I WITH CHECK %s',
        p.policyname, p.schemaname, p.tablename, v_with_check
      );
    END IF;
  END LOOP;
END
$advisor_rls$;
