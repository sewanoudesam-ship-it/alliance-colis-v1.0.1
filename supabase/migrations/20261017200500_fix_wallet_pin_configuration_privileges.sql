-- Harden wallet PIN configuration and expose a stable status contract.
-- The previous migration relied on PUBLIC revocation only; explicitly revoke anon.

DROP FUNCTION IF EXISTS public.set_wallet_pin(text);

CREATE FUNCTION public.set_wallet_pin(p_pin text)
RETURNS TABLE(configured boolean, configured_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_wallet uuid := public.wallet_current_user_wallet();
  v_set_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_pin IS NULL OR p_pin !~ '^[0-9]{5}$' THEN
    RAISE EXCEPTION 'wallet_pin_must_be_5_digits';
  END IF;
  UPDATE public.wallets
  SET pin_hash = crypt(p_pin, gen_salt('bf', 12)),
      pin_set_at = now(),
      pin_failed_attempts = 0,
      pin_locked_until = NULL,
      updated_at = now()
  WHERE id = v_wallet
  RETURNING pin_set_at INTO v_set_at;
  IF v_set_at IS NULL THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  RETURN QUERY SELECT true, v_set_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_wallet_pin_status()
RETURNS TABLE(configured boolean, configured_at timestamptz, locked_until timestamptz)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT (w.pin_hash IS NOT NULL), w.pin_set_at, w.pin_locked_until
  FROM public.wallets w
  WHERE w.id = public.wallet_current_user_wallet();
$$;

REVOKE ALL ON FUNCTION public.set_wallet_pin(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_wallet_pin_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_wallet_pin(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_wallet_pin_status() TO authenticated;
