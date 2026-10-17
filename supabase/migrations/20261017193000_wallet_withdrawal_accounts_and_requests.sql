-- Wallet professional withdrawal layer.
-- Sensitive actions are server-side, PIN protected and auditable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE public.wallets
  ADD COLUMN IF NOT EXISTS pin_hash text,
  ADD COLUMN IF NOT EXISTS pin_set_at timestamptz,
  ADD COLUMN IF NOT EXISTS pin_failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pin_locked_until timestamptz;

CREATE TABLE IF NOT EXISTS public.wallet_withdrawal_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.wallets(id) ON DELETE CASCADE,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 4),
  network text NOT NULL CHECK (network IN ('moov', 'mtn', 'orange', 'wave')),
  phone text NOT NULL,
  label text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wallet_id, slot),
  UNIQUE (wallet_id, network, phone)
);

CREATE TABLE IF NOT EXISTS public.wallet_withdrawal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.wallets(id),
  account_id uuid NOT NULL REFERENCES public.wallet_withdrawal_accounts(id),
  amount numeric NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'paid', 'rejected', 'failed')),
  network text NOT NULL,
  phone text NOT NULL,
  provider_reference text,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (id)
);

CREATE INDEX IF NOT EXISTS wallet_withdrawal_requests_wallet_idx
  ON public.wallet_withdrawal_requests (wallet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_withdrawal_requests_status_idx
  ON public.wallet_withdrawal_requests (status, created_at);

ALTER TABLE public.wallet_withdrawal_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_withdrawal_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_withdrawal_accounts FROM anon, authenticated;
REVOKE ALL ON public.wallet_withdrawal_requests FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.wallet_phone_normalize(p_network text, p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE v_phone text := regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
BEGIN
  IF p_network NOT IN ('moov', 'mtn', 'orange', 'wave') THEN
    RAISE EXCEPTION 'unsupported_withdrawal_network';
  END IF;
  IF p_network IN ('moov', 'mtn', 'orange') AND v_phone !~ '^(01|05|07)[0-9]{8}$' THEN
    RAISE EXCEPTION 'invalid_withdrawal_phone_prefix';
  END IF;
  IF p_network = 'wave' AND v_phone !~ '^[0-9]{10}$' THEN
    RAISE EXCEPTION 'invalid_wave_phone';
  END IF;
  RETURN v_phone;
END;
$$;

CREATE OR REPLACE FUNCTION public.wallet_current_user_wallet()
RETURNS uuid
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_wallet uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id INTO v_wallet FROM public.wallets WHERE user_id = auth.uid() AND wallet_type IN ('seller', 'courier') LIMIT 1;
  IF v_wallet IS NULL THEN RAISE EXCEPTION 'wallet_role_required'; END IF;
  RETURN v_wallet;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_wallet_pin(p_pin text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_wallet uuid := public.wallet_current_user_wallet();
BEGIN
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{5}$' THEN RAISE EXCEPTION 'wallet_pin_must_be_5_digits'; END IF;
  UPDATE public.wallets SET pin_hash = crypt(p_pin, gen_salt('bf', 10)), pin_set_at = now(), pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = now() WHERE id = v_wallet;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_wallet_withdrawal_accounts()
RETURNS TABLE(id uuid, slot smallint, network text, phone text, label text, is_active boolean, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT a.id, a.slot, a.network, a.phone, a.label, a.is_active, a.created_at
  FROM public.wallet_withdrawal_accounts a
  WHERE a.wallet_id = public.wallet_current_user_wallet() AND a.is_active
  ORDER BY a.slot;
$$;

CREATE OR REPLACE FUNCTION public.upsert_wallet_withdrawal_account(p_slot smallint, p_network text, p_phone text, p_label text, p_pin text)
RETURNS TABLE(id uuid, slot smallint, network text, phone text, label text, is_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_wallet uuid := public.wallet_current_user_wallet(); v_phone text; v_hash text; v_id uuid;
BEGIN
  IF p_slot NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'withdrawal_account_limit'; END IF;
  SELECT pin_hash INTO v_hash FROM public.wallets WHERE id = v_wallet FOR UPDATE;
  IF v_hash IS NULL THEN RAISE EXCEPTION 'wallet_pin_required'; END IF;
  IF crypt(COALESCE(p_pin, ''), v_hash) <> v_hash THEN RAISE EXCEPTION 'invalid_wallet_pin'; END IF;
  v_phone := public.wallet_phone_normalize(p_network, p_phone);
  INSERT INTO public.wallet_withdrawal_accounts(wallet_id, slot, network, phone, label, is_active, updated_at)
  VALUES (v_wallet, p_slot, p_network, v_phone, NULLIF(trim(p_label), ''), true, now())
  ON CONFLICT (wallet_id, slot) DO UPDATE SET network=EXCLUDED.network, phone=EXCLUDED.phone, label=EXCLUDED.label, is_active=true, updated_at=now()
  RETURNING wallet_withdrawal_accounts.id INTO v_id;
  RETURN QUERY SELECT a.id, a.slot, a.network, a.phone, a.label, a.is_active FROM public.wallet_withdrawal_accounts a WHERE a.id=v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_wallet_financial_summary()
RETURNS TABLE(wallet_id uuid, available_balance numeric, pending_balance numeric, updated_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT w.id, w.balance,
    COALESCE((SELECT SUM(p.amount) FROM public.scheduled_wallet_payouts p WHERE p.wallet_id=w.id AND p.status IN ('pending','processing')), 0),
    w.updated_at
  FROM public.wallets w WHERE w.id=public.wallet_current_user_wallet();
$$;

CREATE OR REPLACE FUNCTION public.create_wallet_withdrawal(p_account_id uuid, p_amount numeric, p_pin text)
RETURNS TABLE(request_id uuid, status text, amount numeric, network text, phone text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_wallet uuid := public.wallet_current_user_wallet(); v_hash text; v_account public.wallet_withdrawal_accounts%rowtype; v_request uuid;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'invalid_withdrawal_amount'; END IF;
  SELECT * INTO v_account FROM public.wallet_withdrawal_accounts WHERE id=p_account_id AND wallet_id=v_wallet AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_account_not_found'; END IF;
  SELECT pin_hash INTO v_hash FROM public.wallets WHERE id=v_wallet FOR UPDATE;
  IF v_hash IS NULL THEN RAISE EXCEPTION 'wallet_pin_required'; END IF;
  IF crypt(COALESCE(p_pin, ''), v_hash) <> v_hash THEN RAISE EXCEPTION 'invalid_wallet_pin'; END IF;
  IF (SELECT balance FROM public.wallets WHERE id=v_wallet) < p_amount THEN RAISE EXCEPTION 'insufficient_available_balance'; END IF;
  INSERT INTO public.wallet_withdrawal_requests(wallet_id, account_id, amount, network, phone)
  VALUES (v_wallet, v_account.id, round(p_amount, 2), v_account.network, v_account.phone) RETURNING id INTO v_request;
  INSERT INTO public.wallet_transactions(wallet_id, type, amount, description, reference_type, reference_id)
  VALUES (v_wallet, 'debit', round(p_amount, 2), 'Retrait demandé - fonds réservés', 'withdrawal', v_request);
  UPDATE public.wallets SET balance=balance-round(p_amount,2), updated_at=now() WHERE id=v_wallet;
  RETURN QUERY SELECT v_request, 'pending'::text, round(p_amount,2), v_account.network, v_account.phone;
END;
$$;

REVOKE ALL ON FUNCTION public.wallet_phone_normalize(text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wallet_current_user_wallet() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_wallet_pin(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_wallet_withdrawal_accounts() TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_wallet_withdrawal_account(smallint,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_wallet_financial_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_wallet_withdrawal(uuid,numeric,text) TO authenticated;
