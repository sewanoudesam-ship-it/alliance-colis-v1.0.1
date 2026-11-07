-- Alliance Colis V1 — sécuriser le remplacement du PIN wallet.
-- Première configuration : p_current_pin peut être NULL uniquement si aucun PIN n'existe.
-- Changement : p_current_pin est obligatoire et vérifié avec le verrouillage anti-brute-force.

CREATE OR REPLACE FUNCTION public.set_wallet_pin(
  p_pin text,
  p_current_pin text
)
RETURNS TABLE(configured boolean, configured_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_wallet uuid := public.wallet_current_user_wallet();
  v_existing_hash text;
  v_pin_error text;
  v_set_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  IF p_pin IS NULL OR p_pin !~ '^[0-9]{5}$' THEN
    RAISE EXCEPTION 'wallet_pin_must_be_5_digits';
  END IF;

  SELECT w.pin_hash
    INTO v_existing_hash
  FROM public.wallets AS w
  WHERE w.id = v_wallet;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet_not_found';
  END IF;

  IF v_existing_hash IS NOT NULL THEN
    IF p_current_pin IS NULL OR p_current_pin !~ '^[0-9]{5}$' THEN
      RAISE EXCEPTION 'wallet_current_pin_required';
    END IF;

    v_pin_error := public.wallet_pin_check(v_wallet, p_current_pin);
    IF v_pin_error IS NOT NULL THEN
      RAISE EXCEPTION USING MESSAGE = v_pin_error;
    END IF;
  END IF;

  UPDATE public.wallets
  SET pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 12)),
      pin_set_at = pg_catalog.now(),
      pin_failed_attempts = 0,
      pin_locked_until = NULL,
      updated_at = pg_catalog.now()
  WHERE id = v_wallet
  RETURNING pin_set_at INTO v_set_at;

  IF v_set_at IS NULL THEN
    RAISE EXCEPTION 'wallet_not_found';
  END IF;

  RETURN QUERY SELECT true, v_set_at;
END;
$$;

-- L'ancienne signature reste sûre pour les clients non encore mis à jour :
-- elle fonctionne pour la première configuration, mais exige l'ancien PIN ensuite.
CREATE OR REPLACE FUNCTION public.set_wallet_pin(p_pin text)
RETURNS TABLE(configured boolean, configured_at timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT * FROM public.set_wallet_pin(p_pin, NULL);
$$;

REVOKE ALL ON FUNCTION public.set_wallet_pin(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_wallet_pin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_wallet_pin(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_wallet_pin(text) TO authenticated;
