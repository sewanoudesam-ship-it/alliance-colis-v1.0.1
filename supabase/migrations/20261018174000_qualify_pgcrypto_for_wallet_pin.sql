-- pgcrypto is installed in the `extensions` schema in production.
-- Wallet RPCs use a restricted search_path, so pgcrypto calls must be schema-qualified.
-- CREATE OR REPLACE preserves the existing ownership and EXECUTE ACLs.

CREATE OR REPLACE FUNCTION public.set_wallet_pin(p_pin text)
RETURNS TABLE(configured boolean, configured_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_wallet uuid := public.wallet_current_user_wallet();
  v_set_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  IF p_pin IS NULL OR p_pin !~ '^[0-9]{5}$' THEN
    RAISE EXCEPTION 'wallet_pin_must_be_5_digits';
  END IF;

  UPDATE public.wallets
  SET pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 12)),
      pin_set_at = now(),
      pin_failed_attempts = 0,
      pin_locked_until = NULL,
      updated_at = now()
  WHERE id = v_wallet
  RETURNING pin_set_at INTO v_set_at;

  IF v_set_at IS NULL THEN
    RAISE EXCEPTION 'wallet_not_found';
  END IF;

  RETURN QUERY SELECT true, v_set_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_wallet_pin(p_wallet uuid, p_pin text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_hash text;
  v_attempts integer;
  v_locked_until timestamptz;
BEGIN
  SELECT pin_hash, pin_failed_attempts, pin_locked_until
  INTO v_hash, v_attempts, v_locked_until
  FROM public.wallets
  WHERE id = p_wallet
  FOR UPDATE;

  IF v_hash IS NULL THEN
    RAISE EXCEPTION 'wallet_pin_required';
  END IF;

  IF v_locked_until IS NOT NULL AND v_locked_until > now() THEN
    RAISE EXCEPTION 'wallet_pin_temporarily_locked';
  END IF;

  IF extensions.crypt(COALESCE(p_pin, ''), v_hash) <> v_hash THEN
    UPDATE public.wallets
    SET pin_failed_attempts = COALESCE(v_attempts, 0) + 1,
        pin_locked_until = CASE
          WHEN COALESCE(v_attempts, 0) + 1 >= 5 THEN now() + interval '15 minutes'
          ELSE NULL
        END
    WHERE id = p_wallet;
    RAISE EXCEPTION 'invalid_wallet_pin';
  END IF;

  UPDATE public.wallets
  SET pin_failed_attempts = 0,
      pin_locked_until = NULL
  WHERE id = p_wallet;
END;
$$;
