-- Alliance Colis V1 — moindre privilège sur les fonctions Wallet.
-- Les RPC de consultation Wallet sont réservées aux utilisateurs authentifiés.
-- La fonction de trigger de règlement différé est interne au déclencheur.
-- Aucune donnée métier ou financière n'est modifiée.

BEGIN;

DO $preflight$
DECLARE
  v_summary oid := to_regprocedure('public.get_wallet_financial_summary()');
  v_accounts oid := to_regprocedure('public.list_wallet_withdrawal_accounts()');
  v_trigger oid := to_regprocedure('public.schedule_deferred_delivery_payouts()');
BEGIN
  IF v_summary IS NULL OR v_accounts IS NULL OR v_trigger IS NULL THEN
    RAISE EXCEPTION 'wallet_rpc_acl_precondition_failed: expected_routine_missing';
  END IF;

  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_summary)
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_accounts)
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_trigger) THEN
    RAISE EXCEPTION 'wallet_rpc_acl_precondition_failed: security_definer_expected';
  END IF;

  IF to_regrole('anon') IS NULL OR to_regrole('authenticated') IS NULL THEN
    RAISE EXCEPTION 'wallet_rpc_acl_precondition_failed: api_role_missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger AS t
    WHERE t.tgfoid = v_trigger
      AND NOT t.tgisinternal
      AND t.tgenabled <> 'D'
  ) THEN
    RAISE EXCEPTION 'wallet_rpc_acl_precondition_failed: deferred_payout_trigger_missing_or_disabled';
  END IF;
END;
$preflight$;

-- Retirer le droit hérité de PUBLIC/anon, tout en gardant explicitement les
-- appels du frontend connecté aux deux RPC de lecture Wallet.
REVOKE EXECUTE ON FUNCTION public.get_wallet_financial_summary()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_wallet_financial_summary()
  TO authenticated;

REVOKE EXECUTE ON FUNCTION public.list_wallet_withdrawal_accounts()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_wallet_withdrawal_accounts()
  TO authenticated;

-- Cette routine ne doit être invoquée que par son trigger, jamais comme RPC.
REVOKE ALL ON FUNCTION public.schedule_deferred_delivery_payouts()
  FROM PUBLIC, anon, authenticated;

DO $postflight$
DECLARE
  v_summary oid := to_regprocedure('public.get_wallet_financial_summary()');
  v_accounts oid := to_regprocedure('public.list_wallet_withdrawal_accounts()');
  v_trigger oid := to_regprocedure('public.schedule_deferred_delivery_payouts()');
BEGIN
  IF has_function_privilege('anon', v_summary, 'EXECUTE')
     OR has_function_privilege('anon', v_accounts, 'EXECUTE')
     OR has_function_privilege('anon', v_trigger, 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet_rpc_acl_postflight_failed: anon_execute_still_granted';
  END IF;

  IF NOT has_function_privilege('authenticated', v_summary, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_accounts, 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet_rpc_acl_postflight_failed: authenticated_wallet_rpc_access_missing';
  END IF;

  IF has_function_privilege('authenticated', v_trigger, 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet_rpc_acl_postflight_failed: trigger_execute_still_granted_to_authenticated';
  END IF;
END;
$postflight$;

COMMIT;
