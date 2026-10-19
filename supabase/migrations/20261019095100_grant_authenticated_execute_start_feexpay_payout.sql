-- Allow authenticated admin sessions to reach the protected payout RPC.
-- The function itself still enforces the active admin profile check.
GRANT EXECUTE ON FUNCTION public.start_feexpay_payout(uuid) TO authenticated;
