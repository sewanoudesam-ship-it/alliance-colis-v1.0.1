-- Allow authenticated admin sessions to reach the protected payout finalization RPC.
-- The function itself still enforces the active admin profile check.
GRANT EXECUTE ON FUNCTION public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid) TO authenticated;
