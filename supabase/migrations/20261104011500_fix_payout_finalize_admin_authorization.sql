-- Fix payout finalization when the Edge Function calls the SECURITY DEFINER RPC
-- with a validated administrator id. The service-role request does not carry
-- auth.uid(), so public.is_admin_user() alone incorrectly raises admin_required.
-- Webhook/system calls may keep a NULL actor only under service_role.

CREATE OR REPLACE FUNCTION public.finalize_feexpay_payout(
  p_attempt_id uuid,
  p_status text,
  p_provider_reference text DEFAULT NULL,
  p_provider_response jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS TABLE(attempt_id uuid, request_id uuid, status text, refunded boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_attempt public.feexpay_payout_attempts%rowtype;
  v_request public.wallet_withdrawal_requests%rowtype;
  v_status text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_status, '')));
  v_provider_reference text := NULLIF(pg_catalog.btrim(COALESCE(p_provider_reference, '')), '');
  v_actor uuid := COALESCE(p_actor_id, auth.uid());
  v_actor_type text := CASE WHEN COALESCE(p_actor_id, auth.uid()) IS NULL THEN 'system' ELSE 'admin' END;
  v_refunded boolean := false;
  v_role text := pg_catalog.current_setting('request.jwt.claim.role', true);
BEGIN
  -- Edge Functions call through service_role and pass the authenticated admin
  -- id explicitly. Validate that id directly because auth.uid() is NULL there.
  -- A NULL actor is reserved for service_role webhook/system reconciliation.
  IF v_actor IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = v_actor
        AND p.is_active
        AND p.roles @> ARRAY['admin'::public.user_role]
    ) THEN
      RAISE EXCEPTION 'admin_required';
    END IF;
  ELSIF COALESCE(v_role, '') <> 'service_role' THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_reason IS NOT NULL AND pg_catalog.length(p_reason) > 2000 THEN
    RAISE EXCEPTION 'withdrawal_reason_too_long';
  END IF;

  SELECT * INTO v_attempt
  FROM public.feexpay_payout_attempts
  WHERE id = p_attempt_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payout_attempt_not_found';
  END IF;

  SELECT * INTO v_request
  FROM public.wallet_withdrawal_requests
  WHERE id = v_attempt.withdrawal_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;

  SELECT * INTO v_attempt
  FROM public.feexpay_payout_attempts
  WHERE id = p_attempt_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payout_attempt_not_found';
  END IF;

  IF v_attempt.provider_reference IS NOT NULL
     AND v_provider_reference IS NOT NULL
     AND v_attempt.provider_reference <> v_provider_reference THEN
    RAISE EXCEPTION 'provider_reference_mismatch';
  END IF;
  v_provider_reference := COALESCE(v_provider_reference, v_attempt.provider_reference);

  IF v_attempt.status IN ('successful', 'failed')
     OR v_request.status IN ('paid', 'rejected', 'failed') THEN
    IF v_status IN ('PENDING', 'IN PENDING STATE', 'RECONCILIATION_PENDING', 'UNKNOWN') THEN
      IF (v_attempt.status = 'successful' AND v_request.status = 'paid')
         OR (v_attempt.status = 'failed' AND v_request.status = 'failed') THEN
        RETURN QUERY SELECT v_attempt.id, v_request.id, v_attempt.status, false;
        RETURN;
      END IF;
      RAISE EXCEPTION 'payout_terminal_conflict';
    END IF;
    IF v_status IN ('SUCCESS', 'SUCCESSFUL', 'PAID')
       AND v_attempt.status = 'successful'
       AND v_request.status = 'paid' THEN
      RETURN QUERY SELECT v_attempt.id, v_request.id, 'successful'::text, false;
      RETURN;
    END IF;
    IF v_status IN ('FAILED', 'FAILURE')
       AND v_attempt.status = 'failed'
       AND v_request.status = 'failed' THEN
      RETURN QUERY SELECT v_attempt.id, v_request.id, 'failed'::text, false;
      RETURN;
    END IF;
    RAISE EXCEPTION 'payout_terminal_conflict';
  END IF;

  IF v_request.status <> 'processing' THEN
    RAISE EXCEPTION 'invalid_withdrawal_transition';
  END IF;
  IF v_attempt.status NOT IN ('processing', 'reconciliation_pending') THEN
    RAISE EXCEPTION 'invalid_payout_attempt_transition';
  END IF;

  IF v_status IN ('SUCCESS', 'SUCCESSFUL', 'PAID') THEN
    IF v_provider_reference IS NULL THEN
      RAISE EXCEPTION 'provider_reference_required';
    END IF;
    UPDATE public.feexpay_payout_attempts
    SET status = 'successful', provider_reference = v_provider_reference,
        provider_response = COALESCE(p_provider_response, '{}'::jsonb),
        last_error = NULL, updated_at = pg_catalog.now(), processed_at = pg_catalog.now()
    WHERE id = v_attempt.id;
    UPDATE public.wallet_withdrawal_requests
    SET status = 'paid', provider_reference = v_provider_reference,
        rejection_reason = NULL, processed_at = pg_catalog.now(), updated_at = pg_catalog.now()
    WHERE id = v_request.id;
    INSERT INTO public.wallet_withdrawal_audit(request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference)
    VALUES (v_request.id, v_actor, v_actor_type, v_request.status, 'paid', NULL, v_provider_reference);
    RETURN QUERY SELECT v_attempt.id, v_request.id, 'successful'::text, false;
    RETURN;
  END IF;

  IF v_status IN ('FAILED', 'FAILURE') THEN
    IF v_provider_reference IS NULL THEN
      RAISE EXCEPTION 'provider_reference_required';
    END IF;
    UPDATE public.feexpay_payout_attempts
    SET status = 'failed', provider_reference = v_provider_reference,
        provider_response = COALESCE(p_provider_response, '{}'::jsonb),
        last_error = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
        updated_at = pg_catalog.now(), processed_at = pg_catalog.now()
    WHERE id = v_attempt.id;
    IF NOT EXISTS (
      SELECT 1 FROM public.wallet_transactions
      WHERE wallet_id = v_request.wallet_id AND reference_id = v_request.id AND type = 'credit'
    ) THEN
      PERFORM public.credit_wallet(v_request.wallet_id, v_request.amount, 'Remboursement payout FeexPay échoué', v_request.id);
      v_refunded := true;
    END IF;
    UPDATE public.wallet_withdrawal_requests
    SET status = 'failed', rejection_reason = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
        provider_reference = v_provider_reference, processed_at = pg_catalog.now(), updated_at = pg_catalog.now()
    WHERE id = v_request.id;
    INSERT INTO public.wallet_withdrawal_audit(request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference)
    VALUES (v_request.id, v_actor, v_actor_type, v_request.status, 'failed', NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''), v_provider_reference);
    RETURN QUERY SELECT v_attempt.id, v_request.id, 'failed'::text, v_refunded;
    RETURN;
  END IF;

  IF v_status IN ('PENDING', 'IN PENDING STATE', 'RECONCILIATION_PENDING', 'UNKNOWN') THEN
    UPDATE public.feexpay_payout_attempts
    SET status = 'reconciliation_pending', provider_reference = COALESCE(v_provider_reference, provider_reference),
        provider_response = COALESCE(p_provider_response, '{}'::jsonb),
        last_error = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''), updated_at = pg_catalog.now()
    WHERE id = v_attempt.id;
    UPDATE public.wallet_withdrawal_requests
    SET provider_reference = COALESCE(v_provider_reference, provider_reference), updated_at = pg_catalog.now()
    WHERE id = v_request.id;
    RETURN QUERY SELECT v_attempt.id, v_request.id, 'reconciliation_pending'::text, false;
    RETURN;
  END IF;

  RAISE EXCEPTION 'unsupported_payout_status';
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)
  TO service_role;
