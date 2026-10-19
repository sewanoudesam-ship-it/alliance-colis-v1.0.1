-- Test de régression en lecture seule pour l'historique des transactions Wallet.

DO $test$
DECLARE
  v_table oid := to_regclass('public.wallet_transactions');
BEGIN
  IF v_table IS NULL THEN
    RAISE EXCEPTION 'wallet_history_test_failed: table_missing';
  END IF;

  IF NOT has_table_privilege('authenticated', v_table, 'SELECT') THEN
    RAISE EXCEPTION 'wallet_history_test_failed: authenticated_select_missing';
  END IF;

  IF has_table_privilege('anon', v_table, 'SELECT') THEN
    RAISE EXCEPTION 'wallet_history_test_failed: anon_select_granted';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_table) THEN
    RAISE EXCEPTION 'wallet_history_test_failed: rls_not_enabled';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'wallet_transactions'
      AND policyname = 'wallet_transactions_owner'
      AND cmd = 'SELECT'
      AND 'authenticated' = ANY(roles)
      AND NOT ('public' = ANY(roles))
      AND qual IS NOT NULL
      AND strpos(qual, 'wallet_id') > 0
      AND strpos(qual, 'auth.uid') > 0
  ) THEN
    RAISE EXCEPTION 'wallet_history_test_failed: owner_policy_missing_or_public';
  END IF;
END;
$test$;
