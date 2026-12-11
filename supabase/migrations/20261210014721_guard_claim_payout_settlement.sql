-- Alliance Colis V1 — garde financier réclamation → payout vendeur.
-- La clôture support ne déclenche aucun mouvement wallet.
-- Un payout vendeur ne peut être crédité que sans réclamation financière active.

BEGIN;

CREATE OR REPLACE FUNCTION public.process_due_wallet_payouts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
DECLARE
  v_payout public.scheduled_wallet_payouts%rowtype;
  v_status text;
  v_count integer := 0;
BEGIN
  FOR v_payout IN
    SELECT *
    FROM public.scheduled_wallet_payouts
    WHERE status IN ('pending', 'failed')
      AND available_at <= pg_catalog.now()
    ORDER BY available_at
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF v_payout.payout_type = 'seller'
         AND v_payout.reference_type = 'delivery'
         AND EXISTS (
           SELECT 1
           FROM public.deliveries d
           JOIN public.claim_financial_cases c ON c.order_id = d.order_id
           WHERE d.id = v_payout.reference_id
             AND c.status IN ('under_review', 'approved_pending_refund', 'partially_approved_pending_refund')
         ) THEN
        UPDATE public.scheduled_wallet_payouts
        SET status = 'held',
            last_error = 'Réclamation financière active liée au règlement vendeur'
        WHERE id = v_payout.id;
        CONTINUE;
      END IF;

      UPDATE public.scheduled_wallet_payouts
      SET status = 'processing', last_error = NULL
      WHERE id = v_payout.id;

      SELECT status INTO v_status
      FROM public.scheduled_wallet_payouts
      WHERE id = v_payout.id;

      -- Le trigger de réserve peut convertir processing en held. Dans ce cas,
      -- aucune écriture wallet ne doit être exécutée.
      IF v_status IS DISTINCT FROM 'processing' THEN
        CONTINUE;
      END IF;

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

CREATE OR REPLACE FUNCTION public.admin_decide_claim(
  p_claim_id uuid,
  p_decision text,
  p_approved_amount numeric DEFAULT 0,
  p_provider_fee_amount numeric DEFAULT 0,
  p_note text DEFAULT NULL
) RETURNS public.claim_financial_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
DECLARE
  v_claim public.claim_financial_cases%rowtype;
  v_status text;
  v_alliance numeric;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;

  SELECT * INTO v_claim
  FROM public.claim_financial_cases
  WHERE id = p_claim_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim_not_found'; END IF;
  IF v_claim.status NOT IN ('under_review', 'approved_pending_refund', 'partially_approved_pending_refund') THEN
    RAISE EXCEPTION 'claim_terminal_state';
  END IF;
  IF p_decision NOT IN ('approve', 'partial', 'reject') THEN RAISE EXCEPTION 'invalid_claim_decision'; END IF;
  IF coalesce(p_approved_amount, 0) < 0
     OR coalesce(p_provider_fee_amount, 0) < 0
     OR p_approved_amount > v_claim.requested_amount THEN
    RAISE EXCEPTION 'invalid_claim_amount';
  END IF;

  IF p_decision = 'reject' THEN
    v_status := 'rejected';
    v_alliance := 0;
  ELSIF p_decision = 'partial' THEN
    v_status := 'partially_approved_pending_refund';
    v_alliance := greatest(round(p_approved_amount - p_provider_fee_amount, 2), 0);
  ELSE
    v_status := 'approved_pending_refund';
    v_alliance := greatest(round(p_approved_amount - p_provider_fee_amount, 2), 0);
  END IF;

  -- La décision financière est enregistrée avant toute libération. Ainsi,
  -- le trigger de réserve voit l'état rejeté avant de permettre pending.
  UPDATE public.claim_financial_cases
  SET status = v_status,
      approved_amount = coalesce(p_approved_amount, 0),
      provider_fee_amount = coalesce(p_provider_fee_amount, 0),
      alliance_refund_amount = v_alliance,
      decision_note = nullif(trim(coalesce(p_note, '')), ''),
      decided_by = auth.uid(),
      decided_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  WHERE id = v_claim.id
  RETURNING * INTO v_claim;

  IF p_decision = 'reject' THEN
    UPDATE public.claim_shop_reserves
    SET status = 'released', released_at = pg_catalog.now()
    WHERE claim_id = v_claim.id AND status = 'held';

    UPDATE public.scheduled_wallet_payouts swp
    SET status = 'pending', last_error = NULL
    WHERE swp.status = 'held'
      AND swp.payout_type = 'seller'
      AND swp.reference_type = 'delivery'
      AND swp.reference_id IN (
        SELECT d.id FROM public.deliveries d WHERE d.order_id = v_claim.order_id
      );
  END IF;

  RETURN v_claim;
END;
$function$;

REVOKE ALL ON FUNCTION public.process_due_wallet_payouts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_decide_claim(uuid, text, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_decide_claim(uuid, text, numeric, numeric, text) TO authenticated;

COMMIT;