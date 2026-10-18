-- Lot 2 — une demande de retrait échouée ou remboursée est terminale.
-- Une nouvelle tentative passe par une nouvelle demande et un nouveau débit réservé.

BEGIN;

CREATE OR REPLACE FUNCTION public.review_wallet_withdrawal(
  p_request_id uuid,
  p_to_status text,
  p_reason text DEFAULT NULL,
  p_provider_reference text DEFAULT NULL
)
RETURNS TABLE(request_id uuid, status text, refunded boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request public.wallet_withdrawal_requests%rowtype;
  v_refunded boolean := false;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_to_status IS NULL OR p_to_status NOT IN ('processing', 'paid', 'rejected', 'failed') THEN
    RAISE EXCEPTION 'invalid_withdrawal_transition';
  END IF;

  SELECT * INTO v_request
  FROM public.wallet_withdrawal_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.status IN ('paid', 'rejected', 'failed') THEN
    RAISE EXCEPTION 'withdrawal_terminal_state';
  END IF;
  IF p_to_status = 'paid' AND NULLIF(pg_catalog.btrim(COALESCE(p_provider_reference, '')), '') IS NULL THEN
    RAISE EXCEPTION 'provider_reference_required';
  END IF;
  IF p_to_status IN ('rejected', 'failed') AND NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'withdrawal_reason_required';
  END IF;
  IF p_reason IS NOT NULL AND pg_catalog.length(p_reason) > 2000 THEN
    RAISE EXCEPTION 'withdrawal_reason_too_long';
  END IF;

  -- La prise en charge ne peut se faire qu’une seule fois, avant tout envoi.
  IF p_to_status = 'processing' AND v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid_withdrawal_transition';
  END IF;
  IF p_to_status = 'paid' AND v_request.status <> 'processing' THEN
    RAISE EXCEPTION 'invalid_withdrawal_transition';
  END IF;
  -- Un rejet est une décision avant lancement du payout. Une demande déjà
  -- envoyée au prestataire ne peut être déclarée qu’échouée, jamais rejetée.
  IF p_to_status = 'rejected' AND v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid_withdrawal_transition';
  END IF;
  IF p_to_status = 'failed' AND v_request.status NOT IN ('pending', 'processing') THEN
    RAISE EXCEPTION 'invalid_withdrawal_transition';
  END IF;

  IF p_to_status IN ('rejected', 'failed') THEN
    PERFORM public.credit_wallet(
      v_request.wallet_id,
      v_request.amount,
      CASE WHEN p_to_status = 'rejected'
        THEN 'Remboursement retrait rejeté'
        ELSE 'Remboursement retrait échoué'
      END,
      v_request.id
    );
    v_refunded := true;
  END IF;

  UPDATE public.wallet_withdrawal_requests
  SET status = p_to_status,
      rejection_reason = CASE WHEN p_to_status IN ('rejected', 'failed') THEN pg_catalog.btrim(p_reason) ELSE rejection_reason END,
      provider_reference = COALESCE(NULLIF(pg_catalog.btrim(p_provider_reference), ''), provider_reference),
      processed_at = CASE WHEN p_to_status IN ('paid', 'rejected', 'failed') THEN pg_catalog.now() ELSE processed_at END,
      updated_at = pg_catalog.now()
  WHERE id = v_request.id;

  INSERT INTO public.wallet_withdrawal_audit(request_id, admin_id, from_status, to_status, reason, provider_reference)
  VALUES (
    v_request.id,
    (SELECT auth.uid()),
    v_request.status,
    p_to_status,
    NULLIF(pg_catalog.btrim(p_reason), ''),
    NULLIF(pg_catalog.btrim(p_provider_reference), '')
  );

  RETURN QUERY SELECT v_request.id, p_to_status, v_refunded;
END;
$$;

REVOKE ALL ON FUNCTION public.review_wallet_withdrawal(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_wallet_withdrawal(uuid, text, text, text) TO authenticated;

COMMIT;
