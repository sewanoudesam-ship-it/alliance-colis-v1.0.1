-- Fix the referral invite RPC ambiguity reported by the partner UI.
-- The output columns campaign_id/code/status share names with table columns.
-- Use the existing unique constraint explicitly so PostgreSQL never resolves
-- campaign_id as an output variable in the ON CONFLICT target.

CREATE OR REPLACE FUNCTION public.get_or_create_referral_invite_code(p_campaign_id uuid)
RETURNS TABLE(campaign_id uuid, code text, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_campaign public.referral_campaigns%rowtype;
  v_code text;
  v_existing public.referral_invite_codes%rowtype;
  v_now timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;
  IF NOT public.is_referral_program_participant() THEN
    RAISE EXCEPTION 'referral_participant_required';
  END IF;

  SELECT * INTO v_campaign
  FROM public.referral_campaigns AS rc
  WHERE rc.id = p_campaign_id
  FOR SHARE;

  v_now := clock_timestamp();
  IF NOT FOUND
     OR v_campaign.status <> 'active'
     OR v_campaign.starts_at IS NULL
     OR v_campaign.starts_at > v_now
     OR v_campaign.closes_at IS NULL
     OR v_campaign.closes_at <= v_now
     OR v_campaign.closes_at <= v_campaign.starts_at THEN
    RAISE EXCEPTION 'campaign_not_active';
  END IF;

  SELECT ric.* INTO v_existing
  FROM public.referral_invite_codes AS ric
  WHERE ric.campaign_id = p_campaign_id
    AND ric.referrer_id = auth.uid()
    AND ric.status = 'active';
  IF FOUND THEN
    RETURN QUERY
      SELECT v_existing.campaign_id, v_existing.code, v_existing.status;
    RETURN;
  END IF;

  v_code := 'AC-' || upper(substr(md5(auth.uid()::text || ':' || p_campaign_id::text), 1, 10));

  INSERT INTO public.referral_invite_codes AS ric (campaign_id, referrer_id, code)
  VALUES (p_campaign_id, auth.uid(), v_code)
  ON CONFLICT ON CONSTRAINT referral_invite_codes_campaign_id_referrer_id_key
  DO UPDATE SET status = 'active', revoked_at = NULL
  RETURNING ric.campaign_id, ric.code, ric.status
  INTO campaign_id, code, status;

  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_or_create_referral_invite_code(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_referral_invite_code(uuid) TO authenticated;
