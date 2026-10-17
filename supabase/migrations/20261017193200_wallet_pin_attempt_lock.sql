CREATE OR REPLACE FUNCTION public.assert_wallet_pin(p_wallet uuid, p_pin text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_hash text; v_attempts integer; v_locked_until timestamptz;
BEGIN
  SELECT pin_hash, pin_failed_attempts, pin_locked_until INTO v_hash, v_attempts, v_locked_until
  FROM public.wallets WHERE id=p_wallet FOR UPDATE;
  IF v_hash IS NULL THEN RAISE EXCEPTION 'wallet_pin_required'; END IF;
  IF v_locked_until IS NOT NULL AND v_locked_until > now() THEN RAISE EXCEPTION 'wallet_pin_temporarily_locked'; END IF;
  IF crypt(COALESCE(p_pin,''), v_hash) <> v_hash THEN
    UPDATE public.wallets SET pin_failed_attempts=COALESCE(v_attempts,0)+1, pin_locked_until=CASE WHEN COALESCE(v_attempts,0)+1 >= 5 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=p_wallet;
    RAISE EXCEPTION 'invalid_wallet_pin';
  END IF;
  UPDATE public.wallets SET pin_failed_attempts=0, pin_locked_until=NULL WHERE id=p_wallet;
END;
$$;
REVOKE ALL ON FUNCTION public.assert_wallet_pin(uuid,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.upsert_wallet_withdrawal_account(p_slot smallint,p_network text,p_phone text,p_label text,p_pin text)
RETURNS TABLE(id uuid,slot smallint,network text,phone text,label text,is_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v_wallet uuid:=public.wallet_current_user_wallet(); v_phone text; v_id uuid;
BEGIN
  IF p_slot NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'withdrawal_account_limit'; END IF;
  PERFORM public.assert_wallet_pin(v_wallet,p_pin);
  v_phone:=public.wallet_phone_normalize(p_network,p_phone);
  INSERT INTO public.wallet_withdrawal_accounts(wallet_id,slot,network,phone,label,is_active,updated_at) VALUES(v_wallet,p_slot,p_network,v_phone,NULLIF(trim(p_label),''),true,now()) ON CONFLICT(wallet_id,slot) DO UPDATE SET network=EXCLUDED.network,phone=EXCLUDED.phone,label=EXCLUDED.label,is_active=true,updated_at=now() RETURNING wallet_withdrawal_accounts.id INTO v_id;
  RETURN QUERY SELECT a.id,a.slot,a.network,a.phone,a.label,a.is_active FROM public.wallet_withdrawal_accounts a WHERE a.id=v_id;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.create_wallet_withdrawal(p_account_id uuid,p_amount numeric,p_pin text)
RETURNS TABLE(request_id uuid,status text,amount numeric,network text,phone text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v_wallet uuid:=public.wallet_current_user_wallet(); v_account public.wallet_withdrawal_accounts%rowtype; v_request uuid; v_balance numeric;
BEGIN
  IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'invalid_withdrawal_amount'; END IF;
  SELECT * INTO v_account FROM public.wallet_withdrawal_accounts WHERE id=p_account_id AND wallet_id=v_wallet AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_account_not_found'; END IF;
  PERFORM public.assert_wallet_pin(v_wallet,p_pin);
  SELECT balance INTO v_balance FROM public.wallets WHERE id=v_wallet FOR UPDATE;
  IF v_balance < p_amount THEN RAISE EXCEPTION 'insufficient_available_balance'; END IF;
  INSERT INTO public.wallet_withdrawal_requests(wallet_id,account_id,amount,network,phone) VALUES(v_wallet,v_account.id,round(p_amount,2),v_account.network,v_account.phone) RETURNING id INTO v_request;
  INSERT INTO public.wallet_transactions(wallet_id,type,amount,description,reference_type,reference_id) VALUES(v_wallet,'debit',round(p_amount,2),'Retrait demandé - fonds réservés','withdrawal',v_request);
  UPDATE public.wallets SET balance=balance-round(p_amount,2),updated_at=now() WHERE id=v_wallet;
  RETURN QUERY SELECT v_request,'pending'::text,round(p_amount,2),v_account.network,v_account.phone;
END;
$fn$;
GRANT EXECUTE ON FUNCTION public.upsert_wallet_withdrawal_account(smallint,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_wallet_withdrawal(uuid,numeric,text) TO authenticated;
