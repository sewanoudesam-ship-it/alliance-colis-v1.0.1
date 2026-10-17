DROP FUNCTION IF EXISTS public.get_wallet_financial_summary();

CREATE FUNCTION public.get_wallet_financial_summary()
RETURNS TABLE(wallet_id uuid, available_balance numeric, pending_balance numeric, updated_at timestamptz, pin_configured boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT w.id, w.balance,
    COALESCE((SELECT SUM(p.amount) FROM public.scheduled_wallet_payouts p WHERE p.wallet_id=w.id AND p.status IN ('pending','processing')), 0),
    w.updated_at, (w.pin_hash IS NOT NULL)
  FROM public.wallets w WHERE w.id=public.wallet_current_user_wallet();
$$;
GRANT EXECUTE ON FUNCTION public.get_wallet_financial_summary() TO authenticated;
