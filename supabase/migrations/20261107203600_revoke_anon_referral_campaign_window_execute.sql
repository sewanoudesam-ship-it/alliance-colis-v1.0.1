-- Security hardening: the frontend uses the authenticated-only
-- list_current_referral_campaigns() RPC. The SECURITY DEFINER helper below
-- must not be callable by anonymous clients.
REVOKE EXECUTE ON FUNCTION public.get_public_referral_campaign_window() FROM anon;
