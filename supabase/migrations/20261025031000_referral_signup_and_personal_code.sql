-- Alliance Colis — referral signup flow and personal invite codes.
-- The server remains authoritative for campaign visibility, eligibility and code format.

CREATE OR REPLACE FUNCTION public.get_public_referral_campaign_window()
RETURNS TABLE(
  campaign_id uuid,
  campaign_name text,
  starts_at timestamptz,
  closes_at timestamptz,
  server_now timestamptz,
  is_open boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH server_clock AS (SELECT clock_timestamp() AS as_of)
  SELECT c.id,
         c.name,
         c.starts_at,
         c.closes_at,
         s.as_of,
         true
  FROM public.referral_campaigns AS c
  CROSS JOIN server_clock AS s
  WHERE c.status = 'active'
    AND c.starts_at IS NOT NULL
    AND c.starts_at <= s.as_of
    AND c.closes_at IS NOT NULL
    AND c.closes_at > s.as_of
  ORDER BY c.starts_at DESC, c.created_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_referral_campaign_window() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_referral_campaign_window() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_or_create_referral_invite_code(p_campaign_id uuid)
RETURNS TABLE(campaign_id uuid, code text, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_campaign public.referral_campaigns%rowtype;
  v_profile public.profiles%rowtype;
  v_existing public.referral_invite_codes%rowtype;
  v_first_name text;
  v_digits text;
  v_code text;
  v_now timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT public.is_referral_program_participant() THEN RAISE EXCEPTION 'referral_participant_required'; END IF;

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
    RETURN QUERY SELECT v_existing.campaign_id, v_existing.code, v_existing.status;
    RETURN;
  END IF;

  SELECT * INTO v_profile FROM public.profiles AS p WHERE p.id = auth.uid();
  v_first_name := regexp_replace(split_part(trim(v_profile.full_name), ' ', 1), '[^[:alpha:]]', '', 'g');
  IF coalesce(v_first_name, '') = '' THEN RAISE EXCEPTION 'profile_first_name_required'; END IF;

  v_digits := lpad(mod(hashtext(auth.uid()::text || ':' || p_campaign_id::text)::bigint + 2147483648, 10000)::text, 4, '0');
  v_code := v_first_name || v_digits;

  INSERT INTO public.referral_invite_codes AS ric (campaign_id, referrer_id, code)
  VALUES (p_campaign_id, auth.uid(), v_code)
  ON CONFLICT ON CONSTRAINT referral_invite_codes_campaign_id_referrer_id_key
  DO UPDATE SET status = 'active', revoked_at = NULL
  RETURNING ric.campaign_id, ric.code, ric.status
  INTO campaign_id, code, status;

  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'referral_code_generation_conflict';
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_referral_invite_code(p_campaign_id uuid, p_code text)
RETURNS TABLE(campaign_id uuid, code text, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_campaign public.referral_campaigns%rowtype;
  v_profile public.profiles%rowtype;
  v_first_name text;
  v_digits text;
  v_code text;
  v_now timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT public.is_referral_program_participant() THEN RAISE EXCEPTION 'referral_participant_required'; END IF;

  SELECT * INTO v_campaign
  FROM public.referral_campaigns AS rc
  WHERE rc.id = p_campaign_id
  FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND
     OR v_campaign.status <> 'active'
     OR v_campaign.starts_at IS NULL
     OR v_campaign.starts_at > v_now
     OR v_campaign.closes_at IS NULL
     OR v_campaign.closes_at <= v_now THEN
    RAISE EXCEPTION 'campaign_not_active';
  END IF;

  SELECT * INTO v_profile FROM public.profiles AS p WHERE p.id = auth.uid();
  v_first_name := regexp_replace(split_part(trim(v_profile.full_name), ' ', 1), '[^[:alpha:]]', '', 'g');
  IF coalesce(v_first_name, '') = '' THEN RAISE EXCEPTION 'profile_first_name_required'; END IF;

  IF trim(coalesce(p_code, '')) !~* ('^' || v_first_name || '[0-9]{1,4}$') THEN
    RAISE EXCEPTION 'referral_code_must_use_first_name_and_one_to_four_digits';
  END IF;
  v_digits := regexp_replace(trim(p_code), '^[^0-9]+', '');
  IF v_digits !~ '^[0-9]{1,4}$' THEN
    RAISE EXCEPTION 'referral_code_must_use_first_name_and_one_to_four_digits';
  END IF;
  v_code := v_first_name || v_digits;

  INSERT INTO public.referral_invite_codes AS ric (campaign_id, referrer_id, code)
  VALUES (p_campaign_id, auth.uid(), v_code)
  ON CONFLICT ON CONSTRAINT referral_invite_codes_campaign_id_referrer_id_key
  DO UPDATE SET code = EXCLUDED.code, status = 'active', revoked_at = NULL
  RETURNING ric.campaign_id, ric.code, ric.status
  INTO campaign_id, code, status;

  RETURN NEXT;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'referral_code_already_taken';
END;
$function$;

REVOKE ALL ON FUNCTION public.get_or_create_referral_invite_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_referral_invite_code(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.update_referral_invite_code(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_referral_invite_code(uuid, text) TO authenticated;
