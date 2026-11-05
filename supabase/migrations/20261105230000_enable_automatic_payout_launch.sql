-- Alliance Colis V1: launch normal wallet payouts automatically.
-- The authenticated wallet owner may start exactly one provider attempt.
-- Ambiguous, pending or network-failed provider responses remain in reconciliation_pending.

CREATE OR REPLACE FUNCTION public.start_feexpay_payout_automatic(
  p_request_id uuid,
  p_user_id uuid
)
RETURNS TABLE(
  attempt_id uuid,
  request_id uuid,
  status text,
  provider_reference text,
  amount numeric,
  network text,
  phone text,
  should_call_provider boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request public.wallet_withdrawal_requests%rowtype;
  v_attempt public.feexpay_payout_attempts%rowtype;
  v_wallet_owner uuid;
  v_attempt_id uuid;
BEGIN
  IF p_request_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'automatic_payout_identity_required';
  END IF;

  SELECT w.user_id INTO v_wallet_owner
  FROM public.wallet_withdrawal_requests r
  JOIN public.wallets w ON w.id = r.wallet_id
  WHERE r.id = p_request_id
  FOR SHARE;
  IF NOT FOUND OR v_wallet_owner <> p_user_id THEN
    RAISE EXCEPTION 'automatic_payout_owner_required';
  END IF;

  SELECT * INTO v_request
  FROM public.wallet_withdrawal_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;

  SELECT * INTO v_attempt
  FROM public.feexpay_payout_attempts
  WHERE withdrawal_request_id = p_request_id
  FOR UPDATE;
  IF FOUND THEN
    RETURN QUERY SELECT v_attempt.id, v_request.id, v_attempt.status,
      v_attempt.provider_reference, v_attempt.amount, v_attempt.network,
      v_attempt.phone, false;
    RETURN;
  END IF;

  IF v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'withdrawal_not_pending';
  END IF;
  IF v_request.network <> 'moov' THEN
    RAISE EXCEPTION 'payout_network_not_supported';
  END IF;
  IF v_request.amount < 100 OR v_request.amount <> trunc(v_request.amount) THEN
    RAISE EXCEPTION 'invalid_payout_amount';
  END IF;
  IF v_request.phone !~ '^01[0-9]{8}$' THEN
    RAISE EXCEPTION 'invalid_payout_phone';
  END IF;

  v_attempt_id := gen_random_uuid();
  INSERT INTO public.feexpay_payout_attempts(
    id, withdrawal_request_id, amount, network, phone, status, request_payload
  ) VALUES (
    v_attempt_id, v_request.id, v_request.amount, v_request.network,
    v_request.phone, 'processing',
    jsonb_build_object(
      'request_id', v_request.id,
      'network', v_request.network,
      'amount', v_request.amount,
      'callback_info', v_attempt_id::text,
      'launch_mode', 'automatic'
    )
  ) RETURNING * INTO v_attempt;

  UPDATE public.wallet_withdrawal_requests
  SET status = 'processing', updated_at = pg_catalog.now()
  WHERE id = v_request.id;

  INSERT INTO public.wallet_withdrawal_audit(
    request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference
  ) VALUES (
    v_request.id, NULL, 'system', v_request.status, 'processing',
    'automatic_payout_attempt_created', NULL
  );

  RETURN QUERY SELECT v_attempt.id, v_request.id, v_attempt.status,
    v_attempt.provider_reference, v_attempt.amount, v_attempt.network,
    v_attempt.phone, true;
END;
$$;

REVOKE ALL ON FUNCTION public.start_feexpay_payout_automatic(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_feexpay_payout_automatic(uuid, uuid)
  TO service_role;
