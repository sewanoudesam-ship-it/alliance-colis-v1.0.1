-- Alliance Colis V1 — aucun nouveau crédit de règlement vendeur/coursier
-- tant que le payout FeexPay n’a pas été validé par un parcours réel.

BEGIN;

INSERT INTO public.system_settings (key, value, description, updated_by)
VALUES (
  'feexpay_payouts_operational',
  '{"enabled": false, "verified_at": null, "verification_reference": null}'::jsonb,
  'Verrou de sécurité : les règlements différés ne créditent les wallets qu’après validation réelle du payout FeexPay et de son webhook.',
  NULL
)
ON CONFLICT (key) DO UPDATE
SET value = CASE
  WHEN public.system_settings.value->>'enabled' = 'true' THEN public.system_settings.value
  ELSE '{"enabled": false, "verified_at": null, "verification_reference": null}'::jsonb
END,
    description = EXCLUDED.description,
    updated_at = now();

CREATE OR REPLACE FUNCTION public.process_due_wallet_payouts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
DECLARE
  v_payout public.scheduled_wallet_payouts%rowtype;
  v_count integer := 0;
  v_enabled boolean := false;
BEGIN
  SELECT COALESCE((ss.value->>'enabled')::boolean, false)
  INTO v_enabled
  FROM public.system_settings ss
  WHERE ss.key = 'feexpay_payouts_operational'
  LIMIT 1;

  IF v_enabled IS NOT TRUE THEN
    RETURN 0;
  END IF;

  FOR v_payout IN
    SELECT *
    FROM public.scheduled_wallet_payouts
    WHERE status IN ('pending', 'failed')
      AND available_at <= now()
    ORDER BY available_at
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      UPDATE public.scheduled_wallet_payouts
      SET status = 'processing', last_error = NULL
      WHERE id = v_payout.id;

      PERFORM public.credit_wallet(v_payout.wallet_id, v_payout.amount, v_payout.description, v_payout.id);

      UPDATE public.scheduled_wallet_payouts
      SET status = 'paid', processed_at = now(), last_error = NULL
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

COMMIT;
