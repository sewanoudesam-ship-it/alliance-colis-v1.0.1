-- Restore the authenticated wallet owner path for managing withdrawal accounts.
-- No financial movement is created or modified by this grant.
REVOKE ALL ON FUNCTION public.upsert_wallet_withdrawal_account(smallint, text, text, text, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_wallet_withdrawal_account(smallint, text, text, text, text)
  TO authenticated;
