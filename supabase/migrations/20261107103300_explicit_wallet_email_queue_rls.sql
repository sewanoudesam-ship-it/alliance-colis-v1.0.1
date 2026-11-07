-- Internal payout email queue: no direct client access.
-- Service-role workers bypass RLS and retain their existing operational access.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'wallet_email_notifications'
      AND policyname = 'wallet_email_notifications_no_public_access'
  ) THEN
    CREATE POLICY wallet_email_notifications_no_public_access
      ON public.wallet_email_notifications
      FOR ALL
      TO anon, authenticated
      USING (false)
      WITH CHECK (false);
  END IF;
END
$$;
