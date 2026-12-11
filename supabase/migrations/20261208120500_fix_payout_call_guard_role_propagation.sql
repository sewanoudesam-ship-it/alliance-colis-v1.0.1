-- Supabase Edge RPC calls do not reliably expose request.jwt.claim.role
-- inside SECURITY DEFINER functions. The function remains ACL-restricted to
-- service_role; remove the redundant claim check so the payout guard can run.

CREATE OR REPLACE FUNCTION public.mark_feexpay_provider_call_started(p_attempt_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_updated_count integer := 0;
BEGIN
  UPDATE public.feexpay_payout_attempts
  SET provider_call_started_at = now(), updated_at = now()
  WHERE id = p_attempt_id
    AND status = 'processing'
    AND provider_reference IS NULL
    AND provider_call_started_at IS NULL;

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  RETURN v_updated_count = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_feexpay_provider_call_started(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_feexpay_provider_call_started(uuid)
  TO service_role;
