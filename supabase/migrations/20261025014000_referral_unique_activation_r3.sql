-- Alliance Colis — Lot R3 : une campagne ouverte unique et activation différée.

CREATE UNIQUE INDEX IF NOT EXISTS referral_single_open_campaign_idx
  ON public.referral_campaigns ((true))
  WHERE status IN ('draft', 'active');

CREATE OR REPLACE FUNCTION public.admin_upsert_referral_campaign(
  p_campaign_id uuid,
  p_code text,
  p_name text,
  p_status text,
  p_starts_at timestamptz,
  p_closes_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF length(trim(coalesce(p_code, ''))) < 4 THEN RAISE EXCEPTION 'campaign_code_required'; END IF;
  IF length(trim(coalesce(p_name, ''))) < 3 THEN RAISE EXCEPTION 'campaign_name_required'; END IF;
  IF p_status NOT IN ('draft', 'closed') THEN RAISE EXCEPTION 'campaign_creation_must_start_as_draft'; END IF;
  IF p_starts_at IS NULL THEN RAISE EXCEPTION 'campaign_start_required'; END IF;
  IF p_closes_at IS NOT NULL AND p_closes_at <= p_starts_at THEN RAISE EXCEPTION 'campaign_dates_invalid'; END IF;

  IF p_campaign_id IS NULL THEN
    INSERT INTO public.referral_campaigns(code, name, status, starts_at, closes_at)
    VALUES (upper(trim(p_code)), trim(p_name), 'draft', p_starts_at, p_closes_at)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.referral_campaigns
    SET code = upper(trim(p_code)), name = trim(p_name), status = p_status,
        starts_at = p_starts_at, closes_at = p_closes_at, updated_at = now()
    WHERE id = p_campaign_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'campaign_not_found'; END IF;
  END IF;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'only_one_open_referral_campaign_allowed';
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_activate_referral_campaign(p_campaign_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_campaign public.referral_campaigns%rowtype; v_id uuid;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'campaign_not_found'; END IF;
  IF v_campaign.status <> 'draft' THEN RAISE EXCEPTION 'campaign_not_draft'; END IF;
  IF v_campaign.starts_at IS NULL OR v_campaign.starts_at <= now() THEN RAISE EXCEPTION 'campaign_start_time_passed'; END IF;
  IF v_campaign.closes_at IS NOT NULL AND v_campaign.closes_at <= v_campaign.starts_at THEN RAISE EXCEPTION 'campaign_dates_invalid'; END IF;
  UPDATE public.referral_campaigns SET status = 'active', updated_at = now() WHERE id = p_campaign_id RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'only_one_open_referral_campaign_allowed';
END;
$$;

REVOKE ALL ON FUNCTION public.admin_upsert_referral_campaign(uuid,text,text,text,timestamptz,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_referral_campaign(uuid,text,text,text,timestamptz,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_activate_referral_campaign(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activate_referral_campaign(uuid) TO authenticated;
