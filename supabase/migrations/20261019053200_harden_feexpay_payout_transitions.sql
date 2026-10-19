-- Harden FeexPay MoMo payout lifecycle and system audit attribution.
-- This migration changes schema/function definitions only; it does not edit wallet balances or requests.

BEGIN;

ALTER TABLE public.wallet_withdrawal_audit
  ALTER COLUMN admin_id DROP NOT NULL;

ALTER TABLE public.wallet_withdrawal_audit
  ADD COLUMN IF NOT EXISTS actor_type text NOT NULL DEFAULT 'admin';

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.wallet_withdrawal_audit'::regclass
      AND conname = 'wallet_withdrawal_audit_actor_type_check'
  ) THEN
    ALTER TABLE public.wallet_withdrawal_audit
      ADD CONSTRAINT wallet_withdrawal_audit_actor_type_check
      CHECK (
        (actor_type = 'admin' AND admin_id IS NOT NULL)
        OR (actor_type = 'system' AND admin_id IS NULL)
      );
  END IF;
END;
$migration$;

-- A withdrawal may only be created by an authenticated wallet owner.
REVOKE ALL ON FUNCTION public.create_wallet_withdrawal(uuid, numeric, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_wallet_withdrawal(uuid, numeric, text)
  TO authenticated;

-- Manual admin decisions may start processing or reject before any provider call.
-- Paid/failed are reserved for the verified provider finalizer below.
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
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_to_status IS NULL OR p_to_status NOT IN ('processing', 'rejected') THEN
    RAISE EXCEPTION 'invalid_withdrawal_transition';
  END IF;
  IF NULLIF(pg_catalog.btrim(COALESCE(p_provider_reference, '')), '') IS NOT NULL THEN
    RAISE EXCEPTION 'provider_reference_not_allowed';
  END IF;
  IF p_to_status = 'rejected'
     AND NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'withdrawal_reason_required';
  END IF;
  IF p_reason IS NOT NULL AND pg_catalog.length(p_reason) > 2000 THEN
    RAISE EXCEPTION 'withdrawal_reason_too_long';
  END IF;

  SELECT * INTO v_request
  FROM public.wallet_withdrawal_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;
  IF v_request.status IN ('paid', 'rejected', 'failed') THEN
    RAISE EXCEPTION 'withdrawal_terminal_state';
  END IF;

  IF p_to_status = 'processing' THEN
    IF v_request.status <> 'pending' THEN
      RAISE EXCEPTION 'invalid_withdrawal_transition';
    END IF;
    IF v_request.network <> 'moov' THEN
      RAISE EXCEPTION 'payout_network_not_supported';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.feexpay_payout_attempts
      WHERE withdrawal_request_id = v_request.id
    ) THEN
      RAISE EXCEPTION 'payout_already_started';
    END IF;
  ELSE
    IF v_request.status NOT IN ('pending', 'processing') THEN
      RAISE EXCEPTION 'invalid_withdrawal_transition';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.feexpay_payout_attempts
      WHERE withdrawal_request_id = v_request.id
    ) THEN
      RAISE EXCEPTION 'payout_already_started';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.wallet_transactions
      WHERE wallet_id = v_request.wallet_id
        AND reference_id = v_request.id
        AND type = 'credit'
    ) THEN
      PERFORM public.credit_wallet(
        v_request.wallet_id,
        v_request.amount,
        'Remboursement retrait rejeté',
        v_request.id
      );
      v_refunded := true;
    END IF;
  END IF;

  UPDATE public.wallet_withdrawal_requests
  SET status = p_to_status,
      rejection_reason = CASE
        WHEN p_to_status = 'rejected' THEN pg_catalog.btrim(p_reason)
        ELSE rejection_reason
      END,
      processed_at = CASE
        WHEN p_to_status = 'rejected' THEN pg_catalog.now()
        ELSE processed_at
      END,
      updated_at = pg_catalog.now()
  WHERE id = v_request.id;

  INSERT INTO public.wallet_withdrawal_audit(
    request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference
  ) VALUES (
    v_request.id,
    auth.uid(),
    'admin',
    v_request.status,
    p_to_status,
    NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
    NULL
  );

  RETURN QUERY SELECT v_request.id, p_to_status, v_refunded;
END;
$$;

REVOKE ALL ON FUNCTION public.review_wallet_withdrawal(uuid, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_wallet_withdrawal(uuid, text, text, text)
  TO authenticated;

-- The request row is locked before its attempt, keeping lock order consistent with
-- review_wallet_withdrawal and avoiding duplicate launches or deadlocks.
CREATE OR REPLACE FUNCTION public.start_feexpay_payout(p_request_id uuid)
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
  v_attempt_id uuid;
  v_role text := pg_catalog.current_setting('request.jwt.claim.role', true);
BEGIN
  IF NOT public.is_admin_user() AND COALESCE(v_role, '') <> 'service_role' THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  SELECT * INTO v_request
  FROM public.wallet_withdrawal_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;
  IF v_request.network <> 'moov' THEN
    RAISE EXCEPTION 'payout_network_not_supported';
  END IF;
  IF v_request.amount < 100
     OR v_request.amount <> pg_catalog.trunc(v_request.amount) THEN
    RAISE EXCEPTION 'invalid_payout_amount';
  END IF;
  IF v_request.phone !~ '^(01|05|07)[0-9]{8}$' THEN
    RAISE EXCEPTION 'invalid_payout_phone';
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

  IF v_request.status NOT IN ('pending', 'processing') THEN
    RAISE EXCEPTION 'withdrawal_not_pending';
  END IF;

  v_attempt_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.feexpay_payout_attempts(
    id, withdrawal_request_id, amount, network, phone, status, request_payload
  ) VALUES (
    v_attempt_id,
    v_request.id,
    v_request.amount,
    v_request.network,
    v_request.phone,
    'processing',
    pg_catalog.jsonb_build_object(
      'request_id', v_request.id,
      'network', v_request.network,
      'amount', v_request.amount,
      'callback_info', v_attempt_id::text
    )
  ) RETURNING * INTO v_attempt;

  UPDATE public.wallet_withdrawal_requests
  SET status = 'processing', updated_at = pg_catalog.now()
  WHERE id = v_request.id;

  RETURN QUERY SELECT v_attempt.id, v_request.id, v_attempt.status,
    v_attempt.provider_reference, v_attempt.amount, v_attempt.network,
    v_attempt.phone, true;
END;
$$;

REVOKE ALL ON FUNCTION public.start_feexpay_payout(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_feexpay_payout(uuid)
  TO service_role;

-- Only a FeexPay status lookup can settle an attempt. Repeated matching final events
-- are idempotent; stale pending events cannot downgrade a terminal result.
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
  IF NOT public.is_admin_user() AND COALESCE(v_role, '') <> 'service_role' THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_reason IS NOT NULL AND pg_catalog.length(p_reason) > 2000 THEN
    RAISE EXCEPTION 'withdrawal_reason_too_long';
  END IF;

  -- Read the immutable request id, then lock request and attempt in the same order
  -- used by start_feexpay_payout.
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
    SET status = 'successful',
        provider_reference = v_provider_reference,
        provider_response = COALESCE(p_provider_response, '{}'::jsonb),
        last_error = NULL,
        updated_at = pg_catalog.now(),
        processed_at = pg_catalog.now()
    WHERE id = v_attempt.id;

    UPDATE public.wallet_withdrawal_requests
    SET status = 'paid',
        provider_reference = v_provider_reference,
        rejection_reason = NULL,
        processed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE id = v_request.id;

    INSERT INTO public.wallet_withdrawal_audit(
      request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference
    ) VALUES (
      v_request.id, v_actor, v_actor_type, v_request.status, 'paid', NULL, v_provider_reference
    );

    RETURN QUERY SELECT v_attempt.id, v_request.id, 'successful'::text, false;
    RETURN;
  END IF;

  IF v_status IN ('FAILED', 'FAILURE') THEN
    IF v_provider_reference IS NULL THEN
      RAISE EXCEPTION 'provider_reference_required';
    END IF;

    UPDATE public.feexpay_payout_attempts
    SET status = 'failed',
        provider_reference = v_provider_reference,
        provider_response = COALESCE(p_provider_response, '{}'::jsonb),
        last_error = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
        updated_at = pg_catalog.now(),
        processed_at = pg_catalog.now()
    WHERE id = v_attempt.id;

    IF NOT EXISTS (
      SELECT 1 FROM public.wallet_transactions
      WHERE wallet_id = v_request.wallet_id
        AND reference_id = v_request.id
        AND type = 'credit'
    ) THEN
      PERFORM public.credit_wallet(
        v_request.wallet_id,
        v_request.amount,
        'Remboursement payout FeexPay échoué',
        v_request.id
      );
      v_refunded := true;
    END IF;

    UPDATE public.wallet_withdrawal_requests
    SET status = 'failed',
        rejection_reason = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
        provider_reference = v_provider_reference,
        processed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE id = v_request.id;

    INSERT INTO public.wallet_withdrawal_audit(
      request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference
    ) VALUES (
      v_request.id,
      v_actor,
      v_actor_type,
      v_request.status,
      'failed',
      NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
      v_provider_reference
    );

    RETURN QUERY SELECT v_attempt.id, v_request.id, 'failed'::text, v_refunded;
    RETURN;
  END IF;

  IF v_status IN ('PENDING', 'IN PENDING STATE', 'RECONCILIATION_PENDING', 'UNKNOWN') THEN
    UPDATE public.feexpay_payout_attempts
    SET status = 'reconciliation_pending',
        provider_reference = COALESCE(v_provider_reference, provider_reference),
        provider_response = COALESCE(p_provider_response, '{}'::jsonb),
        last_error = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
        updated_at = pg_catalog.now()
    WHERE id = v_attempt.id;

    UPDATE public.wallet_withdrawal_requests
    SET provider_reference = COALESCE(v_provider_reference, provider_reference),
        updated_at = pg_catalog.now()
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

COMMIT;
