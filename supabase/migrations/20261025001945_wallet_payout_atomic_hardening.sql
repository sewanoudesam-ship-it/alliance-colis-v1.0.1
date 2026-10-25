-- Alliance Colis V1.0.1: atomically harden wallet withdrawals, payout identity,
-- webhook reference linking and claim trigger helper permissions.
-- Additive only: no wallet, withdrawal, payout or claim rows are rewritten.
BEGIN;

-- One caller-generated key per withdrawal submission makes retries safe.
ALTER TABLE public.wallet_withdrawal_requests
  ADD COLUMN IF NOT EXISTS idempotency_key uuid;
CREATE UNIQUE INDEX IF NOT EXISTS wallet_withdrawal_requests_wallet_idempotency_uq
  ON public.wallet_withdrawal_requests(wallet_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Match the operator prefixes shown by the UI. Wave accepts any 10-digit CI number.
CREATE OR REPLACE FUNCTION public.wallet_phone_normalize(
  p_network text,
  p_phone text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_phone text := pg_catalog.regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
BEGIN
  IF p_network IS NULL OR p_network NOT IN ('moov', 'mtn', 'orange', 'wave') THEN
    RAISE EXCEPTION 'unsupported_withdrawal_network';
  END IF;
  IF (p_network = 'moov' AND v_phone !~ '^01[0-9]{8}$')
     OR (p_network = 'mtn' AND v_phone !~ '^05[0-9]{8}$')
     OR (p_network = 'orange' AND v_phone !~ '^07[0-9]{8}$') THEN
    RAISE EXCEPTION 'invalid_withdrawal_phone_prefix';
  END IF;
  IF p_network = 'wave' AND v_phone !~ '^[0-9]{10}$' THEN
    RAISE EXCEPTION 'invalid_wave_phone';
  END IF;
  RETURN v_phone;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet_phone_normalize(text, text)
  FROM PUBLIC, anon, authenticated;

-- Return PIN failures instead of raising after incrementing the counter. This lets
-- PostgreSQL commit the failed-attempt counter without reserving any wallet funds.
CREATE OR REPLACE FUNCTION public.wallet_pin_check(
  p_wallet uuid,
  p_pin text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_hash text;
  v_attempts integer;
  v_locked_until timestamptz;
BEGIN
  SELECT w.pin_hash, w.pin_failed_attempts, w.pin_locked_until
    INTO v_hash, v_attempts, v_locked_until
  FROM public.wallets AS w
  WHERE w.id = p_wallet
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet_role_required';
  END IF;
  IF v_hash IS NULL THEN
    RETURN 'wallet_pin_required';
  END IF;
  IF v_locked_until IS NOT NULL AND v_locked_until > pg_catalog.now() THEN
    RETURN 'wallet_pin_temporarily_locked';
  END IF;

  IF extensions.crypt(COALESCE(p_pin, ''), v_hash) IS DISTINCT FROM v_hash THEN
    v_attempts := COALESCE(v_attempts, 0) + 1;
    UPDATE public.wallets
    SET pin_failed_attempts = v_attempts,
        pin_locked_until = CASE
          WHEN v_attempts >= 5 THEN pg_catalog.now() + INTERVAL '15 minutes'
          ELSE NULL
        END
    WHERE id = p_wallet;
    RETURN 'invalid_wallet_pin';
  END IF;

  UPDATE public.wallets
  SET pin_failed_attempts = 0,
      pin_locked_until = NULL
  WHERE id = p_wallet;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet_pin_check(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.upsert_wallet_withdrawal_account_v2(
  p_slot smallint,
  p_network text,
  p_phone text,
  p_label text,
  p_pin text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wallet uuid := public.wallet_current_user_wallet();
  v_phone text;
  v_pin_error text;
  v_id uuid;
  v_result jsonb;
BEGIN
  IF p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 4 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', 'withdrawal_account_limit');
  END IF;
  -- Validate all user-controlled account fields before changing PIN state.
  v_phone := public.wallet_phone_normalize(p_network, p_phone);
  v_pin_error := public.wallet_pin_check(v_wallet, p_pin);
  IF v_pin_error IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', v_pin_error);
  END IF;

  INSERT INTO public.wallet_withdrawal_accounts(
    wallet_id, slot, network, phone, label, is_active, updated_at
  ) VALUES (
    v_wallet, p_slot, p_network, v_phone,
    NULLIF(pg_catalog.btrim(COALESCE(p_label, '')), ''), true, pg_catalog.now()
  )
  ON CONFLICT (wallet_id, slot) DO UPDATE
  SET network = EXCLUDED.network,
      phone = EXCLUDED.phone,
      label = EXCLUDED.label,
      is_active = true,
      updated_at = pg_catalog.now()
  RETURNING id INTO v_id;

  SELECT pg_catalog.jsonb_build_object(
    'ok', true,
    'id', a.id,
    'slot', a.slot,
    'network', a.network,
    'phone', a.phone,
    'label', a.label,
    'is_active', a.is_active
  ) INTO v_result
  FROM public.wallet_withdrawal_accounts AS a
  WHERE a.id = v_id;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.upsert_wallet_withdrawal_account_v2(smallint, text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_wallet_withdrawal_account_v2(smallint, text, text, text, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.create_wallet_withdrawal_v2(
  p_account_id uuid,
  p_amount numeric,
  p_pin text,
  p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wallet uuid := public.wallet_current_user_wallet();
  v_balance numeric;
  v_account public.wallet_withdrawal_accounts%rowtype;
  v_existing public.wallet_withdrawal_requests%rowtype;
  v_request uuid;
  v_amount numeric := p_amount;
  v_phone text;
  v_pin_error text;
BEGIN
  IF p_idempotency_key IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', 'withdrawal_idempotency_key_required');
  END IF;

  -- Lock the wallet first, serializing same-wallet submissions and matching the
  -- account-upsert lock order. Replays return the original request without PIN
  -- re-entry or a second debit.
  SELECT w.balance INTO v_balance
  FROM public.wallets AS w
  WHERE w.id = v_wallet
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet_role_required';
  END IF;

  SELECT r.* INTO v_existing
  FROM public.wallet_withdrawal_requests AS r
  WHERE r.wallet_id = v_wallet
    AND r.idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.account_id IS DISTINCT FROM p_account_id
       OR v_existing.amount IS DISTINCT FROM p_amount THEN
      RETURN pg_catalog.jsonb_build_object(
        'ok', false,
        'error_code', 'withdrawal_idempotency_key_conflict',
        'request_id', v_existing.id,
        'status', v_existing.status,
        'amount', v_existing.amount,
        'network', v_existing.network,
        'phone', v_existing.phone
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'existing', true,
      'request_id', v_existing.id,
      'status', v_existing.status,
      'amount', v_existing.amount,
      'network', v_existing.network,
      'phone', v_existing.phone
    );
  END IF;

  IF v_amount IS NULL OR v_amount::text IN ('NaN', 'Infinity', '-Infinity')
     OR v_amount < 100 OR v_amount <> pg_catalog.trunc(v_amount) THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', 'invalid_payout_amount');
  END IF;

  SELECT a.* INTO v_account
  FROM public.wallet_withdrawal_accounts AS a
  WHERE a.id = p_account_id
    AND a.wallet_id = v_wallet
    AND a.is_active
  FOR SHARE;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', 'withdrawal_account_not_found');
  END IF;
  IF v_account.network <> 'moov' THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', 'payout_network_not_supported');
  END IF;

  -- Revalidate old accounts on every payout request; legacy Moov records with a
  -- non-Moov prefix cannot reserve funds or reach FeexPay.
  v_phone := public.wallet_phone_normalize('moov', v_account.phone);
  v_pin_error := public.wallet_pin_check(v_wallet, p_pin);
  IF v_pin_error IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', v_pin_error);
  END IF;
  IF v_balance < v_amount THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', 'insufficient_available_balance');
  END IF;

  INSERT INTO public.wallet_withdrawal_requests(
    wallet_id, account_id, amount, network, phone, idempotency_key
  ) VALUES (
    v_wallet, v_account.id, v_amount, v_account.network, v_phone, p_idempotency_key
  ) RETURNING id INTO v_request;

  INSERT INTO public.wallet_transactions(
    wallet_id, type, amount, description, reference_type, reference_id
  ) VALUES (
    v_wallet, 'debit', v_amount, 'Retrait demandé - fonds réservés', 'withdrawal', v_request
  );

  UPDATE public.wallets
  SET balance = balance - v_amount,
      updated_at = pg_catalog.now()
  WHERE id = v_wallet
    AND balance >= v_amount;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'insufficient_available_balance';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'existing', false,
    'request_id', v_request,
    'status', 'pending',
    'amount', v_amount,
    'network', v_account.network,
    'phone', v_phone
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_wallet_withdrawal_v2(uuid, numeric, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_wallet_withdrawal_v2(uuid, numeric, text, uuid)
  TO authenticated;

-- Old mobile clients fail closed and must refresh; they can no longer use the
-- pre-idempotency RPCs to reserve funds or bypass the persistent PIN lock.
CREATE OR REPLACE FUNCTION public.upsert_wallet_withdrawal_account(
  p_slot smallint, p_network text, p_phone text, p_label text, p_pin text
)
RETURNS TABLE(id uuid, slot smallint, network text, phone text, label text, is_active boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'wallet_client_update_required';
END;
$$;

CREATE OR REPLACE FUNCTION public.create_wallet_withdrawal(
  p_account_id uuid, p_amount numeric, p_pin text
)
RETURNS TABLE(request_id uuid, status text, amount numeric, network text, phone text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'wallet_client_update_required';
END;
$$;
REVOKE ALL ON FUNCTION public.upsert_wallet_withdrawal_account(smallint, text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_wallet_withdrawal_account(smallint, text, text, text, text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.create_wallet_withdrawal(uuid, numeric, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_wallet_withdrawal(uuid, numeric, text)
  TO authenticated;

-- Keep the old service-only start signature inert while old Edge deployments roll.
CREATE OR REPLACE FUNCTION public.start_feexpay_payout(p_request_id uuid)
RETURNS TABLE(
  attempt_id uuid, request_id uuid, status text, provider_reference text,
  amount numeric, network text, phone text, should_call_provider boolean
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'payout_rpc_upgrade_required';
END;
$$;
REVOKE ALL ON FUNCTION public.start_feexpay_payout(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_feexpay_payout(uuid)
  TO service_role;

-- The Edge Function has already authenticated the caller; SQL re-checks that
-- exact active admin identity. ACL remains service_role-only, never browser-side.
CREATE OR REPLACE FUNCTION public.start_feexpay_payout(
  p_request_id uuid,
  p_actor_id uuid
)
RETURNS TABLE(
  attempt_id uuid, request_id uuid, status text, provider_reference text,
  amount numeric, network text, phone text, should_call_provider boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request public.wallet_withdrawal_requests%rowtype;
  v_attempt public.feexpay_payout_attempts%rowtype;
  v_attempt_id uuid;
BEGIN
  PERFORM 1 FROM public.profiles AS p
  WHERE p.id = p_actor_id
    AND p.is_active
    AND p.roles @> ARRAY['admin'::public.user_role]
  FOR SHARE;
  IF p_actor_id IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  SELECT r.* INTO v_request
  FROM public.wallet_withdrawal_requests AS r
  WHERE r.id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;

  SELECT a.* INTO v_attempt
  FROM public.feexpay_payout_attempts AS a
  WHERE a.withdrawal_request_id = p_request_id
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
  IF v_request.network <> 'moov' THEN
    RAISE EXCEPTION 'payout_network_not_supported';
  END IF;
  IF v_request.amount::text IN ('NaN', 'Infinity', '-Infinity')
     OR v_request.amount < 100
     OR v_request.amount <> pg_catalog.trunc(v_request.amount) THEN
    RAISE EXCEPTION 'invalid_payout_amount';
  END IF;
  IF v_request.phone !~ '^01[0-9]{8}$' THEN
    RAISE EXCEPTION 'invalid_payout_phone';
  END IF;

  v_attempt_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.feexpay_payout_attempts(
    id, withdrawal_request_id, amount, network, phone, status, request_payload
  ) VALUES (
    v_attempt_id, v_request.id, v_request.amount, v_request.network,
    v_request.phone, 'processing',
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

  INSERT INTO public.wallet_withdrawal_audit(
    request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference
  ) VALUES (
    v_request.id, p_actor_id, 'admin', v_request.status, 'processing',
    'feexpay_payout_attempt_created', NULL
  );

  RETURN QUERY SELECT v_attempt.id, v_request.id, v_attempt.status,
    v_attempt.provider_reference, v_attempt.amount, v_attempt.network,
    v_attempt.phone, true;
END;
$$;
REVOKE ALL ON FUNCTION public.start_feexpay_payout(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_feexpay_payout(uuid, uuid)
  TO service_role;

-- Service-role ACL is the authorization boundary. Validate actor attribution when
-- present; null is reserved for verified system/webhook processing.
CREATE OR REPLACE FUNCTION public.finalize_feexpay_payout(
  p_attempt_id uuid,
  p_status text,
  p_provider_reference text,
  p_provider_response jsonb,
  p_reason text,
  p_actor_id uuid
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
  v_actor uuid := p_actor_id;
  v_actor_type text := CASE WHEN p_actor_id IS NULL THEN 'system' ELSE 'admin' END;
  v_refunded boolean := false;
  v_reconciliation_changed boolean := false;
BEGIN
  IF p_actor_id IS NOT NULL THEN
    PERFORM 1 FROM public.profiles AS p
    WHERE p.id = p_actor_id
      AND p.is_active
      AND p.roles @> ARRAY['admin'::public.user_role]
    FOR SHARE;
  END IF;
  IF p_actor_id IS NOT NULL AND NOT FOUND THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_reason IS NOT NULL AND pg_catalog.length(p_reason) > 2000 THEN
    RAISE EXCEPTION 'withdrawal_reason_too_long';
  END IF;

  -- Lock request then attempt consistently with start_feexpay_payout.
  SELECT a.* INTO v_attempt
  FROM public.feexpay_payout_attempts AS a
  WHERE a.id = p_attempt_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payout_attempt_not_found';
  END IF;
  SELECT r.* INTO v_request
  FROM public.wallet_withdrawal_requests AS r
  WHERE r.id = v_attempt.withdrawal_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal_not_found';
  END IF;
  SELECT a.* INTO v_attempt
  FROM public.feexpay_payout_attempts AS a
  WHERE a.id = p_attempt_id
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
    SET status = 'failed', provider_reference = v_provider_reference,
        provider_response = COALESCE(p_provider_response, '{}'::jsonb),
        last_error = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
        updated_at = pg_catalog.now(), processed_at = pg_catalog.now()
    WHERE id = v_attempt.id;
    IF NOT EXISTS (
      SELECT 1 FROM public.wallet_transactions AS wt
      WHERE wt.wallet_id = v_request.wallet_id
        AND wt.reference_id = v_request.id
        AND wt.type = 'credit'
    ) THEN
      PERFORM public.credit_wallet(
        v_request.wallet_id, v_request.amount,
        'Remboursement payout FeexPay échoué', v_request.id
      );
      v_refunded := true;
    END IF;
    UPDATE public.wallet_withdrawal_requests
    SET status = 'failed',
        rejection_reason = NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
        provider_reference = v_provider_reference,
        processed_at = pg_catalog.now(), updated_at = pg_catalog.now()
    WHERE id = v_request.id;
    INSERT INTO public.wallet_withdrawal_audit(
      request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference
    ) VALUES (
      v_request.id, v_actor, v_actor_type, v_request.status, 'failed',
      NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''), v_provider_reference
    );
    RETURN QUERY SELECT v_attempt.id, v_request.id, 'failed'::text, v_refunded;
    RETURN;
  END IF;

  IF v_status IN ('PENDING', 'IN PENDING STATE', 'RECONCILIATION_PENDING', 'UNKNOWN') THEN
    v_reconciliation_changed := v_attempt.status <> 'reconciliation_pending'
      OR v_attempt.last_error IS DISTINCT FROM NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '')
      OR (v_provider_reference IS NOT NULL AND v_attempt.provider_reference IS DISTINCT FROM v_provider_reference);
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
    IF v_reconciliation_changed THEN
      INSERT INTO public.wallet_withdrawal_audit(
        request_id, admin_id, actor_type, from_status, to_status, reason, provider_reference
      ) VALUES (
        v_request.id, v_actor, v_actor_type, v_request.status, v_request.status,
        'payout_reconciliation:' || COALESCE(NULLIF(pg_catalog.btrim(p_reason), ''), 'pending'),
        COALESCE(v_provider_reference, v_attempt.provider_reference)
      );
    END IF;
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

-- Keep the previous 5-argument API unambiguous and fail-closed while Edge
-- Functions roll. New admin calls must provide p_actor_id; webhooks pass NULL.
CREATE OR REPLACE FUNCTION public.finalize_feexpay_payout(
  p_attempt_id uuid,
  p_status text,
  p_provider_reference text DEFAULT NULL,
  p_provider_response jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL
)
RETURNS TABLE(attempt_id uuid, request_id uuid, status text, refunded boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'payout_rpc_upgrade_required';
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_feexpay_payout(uuid, text, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_feexpay_payout(uuid, text, text, jsonb, text)
  TO service_role;

-- Admin-only read model for safe reconciliation without fetching client/raw provider data.
CREATE OR REPLACE FUNCTION public.list_admin_wallet_withdrawals_v2(p_status text DEFAULT 'pending')
RETURNS TABLE(
  id uuid, wallet_id uuid, amount numeric, status text, network text, phone text,
  owner_name text, owner_email text, owner_phone text, created_at timestamptz,
  updated_at timestamptz, processed_at timestamptz, provider_reference text,
  rejection_reason text, attempt_id uuid, attempt_status text,
  attempt_last_error text, attempt_created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  RETURN QUERY
  SELECT r.id, r.wallet_id, r.amount, r.status, r.network, r.phone,
    p.full_name, p.email, p.phone, r.created_at, r.updated_at, r.processed_at,
    COALESCE(r.provider_reference, a.provider_reference), r.rejection_reason,
    a.id, a.status, LEFT(a.last_error, 256), a.created_at
  FROM public.wallet_withdrawal_requests AS r
  JOIN public.wallets AS w ON w.id = r.wallet_id
  JOIN public.profiles AS p ON p.id = w.user_id
  LEFT JOIN public.feexpay_payout_attempts AS a
    ON a.withdrawal_request_id = r.id
  WHERE COALESCE(p_status, 'pending') = 'all'
     OR r.status = COALESCE(p_status, 'pending')
  ORDER BY CASE WHEN r.status = 'pending' THEN 0 WHEN r.status = 'processing' THEN 1 ELSE 2 END,
    r.created_at ASC
  LIMIT 200;
END;
$$;
REVOKE ALL ON FUNCTION public.list_admin_wallet_withdrawals_v2(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_admin_wallet_withdrawals_v2(text)
  TO authenticated;

-- These SECURITY DEFINER routines are trigger-only. Direct API execution is not needed.
REVOKE ALL ON FUNCTION public.hold_seller_payout_for_active_claim()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.reserve_claim_shop_dues()
  FROM PUBLIC, anon, authenticated, service_role;

-- The idempotent credit helper remains callable only by trusted backend code;
-- SECURITY DEFINER callers/trigger owners continue to invoke it as its owner.
REVOKE ALL ON FUNCTION public.credit_wallet(uuid, numeric, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_wallet(uuid, numeric, text, uuid)
  TO service_role;

-- Fail the migration atomically if the financial privilege boundary drifts.
DO $$
BEGIN
  IF pg_catalog.has_function_privilege('anon', 'public.start_feexpay_payout(uuid, uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.start_feexpay_payout(uuid, uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', 'public.start_feexpay_payout(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'payout_start_v2_acl_invalid';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'payout_finalize_acl_invalid';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', 'public.finalize_feexpay_payout(uuid, text, text, jsonb, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'legacy_payout_finalize_acl_invalid';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.create_wallet_withdrawal_v2(uuid, numeric, text, uuid)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated', 'public.create_wallet_withdrawal_v2(uuid, numeric, text, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet_withdrawal_v2_acl_invalid';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.credit_wallet(uuid, numeric, text, uuid)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.credit_wallet(uuid, numeric, text, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'credit_wallet_acl_invalid';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.hold_seller_payout_for_active_claim()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.hold_seller_payout_for_active_claim()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.reserve_claim_shop_dues()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.reserve_claim_shop_dues()', 'EXECUTE') THEN
    RAISE EXCEPTION 'claim_trigger_acl_invalid';
  END IF;
END;
$$;

COMMIT;
