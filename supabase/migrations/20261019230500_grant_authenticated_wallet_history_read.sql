-- Alliance Colis V1 — rétablir la lecture de l'historique Wallet côté client.
-- Le rôle authenticated reçoit SELECT, mais la policy reste limitée au wallet
-- appartenant à auth.uid(). Aucun accès anon et aucune donnée modifiée.

BEGIN;

DO $preflight$
DECLARE
  v_table oid := to_regclass('public.wallet_transactions');
BEGIN
  IF v_table IS NULL THEN
    RAISE EXCEPTION 'wallet_history_precondition_failed: table_missing';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_table) THEN
    RAISE EXCEPTION 'wallet_history_precondition_failed: rls_not_enabled';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'wallet_transactions'
      AND policyname = 'wallet_transactions_owner'
      AND cmd = 'SELECT'
      AND qual IS NOT NULL
      AND strpos(qual, 'wallet_id') > 0
      AND strpos(qual, 'auth.uid') > 0
  ) THEN
    RAISE EXCEPTION 'wallet_history_precondition_failed: owner_policy_missing_or_unexpected';
  END IF;

  IF has_table_privilege('anon', v_table, 'SELECT') THEN
    RAISE EXCEPTION 'wallet_history_precondition_failed: anon_select_already_granted';
  END IF;
END;
$preflight$;

-- La policy actuelle vérifie wallet_transactions.wallet_id contre le wallet
-- dont wallets.user_id = auth.uid(). Retirer PUBLIC de la policy et accorder
-- seulement le privilège SQL minimal au rôle authentifié.
ALTER POLICY wallet_transactions_owner
  ON public.wallet_transactions
  TO authenticated;
GRANT SELECT ON TABLE public.wallet_transactions TO authenticated;

DO $postflight$
DECLARE
  v_table oid := to_regclass('public.wallet_transactions');
BEGIN
  IF NOT has_table_privilege('authenticated', v_table, 'SELECT') THEN
    RAISE EXCEPTION 'wallet_history_postflight_failed: authenticated_select_missing';
  END IF;

  IF has_table_privilege('anon', v_table, 'SELECT') THEN
    RAISE EXCEPTION 'wallet_history_postflight_failed: anon_select_granted';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_table) THEN
    RAISE EXCEPTION 'wallet_history_postflight_failed: rls_not_enabled';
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
    RAISE EXCEPTION 'wallet_history_postflight_failed: owner_policy_not_restricted_to_authenticated';
  END IF;
END;
$postflight$;

COMMIT;
