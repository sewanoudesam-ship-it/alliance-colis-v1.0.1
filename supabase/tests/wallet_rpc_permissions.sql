-- Test de régression à exécuter après la migration de moindre privilège Wallet.
-- Le test est en lecture seule et échoue explicitement si les ACL dérivent.

DO $test$
DECLARE
  v_summary oid := to_regprocedure('public.get_wallet_financial_summary()');
  v_accounts oid := to_regprocedure('public.list_wallet_withdrawal_accounts()');
  v_trigger oid := to_regprocedure('public.schedule_deferred_delivery_payouts()');
BEGIN
  IF v_summary IS NULL OR v_accounts IS NULL OR v_trigger IS NULL THEN
    RAISE EXCEPTION 'wallet_rpc_acl_test_failed: expected_routine_missing';
  END IF;

  IF has_function_privilege('anon', v_summary, 'EXECUTE')
     OR has_function_privilege('anon', v_accounts, 'EXECUTE')
     OR has_function_privilege('anon', v_trigger, 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet_rpc_acl_test_failed: anon_execute_granted';
  END IF;

  IF NOT has_function_privilege('authenticated', v_summary, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_accounts, 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet_rpc_acl_test_failed: authenticated_wallet_rpc_access_missing';
  END IF;

  IF has_function_privilege('authenticated', v_trigger, 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet_rpc_acl_test_failed: trigger_execute_granted_to_authenticated';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger AS t
    WHERE t.tgfoid = v_trigger
      AND NOT t.tgisinternal
      AND t.tgenabled <> 'D'
  ) THEN
    RAISE EXCEPTION 'wallet_rpc_acl_test_failed: deferred_payout_trigger_missing_or_disabled';
  END IF;
END;
$test$;
