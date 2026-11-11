-- Alliance Colis V1 — séparation stricte règlement interne / retrait FeexPay.
--
-- Règle métier :
--   1. Après confirmation d'une livraison, le gain est placé dans
--      scheduled_wallet_payouts et apparaît en « solde en cours ».
--   2. Le coursier devient disponible après 10 minutes ; le vendeur après 24 h.
--   3. Le worker crédite alors le solde disponible interne.
--   4. FeexPay intervient uniquement lorsqu'un détenteur demande un retrait.
--
-- Cette migration ne bloque donc jamais le règlement interne sur la capacité
-- FeexPay. Le plafond d'un retrait reste le solde disponible wallet.balance,
-- contrôlé sous verrou dans create_wallet_withdrawal_v2.

BEGIN;

COMMENT ON TABLE public.scheduled_wallet_payouts IS
  'Règlements internes différés : solde en cours avant disponibilité wallet. FeexPay intervient uniquement au retrait externe.';

CREATE OR REPLACE FUNCTION public.process_due_wallet_payouts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
DECLARE
  v_payout public.scheduled_wallet_payouts%rowtype;
  v_count integer := 0;
BEGIN
  -- Le règlement interne est indépendant de FeexPay. Les lignes failed sont
  -- retraitées par le worker ; l'idempotence de credit_wallet empêche un
  -- double crédit après une reprise ou un timeout.
  FOR v_payout IN
    SELECT *
    FROM public.scheduled_wallet_payouts
    WHERE status IN ('pending', 'failed')
      AND available_at <= pg_catalog.now()
    ORDER BY available_at
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      UPDATE public.scheduled_wallet_payouts
      SET status = 'processing', last_error = NULL
      WHERE id = v_payout.id;

      PERFORM public.credit_wallet(
        v_payout.wallet_id,
        v_payout.amount,
        v_payout.description,
        v_payout.id
      );

      UPDATE public.scheduled_wallet_payouts
      SET status = 'paid', processed_at = pg_catalog.now(), last_error = NULL
      WHERE id = v_payout.id;
      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.scheduled_wallet_payouts
      SET status = 'failed', last_error = SQLERRM
      WHERE id = v_payout.id;
    END;
  END LOOP;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.process_due_wallet_payouts() FROM PUBLIC, anon, authenticated;

-- Le solde en cours reste visible tant que le règlement n'est pas payé.
-- « held » couvre une réserve financière liée à une réclamation active ;
-- « failed » ne doit jamais disparaître de la visibilité du bénéficiaire.
CREATE OR REPLACE FUNCTION public.get_wallet_financial_summary()
RETURNS TABLE(
  wallet_id uuid,
  available_balance numeric,
  pending_balance numeric,
  updated_at timestamptz,
  pin_configured boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
  SELECT
    w.id,
    COALESCE(w.balance, 0),
    COALESCE((
      SELECT SUM(p.amount)
      FROM public.scheduled_wallet_payouts p
      WHERE p.wallet_id = w.id
        AND p.status IN ('pending', 'processing', 'held', 'failed')
    ), 0),
    w.updated_at,
    (w.pin_hash IS NOT NULL)
  FROM public.wallets w
  WHERE w.id = public.wallet_current_user_wallet();
$function$;

REVOKE ALL ON FUNCTION public.get_wallet_financial_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_wallet_financial_summary() TO authenticated;

-- Contrat documentaire : aucun crédit interne ne consulte ou ne dépend de
-- feexpay_payouts_operational. Ce paramètre est réservé à l'état opérationnel
-- du cash-out et ne doit pas bloquer les gains internes.
UPDATE public.system_settings
SET description = 'État opérationnel du cash-out FeexPay uniquement. Les règlements internes vendeur/coursier suivent leurs délais propres et ne dépendent pas de ce paramètre.',
    updated_at = pg_catalog.now()
WHERE key = 'feexpay_payouts_operational';

COMMIT;
