-- Production repair: the frontend calls the v2 idempotent withdrawal RPC, but the
-- live database still exposed only the legacy contract. Add the missing contract
-- without rewriting existing withdrawal or wallet rows.

ALTER TABLE public.wallet_withdrawal_requests
  ADD COLUMN IF NOT EXISTS idempotency_key uuid;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_withdrawal_requests_wallet_idempotency_uq
  ON public.wallet_withdrawal_requests(wallet_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.wallet_pin_check(p_wallet uuid, p_pin text)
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
  FROM public.wallets w
  WHERE w.id = p_wallet
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_role_required'; END IF;
  IF v_hash IS NULL THEN RETURN 'wallet_pin_required'; END IF;
  IF v_locked_until IS NOT NULL AND v_locked_until > pg_catalog.now() THEN
    RETURN 'wallet_pin_temporarily_locked';
  END IF;
  IF extensions.crypt(COALESCE(p_pin, ''), v_hash) IS DISTINCT FROM v_hash THEN
    v_attempts := COALESCE(v_attempts, 0) + 1;
    UPDATE public.wallets
      SET pin_failed_attempts = v_attempts,
          pin_locked_until = CASE WHEN v_attempts >= 5 THEN pg_catalog.now() + interval '15 minutes' ELSE NULL END
      WHERE id = p_wallet;
    RETURN 'invalid_wallet_pin';
  END IF;
  UPDATE public.wallets SET pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = p_wallet;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet_pin_check(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_wallet_withdrawal_v2(
  p_account_id uuid, p_amount numeric, p_pin text, p_idempotency_key uuid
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
  v_phone text;
  v_pin_error text;
BEGIN
  IF p_idempotency_key IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'withdrawal_idempotency_key_required');
  END IF;
  SELECT w.balance INTO v_balance FROM public.wallets w WHERE w.id=v_wallet FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_role_required'; END IF;
  SELECT r.* INTO v_existing FROM public.wallet_withdrawal_requests r
    WHERE r.wallet_id=v_wallet AND r.idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF v_existing.account_id IS DISTINCT FROM p_account_id OR v_existing.amount IS DISTINCT FROM p_amount THEN
      RETURN jsonb_build_object('ok',false,'error_code','withdrawal_idempotency_key_conflict','request_id',v_existing.id,'status',v_existing.status,'amount',v_existing.amount,'network',v_existing.network,'phone',v_existing.phone);
    END IF;
    RETURN jsonb_build_object('ok',true,'existing',true,'request_id',v_existing.id,'status',v_existing.status,'amount',v_existing.amount,'network',v_existing.network,'phone',v_existing.phone);
  END IF;
  IF p_amount IS NULL OR p_amount < 100 OR p_amount <> trunc(p_amount) THEN
    RETURN jsonb_build_object('ok',false,'error_code','invalid_payout_amount');
  END IF;
  SELECT a.* INTO v_account FROM public.wallet_withdrawal_accounts a
    WHERE a.id=p_account_id AND a.wallet_id=v_wallet AND a.is_active FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error_code','withdrawal_account_not_found'); END IF;
  IF v_account.network <> 'moov' THEN RETURN jsonb_build_object('ok',false,'error_code','payout_network_not_supported'); END IF;
  v_phone := public.wallet_phone_normalize('moov', v_account.phone);
  v_pin_error := public.wallet_pin_check(v_wallet,p_pin);
  IF v_pin_error IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'error_code',v_pin_error); END IF;
  IF v_balance < p_amount THEN RETURN jsonb_build_object('ok',false,'error_code','insufficient_available_balance'); END IF;
  INSERT INTO public.wallet_withdrawal_requests(wallet_id,account_id,amount,network,phone,idempotency_key)
    VALUES(v_wallet,v_account.id,p_amount,v_account.network,v_phone,p_idempotency_key) RETURNING id INTO v_request;
  INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,reference_type,reference_id)
    VALUES(v_wallet,'debit',p_amount,'Retrait demandé - fonds réservés','withdrawal',v_request);
  UPDATE public.wallets SET balance=balance-p_amount,updated_at=pg_catalog.now() WHERE id=v_wallet AND balance>=p_amount;
  IF NOT FOUND THEN RAISE EXCEPTION 'insufficient_available_balance'; END IF;
  RETURN jsonb_build_object('ok',true,'existing',false,'request_id',v_request,'status','pending','amount',p_amount,'network',v_account.network,'phone',v_phone);
END;
$$;
REVOKE ALL ON FUNCTION public.create_wallet_withdrawal_v2(uuid,numeric,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_wallet_withdrawal_v2(uuid,numeric,text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.start_feexpay_payout(p_request_id uuid, p_actor_id uuid)
RETURNS TABLE(attempt_id uuid, request_id uuid, status text, provider_reference text, amount numeric, network text, phone text, should_call_provider boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE r public.wallet_withdrawal_requests%rowtype; a public.feexpay_payout_attempts%rowtype; aid uuid;
BEGIN
  PERFORM 1 FROM public.profiles p WHERE p.id=p_actor_id AND p.is_active AND p.roles @> ARRAY['admin'::public.user_role] FOR SHARE;
  IF p_actor_id IS NULL OR NOT FOUND THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO r FROM public.wallet_withdrawal_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  SELECT * INTO a FROM public.feexpay_payout_attempts WHERE withdrawal_request_id=p_request_id FOR UPDATE;
  IF FOUND THEN RETURN QUERY SELECT a.id,r.id,a.status,a.provider_reference,a.amount,a.network,a.phone,false; RETURN; END IF;
  IF r.status NOT IN ('pending','processing') THEN RAISE EXCEPTION 'withdrawal_not_pending'; END IF;
  IF r.network <> 'moov' THEN RAISE EXCEPTION 'payout_network_not_supported'; END IF;
  IF r.amount < 100 OR r.amount <> trunc(r.amount) THEN RAISE EXCEPTION 'invalid_payout_amount'; END IF;
  IF r.phone !~ '^01[0-9]{8}$' THEN RAISE EXCEPTION 'invalid_payout_phone'; END IF;
  aid := gen_random_uuid();
  INSERT INTO public.feexpay_payout_attempts(id,withdrawal_request_id,amount,network,phone,status,request_payload)
    VALUES(aid,r.id,r.amount,r.network,r.phone,'processing',jsonb_build_object('request_id',r.id,'network',r.network,'amount',r.amount,'callback_info',aid::text)) RETURNING * INTO a;
  UPDATE public.wallet_withdrawal_requests SET status='processing',updated_at=now() WHERE id=r.id;
  INSERT INTO public.wallet_withdrawal_audit(request_id,admin_id,actor_type,from_status,to_status,reason,provider_reference)
    VALUES(r.id,p_actor_id,'admin',r.status,'processing','feexpay_payout_attempt_created',null);
  RETURN QUERY SELECT a.id,r.id,a.status,a.provider_reference,a.amount,a.network,a.phone,true;
END;
$$;
REVOKE ALL ON FUNCTION public.start_feexpay_payout(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_feexpay_payout(uuid,uuid) TO service_role;
