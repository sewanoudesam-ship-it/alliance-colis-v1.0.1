-- Alliance Colis — referral codes must be case-insensitive.
-- Display casing remains personalized; lookup accepts the uppercase form emitted by the PWA.

CREATE OR REPLACE FUNCTION public.attach_referral_signup_code(p_referred_user_id uuid, p_code text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_invite public.referral_invite_codes%rowtype;
  v_campaign public.referral_campaigns%rowtype;
  v_referred_profile public.profiles%rowtype;
  v_referrer_profile public.profiles%rowtype;
  v_count integer;
  v_id uuid;
  v_now timestamptz;
BEGIN
  IF p_referred_user_id IS NULL OR nullif(trim(coalesce(p_code, '')), '') IS NULL THEN RETURN NULL; END IF;
  v_now := clock_timestamp();
  SELECT ric.* INTO v_invite
  FROM public.referral_invite_codes AS ric
  WHERE upper(ric.code) = upper(trim(p_code))
    AND ric.status = 'active'
  FOR SHARE;
  IF NOT FOUND OR v_invite.referrer_id = p_referred_user_id THEN RETURN NULL; END IF;
  SELECT rc.* INTO v_campaign FROM public.referral_campaigns AS rc WHERE rc.id = v_invite.campaign_id FOR UPDATE;
  IF NOT FOUND OR v_campaign.status <> 'active' OR v_campaign.starts_at IS NULL OR v_campaign.starts_at > v_now OR v_campaign.closes_at IS NULL OR v_campaign.closes_at <= v_now THEN RETURN NULL; END IF;
  SELECT * INTO v_referred_profile FROM public.profiles AS p WHERE p.id = p_referred_user_id;
  SELECT * INTO v_referrer_profile FROM public.profiles AS p WHERE p.id = v_invite.referrer_id;
  IF NOT ('customer'::public.user_role = ANY(v_referred_profile.roles)) THEN RETURN NULL; END IF;
  IF v_referrer_profile.id IS NULL OR NOT ('customer'::public.user_role = ANY(v_referrer_profile.roles)) THEN RETURN NULL; END IF;
  SELECT rr.id INTO v_id FROM public.referral_relationships AS rr WHERE rr.campaign_id = v_campaign.id AND rr.referred_user_id = p_referred_user_id AND rr.status = 'active' LIMIT 1;
  IF FOUND THEN RETURN v_id; END IF;
  SELECT count(*) INTO v_count FROM public.referral_relationships AS rr WHERE rr.campaign_id = v_campaign.id AND rr.referrer_id = v_invite.referrer_id AND rr.status = 'active';
  IF v_count >= v_campaign.max_direct_referrals THEN RETURN NULL; END IF;
  INSERT INTO public.referral_relationships(campaign_id, referrer_id, referred_user_id) VALUES (v_campaign.id, v_invite.referrer_id, p_referred_user_id) RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  SELECT rr.id INTO v_id FROM public.referral_relationships AS rr WHERE rr.campaign_id = v_campaign.id AND rr.referred_user_id = p_referred_user_id AND rr.status = 'active' LIMIT 1;
  RETURN v_id;
WHEN OTHERS THEN RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.register_referral_by_code(p_code text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_invite public.referral_invite_codes%rowtype;
  v_campaign public.referral_campaigns%rowtype;
  v_count integer;
  v_id uuid;
  v_now timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'referral_customer_only'; END IF;
  SELECT ric.* INTO v_invite FROM public.referral_invite_codes AS ric WHERE upper(ric.code) = upper(trim(coalesce(p_code, ''))) AND ric.status = 'active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'referral_code_invalid'; END IF;
  IF v_invite.referrer_id = auth.uid() THEN RAISE EXCEPTION 'self_referral_not_allowed'; END IF;
  SELECT rc.* INTO v_campaign FROM public.referral_campaigns AS rc WHERE rc.id = v_invite.campaign_id FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR v_campaign.status <> 'active' OR v_campaign.starts_at IS NULL OR v_campaign.starts_at > v_now OR v_campaign.closes_at IS NULL OR v_campaign.closes_at <= v_now THEN RAISE EXCEPTION 'campaign_not_active'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_invite.referrer_id AND 'customer'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'referrer_customer_only'; END IF;
  IF EXISTS (SELECT 1 FROM public.referral_relationships WHERE campaign_id = v_campaign.id AND referred_user_id = auth.uid() AND status = 'active') THEN RAISE EXCEPTION 'referred_user_already_attached_to_campaign'; END IF;
  SELECT count(*) INTO v_count FROM public.referral_relationships WHERE campaign_id = v_campaign.id AND referrer_id = v_invite.referrer_id AND status = 'active';
  IF v_count >= v_campaign.max_direct_referrals THEN RAISE EXCEPTION 'direct_referral_limit_reached'; END IF;
  INSERT INTO public.referral_relationships(campaign_id, referrer_id, referred_user_id) VALUES (v_campaign.id, v_invite.referrer_id, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'referred_user_already_attached_to_campaign';
END;
$function$;

-- Reconcile all pending signup metadata, including accounts created before this fix.
DO $backfill$
DECLARE v_user record;
BEGIN
  FOR v_user IN SELECT u.id, u.raw_user_meta_data->>'referral_code' AS referral_code FROM auth.users AS u WHERE nullif(trim(coalesce(u.raw_user_meta_data->>'referral_code', '')), '') IS NOT NULL LOOP
    PERFORM public.attach_referral_signup_code(v_user.id, v_user.referral_code);
  END LOOP;
END;
$backfill$;
