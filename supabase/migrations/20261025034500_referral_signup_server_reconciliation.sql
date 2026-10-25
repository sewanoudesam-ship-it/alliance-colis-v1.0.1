-- Alliance Colis — server-side referral attachment at account creation.
-- This closes the cross-device/email-confirmation gap left by browser-only pending state.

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
  WHERE ric.code = upper(trim(p_code))
    AND ric.status = 'active'
  FOR SHARE;
  IF NOT FOUND OR v_invite.referrer_id = p_referred_user_id THEN RETURN NULL; END IF;

  SELECT rc.* INTO v_campaign
  FROM public.referral_campaigns AS rc
  WHERE rc.id = v_invite.campaign_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_campaign.status <> 'active'
     OR v_campaign.starts_at IS NULL
     OR v_campaign.starts_at > v_now
     OR v_campaign.closes_at IS NULL
     OR v_campaign.closes_at <= v_now THEN RETURN NULL;
  END IF;

  SELECT * INTO v_referred_profile FROM public.profiles AS p WHERE p.id = p_referred_user_id;
  SELECT * INTO v_referrer_profile FROM public.profiles AS p WHERE p.id = v_invite.referrer_id;
  IF NOT FOUND OR NOT ('customer'::public.user_role = ANY(v_referred_profile.roles)) THEN RETURN NULL; END IF;
  IF v_referrer_profile.id IS NULL OR NOT ('customer'::public.user_role = ANY(v_referrer_profile.roles)) THEN RETURN NULL; END IF;

  SELECT rr.id INTO v_id
  FROM public.referral_relationships AS rr
  WHERE rr.campaign_id = v_campaign.id
    AND rr.referred_user_id = p_referred_user_id
    AND rr.status = 'active'
  LIMIT 1;
  IF FOUND THEN RETURN v_id; END IF;

  SELECT count(*) INTO v_count
  FROM public.referral_relationships AS rr
  WHERE rr.campaign_id = v_campaign.id
    AND rr.referrer_id = v_invite.referrer_id
    AND rr.status = 'active';
  IF v_count >= v_campaign.max_direct_referrals THEN RETURN NULL; END IF;

  INSERT INTO public.referral_relationships(campaign_id, referrer_id, referred_user_id)
  VALUES (v_campaign.id, v_invite.referrer_id, p_referred_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN
    SELECT rr.id INTO v_id
    FROM public.referral_relationships AS rr
    WHERE rr.campaign_id = v_campaign.id
      AND rr.referred_user_id = p_referred_user_id
      AND rr.status = 'active'
    LIMIT 1;
    RETURN v_id;
  WHEN OTHERS THEN
    RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.attach_referral_signup_code(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, roles)
  VALUES (new.id, coalesce(new.raw_user_meta_data->>'full_name', 'Utilisateur'), new.email, array['customer']::public.user_role[]);

  BEGIN
    PERFORM public.attach_referral_signup_code(new.id, new.raw_user_meta_data->>'referral_code');
  EXCEPTION WHEN OTHERS THEN
    -- Referral reconciliation must never block account creation.
    NULL;
  END;
  RETURN new;
END;
$function$;

-- Reconcile accounts created before this server-side trigger was installed.
DO $backfill$
DECLARE
  v_user record;
BEGIN
  FOR v_user IN
    SELECT u.id, u.raw_user_meta_data->>'referral_code' AS referral_code
    FROM auth.users AS u
    WHERE nullif(trim(coalesce(u.raw_user_meta_data->>'referral_code', '')), '') IS NOT NULL
  LOOP
    PERFORM public.attach_referral_signup_code(v_user.id, v_user.referral_code);
  END LOOP;
END;
$backfill$;
