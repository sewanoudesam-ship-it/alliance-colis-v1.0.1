BEGIN;

-- Payout state transitions are only allowed through the validated Edge Functions.
-- The Edge Functions authenticate administrators, re-read FeexPay status, and pass
-- the verified administrator id for audit; browser clients must not call these RPCs.
REVOKE ALL ON FUNCTION public.start_feexpay_payout(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_feexpay_payout(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)
  TO service_role;

DO $$
BEGIN
  IF pg_catalog.has_function_privilege(
    'anon', 'public.start_feexpay_payout(uuid)', 'EXECUTE'
  ) OR pg_catalog.has_function_privilege(
    'authenticated', 'public.start_feexpay_payout(uuid)', 'EXECUTE'
  ) OR NOT pg_catalog.has_function_privilege(
    'service_role', 'public.start_feexpay_payout(uuid)', 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'payout_start_rpc_acl_invalid';
  END IF;

  IF pg_catalog.has_function_privilege(
    'anon', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)', 'EXECUTE'
  ) OR pg_catalog.has_function_privilege(
    'authenticated', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)', 'EXECUTE'
  ) OR NOT pg_catalog.has_function_privilege(
    'service_role', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)', 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'payout_finalize_rpc_acl_invalid';
  END IF;
END;
$$;

COMMIT;
