-- Alliance Colis — Lot R1 Parrainage client/admin.
-- Active le parcours terrain sans crédit wallet automatique : le bonus est
-- calculé dans un ledger auditable, puis reste payable après validation.

CREATE TABLE IF NOT EXISTS public.referral_invite_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.referral_campaigns(id) ON DELETE RESTRICT,
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (campaign_id, referrer_id),
  CHECK ((status = 'active' AND revoked_at IS NULL) OR (status = 'revoked' AND revoked_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS referral_invite_codes_campaign_idx ON public.referral_invite_codes(campaign_id, status);
CREATE INDEX IF NOT EXISTS referral_invite_codes_referrer_idx ON public.referral_invite_codes(referrer_id, status);
ALTER TABLE public.referral_invite_codes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS referral_invite_codes_owner_read ON public.referral_invite_codes;
CREATE POLICY referral_invite_codes_owner_read ON public.referral_invite_codes FOR SELECT TO authenticated
  USING (referrer_id = auth.uid() OR public.is_admin_user());
REVOKE ALL ON public.referral_invite_codes FROM anon;
GRANT SELECT ON public.referral_invite_codes TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.referral_invite_codes FROM authenticated;

CREATE OR REPLACE FUNCTION public.get_or_create_referral_invite_code(p_campaign_id uuid)
RETURNS TABLE(campaign_id uuid, code text, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_campaign public.referral_campaigns%rowtype;
  v_code text;
  v_existing public.referral_invite_codes%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = p_campaign_id FOR SHARE;
  IF NOT FOUND OR v_campaign.status <> 'active' OR (v_campaign.starts_at IS NOT NULL AND now() < v_campaign.starts_at) OR (v_campaign.closes_at IS NOT NULL AND now() >= v_campaign.closes_at) THEN
    RAISE EXCEPTION 'campaign_not_active';
  END IF;
  SELECT * INTO v_existing FROM public.referral_invite_codes WHERE referral_invite_codes.campaign_id = p_campaign_id AND referrer_id = auth.uid() AND status = 'active';
  IF FOUND THEN RETURN QUERY SELECT v_existing.campaign_id, v_existing.code, v_existing.status; RETURN; END IF;
  v_code := 'AC-' || upper(substr(md5(auth.uid()::text || ':' || p_campaign_id::text), 1, 10));
  INSERT INTO public.referral_invite_codes(campaign_id, referrer_id, code)
  VALUES (p_campaign_id, auth.uid(), v_code)
  ON CONFLICT (campaign_id, referrer_id) DO UPDATE SET status = 'active', revoked_at = NULL
  RETURNING referral_invite_codes.campaign_id, referral_invite_codes.code, referral_invite_codes.status
  INTO campaign_id, code, status;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_referral_by_code(p_code text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_invite public.referral_invite_codes%rowtype;
  v_campaign public.referral_campaigns%rowtype;
  v_count integer;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v_invite FROM public.referral_invite_codes WHERE code = upper(trim(coalesce(p_code, ''))) AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'referral_code_invalid'; END IF;
  IF v_invite.referrer_id = auth.uid() THEN RAISE EXCEPTION 'self_referral_not_allowed'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = v_invite.campaign_id FOR UPDATE;
  IF NOT FOUND OR v_campaign.status <> 'active' OR (v_campaign.starts_at IS NOT NULL AND now() < v_campaign.starts_at) OR (v_campaign.closes_at IS NOT NULL AND now() >= v_campaign.closes_at) THEN RAISE EXCEPTION 'campaign_not_active'; END IF;
  IF EXISTS (SELECT 1 FROM public.referral_relationships WHERE campaign_id = v_campaign.id AND referred_user_id = auth.uid() AND status = 'active') THEN RAISE EXCEPTION 'referred_user_already_attached_to_campaign'; END IF;
  SELECT count(*) INTO v_count FROM public.referral_relationships WHERE campaign_id = v_campaign.id AND referrer_id = v_invite.referrer_id AND status = 'active';
  IF v_count >= v_campaign.max_direct_referrals THEN RAISE EXCEPTION 'direct_referral_limit_reached'; END IF;
  INSERT INTO public.referral_relationships(campaign_id, referrer_id, referred_user_id)
  VALUES (v_campaign.id, v_invite.referrer_id, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'referred_user_already_attached_to_campaign';
END;
$$;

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
  IF p_status NOT IN ('draft','active','closed') THEN RAISE EXCEPTION 'campaign_status_invalid'; END IF;
  IF p_closes_at IS NOT NULL AND p_starts_at IS NOT NULL AND p_closes_at < p_starts_at THEN RAISE EXCEPTION 'campaign_dates_invalid'; END IF;
  IF p_campaign_id IS NULL THEN
    INSERT INTO public.referral_campaigns(code, name, status, starts_at, closes_at)
    VALUES (upper(trim(p_code)), trim(p_name), p_status, p_starts_at, p_closes_at)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.referral_campaigns SET code = upper(trim(p_code)), name = trim(p_name), status = p_status, starts_at = p_starts_at, closes_at = p_closes_at, updated_at = now()
    WHERE id = p_campaign_id RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'campaign_not_found'; END IF;
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_referral_overview()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN jsonb_build_object(
    'campaigns', (SELECT count(*) FROM public.referral_campaigns),
    'active_campaigns', (SELECT count(*) FROM public.referral_campaigns WHERE status = 'active'),
    'relationships', (SELECT count(*) FROM public.referral_relationships),
    'active_relationships', (SELECT count(*) FROM public.referral_relationships WHERE status = 'active'),
    'calculated_bonus', (SELECT coalesce(round(sum(bonus_amount),2),0) FROM public.referral_bonus_ledger WHERE status <> 'cancelled'),
    'payable_bonus', (SELECT coalesce(round(sum(bonus_amount - compensated_amount),2),0) FROM public.referral_bonus_ledger WHERE status IN ('payable','receivable_open','partially_compensated')),
    'open_anomalies', (SELECT count(*) FROM public.referral_anomalies WHERE status IN ('open','under_review')),
    'open_receivables', (SELECT coalesce(round(sum(amount - recovered_amount),2),0) FROM public.referral_receivables WHERE status IN ('open','partially_recovered'))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public._record_referral_acquired_commission(p_commission_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_commission public.commissions%rowtype;
  v_relationship public.referral_relationships%rowtype;
  v_bonus_id uuid;
  v_match_count integer;
  v_bonus numeric(14,2);
BEGIN
  SELECT * INTO v_commission FROM public.commissions WHERE id = p_commission_id FOR SHARE;
  IF NOT FOUND OR v_commission.commission_amount <= 0 THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.referral_bonus_ledger WHERE source_commission_id = p_commission_id) THEN
    SELECT id INTO v_bonus_id FROM public.referral_bonus_ledger WHERE source_commission_id = p_commission_id;
    RETURN v_bonus_id;
  END IF;
  SELECT count(*) INTO v_match_count
  FROM public.referral_relationships r
  JOIN public.orders o ON o.customer_id = r.referred_user_id AND o.id = v_commission.order_id
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  WHERE r.status = 'active' AND c.status = 'active';
  IF v_match_count = 0 THEN RETURN NULL; END IF;
  IF v_match_count <> 1 THEN
    INSERT INTO public.referral_anomalies(anomaly_type, severity, details)
    VALUES ('ambiguous_relationship', 'high', jsonb_build_object('commission_id', p_commission_id, 'match_count', v_match_count));
    RETURN NULL;
  END IF;
  SELECT r.* INTO v_relationship
  FROM public.referral_relationships r
  JOIN public.orders o ON o.customer_id = r.referred_user_id AND o.id = v_commission.order_id
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  WHERE r.status = 'active' AND c.status = 'active' LIMIT 1;
  v_bonus := round(v_commission.commission_amount * 0.02, 2);
  IF v_bonus <= 0 THEN RETURN NULL; END IF;
  INSERT INTO public.referral_bonus_ledger(campaign_id, relationship_id, referrer_id, referred_user_id, source_commission_id, source_commission_amount, bonus_rate, bonus_amount)
  VALUES (v_relationship.campaign_id, v_relationship.id, v_relationship.referrer_id, v_relationship.referred_user_id, p_commission_id, v_commission.commission_amount, 2.00, v_bonus)
  RETURNING id INTO v_bonus_id;
  INSERT INTO public.referral_bonus_events(bonus_id, event_type, amount, reference_type, reference_id, reason)
  VALUES (v_bonus_id, 'bonus_calculated', v_bonus, 'commission', p_commission_id, 'Bonus de parrainage calculé à l’acquisition de la commission source.');
  RETURN v_bonus_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_referral_acquired_commission(p_commission_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  RETURN public._record_referral_acquired_commission(p_commission_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_referral_commission_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM public._record_referral_acquired_commission(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS referral_commission_insert ON public.commissions;
CREATE TRIGGER referral_commission_insert AFTER INSERT ON public.commissions FOR EACH ROW EXECUTE FUNCTION public.handle_referral_commission_insert();

REVOKE ALL ON FUNCTION public._record_referral_acquired_commission(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.handle_referral_commission_insert() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_or_create_referral_invite_code(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.register_referral_by_code(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_upsert_referral_campaign(uuid,text,text,text,timestamptz,timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_referral_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_referral_invite_code(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_referral_by_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_upsert_referral_campaign(uuid,text,text,text,timestamptz,timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_referral_overview() TO authenticated;

INSERT INTO public.referral_campaigns(code, name, status, bonus_rate, max_direct_referrals, starts_at)
VALUES ('ALLIANCE-TERRAIN-2026', 'Campagne terrain Alliance Colis', 'active', 2.00, 5, now())
ON CONFLICT (code) DO UPDATE SET status = 'active', starts_at = COALESCE(public.referral_campaigns.starts_at, now()), updated_at = now();
