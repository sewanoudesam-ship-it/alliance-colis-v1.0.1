-- Alliance Colis — réaligner l'authentification du worker email wallet avec le secret Vault du cron.
-- Le secret n'est jamais renvoyé : la RPC retourne uniquement un booléen.

CREATE OR REPLACE FUNCTION public.verify_wallet_email_worker_token(p_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_expected text;
BEGIN
  IF p_token IS NULL OR length(p_token) < 16 THEN
    RETURN false;
  END IF;

  SELECT decrypted_secret
  INTO v_expected
  FROM vault.decrypted_secrets
  WHERE name = 'alliance_kyc_email_worker_token'
  LIMIT 1;

  RETURN v_expected IS NOT NULL AND p_token = v_expected;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_wallet_email_worker_token(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_wallet_email_worker_token(text)
  TO service_role;

CREATE INDEX IF NOT EXISTS wallet_email_notifications_user_id_idx
  ON public.wallet_email_notifications(user_id);
