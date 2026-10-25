-- Alliance Colis — Lot R2 parrainage : visibilité serveur et programmation exacte.
-- Source de vérité temporelle : now() côté PostgreSQL. Les historiques ne sont jamais supprimés.

DROP POLICY IF EXISTS referral_campaigns_authenticated_read ON public.referral_campaigns;
CREATE POLICY referral_campaigns_authenticated_read
  ON public.referral_campaigns FOR SELECT TO authenticated
  USING (
    public.is_admin_user()
    OR (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles))
      AND status = 'active'
      AND (starts_at IS NULL OR starts_at <= now())
      AND (closes_at IS NULL OR closes_at > now())
    )
  );

DROP POLICY IF EXISTS referral_relationships_owner_read ON public.referral_relationships;
CREATE POLICY referral_relationships_owner_read
  ON public.referral_relationships FOR SELECT TO authenticated
  USING (
    public.is_admin_user()
    OR (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles))
      AND (referrer_id = auth.uid() OR referred_user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS referral_bonus_owner_read ON public.referral_bonus_ledger;
CREATE POLICY referral_bonus_owner_read
  ON public.referral_bonus_ledger FOR SELECT TO authenticated
  USING (
    public.is_admin_user()
    OR (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles))
      AND referrer_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS referral_bonus_events_owner_read ON public.referral_bonus_events;
CREATE POLICY referral_bonus_events_owner_read
  ON public.referral_bonus_events FOR SELECT TO authenticated
  USING (
    public.is_admin_user()
    OR EXISTS (
      SELECT 1 FROM public.referral_bonus_ledger b
      JOIN public.profiles p ON p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles)
      WHERE b.id = bonus_id AND b.referrer_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS referral_receivables_owner_read ON public.referral_receivables;
CREATE POLICY referral_receivables_owner_read
  ON public.referral_receivables FOR SELECT TO authenticated
  USING (
    public.is_admin_user()
    OR (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles))
      AND referrer_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.list_current_referral_campaigns()
RETURNS TABLE(
  id uuid, code text, name text, status text, bonus_rate numeric,
  max_direct_referrals integer, starts_at timestamptz, closes_at timestamptz,
  created_at timestamptz, updated_at timestamptz
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT c.id, c.code, c.name, c.status, c.bonus_rate, c.max_direct_referrals,
         c.starts_at, c.closes_at, c.created_at, c.updated_at
  FROM public.referral_campaigns c
  WHERE c.status = 'active'
    AND (c.starts_at IS NULL OR c.starts_at <= now())
    AND (c.closes_at IS NULL OR c.closes_at > now())
  ORDER BY c.starts_at DESC NULLS LAST, c.created_at DESC
  LIMIT 20;
$$;

CREATE OR REPLACE FUNCTION public.get_or_create_referral_invite_code(p_campaign_id uuid)
RETURNS TABLE(campaign_id uuid, code text, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_campaign public.referral_campaigns%rowtype; v_code text; v_existing public.referral_invite_codes%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'referral_customer_only'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = p_campaign_id FOR SHARE;
  IF NOT FOUND OR v_campaign.status <> 'active' OR (v_campaign.starts_at IS NOT NULL AND now() < v_campaign.starts_at) OR (v_campaign.closes_at IS NOT NULL AND now() >= v_campaign.closes_at) THEN RAISE EXCEPTION 'campaign_not_active'; END IF;
  SELECT * INTO v_existing FROM public.referral_invite_codes WHERE campaign_id = p_campaign_id AND referrer_id = auth.uid() AND status = 'active';
  IF FOUND THEN RETURN QUERY SELECT v_existing.campaign_id, v_existing.code, v_existing.status; RETURN; END IF;
  v_code := 'AC-' || upper(substr(md5(auth.uid()::text || ':' || p_campaign_id::text), 1, 10));
  INSERT INTO public.referral_invite_codes(campaign_id, referrer_id, code) VALUES (p_campaign_id, auth.uid(), v_code)
  ON CONFLICT (campaign_id, referrer_id) DO UPDATE SET status = 'active', revoked_at = NULL
  RETURNING referral_invite_codes.campaign_id, referral_invite_codes.code, referral_invite_codes.status INTO campaign_id, code, status;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_referral_by_code(p_code text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_invite public.referral_invite_codes%rowtype; v_campaign public.referral_campaigns%rowtype; v_count integer; v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'referral_customer_only'; END IF;
  SELECT * INTO v_invite FROM public.referral_invite_codes WHERE code = upper(trim(coalesce(p_code, ''))) AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'referral_code_invalid'; END IF;
  IF v_invite.referrer_id = auth.uid() THEN RAISE EXCEPTION 'self_referral_not_allowed'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = v_invite.campaign_id FOR UPDATE;
  IF NOT FOUND OR v_campaign.status <> 'active' OR (v_campaign.starts_at IS NOT NULL AND now() < v_campaign.starts_at) OR (v_campaign.closes_at IS NOT NULL AND now() >= v_campaign.closes_at) THEN RAISE EXCEPTION 'campaign_not_active'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_invite.referrer_id AND 'customer'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'referrer_customer_only'; END IF;
  IF EXISTS (SELECT 1 FROM public.referral_relationships WHERE campaign_id = v_campaign.id AND referred_user_id = auth.uid() AND status = 'active') THEN RAISE EXCEPTION 'referred_user_already_attached_to_campaign'; END IF;
  SELECT count(*) INTO v_count FROM public.referral_relationships WHERE campaign_id = v_campaign.id AND referrer_id = v_invite.referrer_id AND status = 'active';
  IF v_count >= v_campaign.max_direct_referrals THEN RAISE EXCEPTION 'direct_referral_limit_reached'; END IF;
  INSERT INTO public.referral_relationships(campaign_id, referrer_id, referred_user_id) VALUES (v_campaign.id, v_invite.referrer_id, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'referred_user_already_attached_to_campaign';
END;
$$;

CREATE OR REPLACE FUNCTION public.register_referral_relationship(p_campaign_id uuid, p_referred_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_campaign public.referral_campaigns%rowtype; v_id uuid; v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND 'customer'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'referral_customer_only'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_referred_user_id AND 'customer'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'referred_user_customer_only'; END IF;
  IF auth.uid() = p_referred_user_id THEN RAISE EXCEPTION 'self_referral_not_allowed'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND OR v_campaign.status <> 'active' OR (v_campaign.starts_at IS NOT NULL AND now() < v_campaign.starts_at) OR (v_campaign.closes_at IS NOT NULL AND now() >= v_campaign.closes_at) THEN RAISE EXCEPTION 'campaign_not_active'; END IF;
  SELECT count(*) INTO v_count FROM public.referral_relationships WHERE campaign_id = p_campaign_id AND referrer_id = auth.uid() AND status = 'active';
  IF v_count >= v_campaign.max_direct_referrals THEN RAISE EXCEPTION 'direct_referral_limit_reached'; END IF;
  INSERT INTO public.referral_relationships(campaign_id, referrer_id, referred_user_id) VALUES (p_campaign_id, auth.uid(), p_referred_user_id) RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'referred_user_already_attached_to_campaign';
END;
$$;

CREATE OR REPLACE FUNCTION public._record_referral_acquired_commission(p_commission_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_commission public.commissions%rowtype; v_relationship public.referral_relationships%rowtype; v_bonus_id uuid; v_match_count integer; v_bonus numeric(14,2);
BEGIN
  SELECT * INTO v_commission FROM public.commissions WHERE id = p_commission_id FOR SHARE;
  IF NOT FOUND OR v_commission.commission_amount <= 0 THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.referral_bonus_ledger WHERE source_commission_id = p_commission_id) THEN SELECT id INTO v_bonus_id FROM public.referral_bonus_ledger WHERE source_commission_id = p_commission_id; RETURN v_bonus_id; END IF;
  SELECT count(*) INTO v_match_count
  FROM public.referral_relationships r JOIN public.orders o ON o.customer_id = r.referred_user_id AND o.id = v_commission.order_id JOIN public.referral_campaigns c ON c.id = r.campaign_id
  WHERE r.status = 'active' AND c.status = 'active' AND (c.starts_at IS NULL OR c.starts_at <= now()) AND (c.closes_at IS NULL OR c.closes_at > now());
  IF v_match_count = 0 THEN RETURN NULL; END IF;
  IF v_match_count <> 1 THEN INSERT INTO public.referral_anomalies(anomaly_type, severity, details) VALUES ('ambiguous_relationship', 'high', jsonb_build_object('commission_id', p_commission_id, 'match_count', v_match_count)); RETURN NULL; END IF;
  SELECT r.* INTO v_relationship
  FROM public.referral_relationships r JOIN public.orders o ON o.customer_id = r.referred_user_id AND o.id = v_commission.order_id JOIN public.referral_campaigns c ON c.id = r.campaign_id
  WHERE r.status = 'active' AND c.status = 'active' AND (c.starts_at IS NULL OR c.starts_at <= now()) AND (c.closes_at IS NULL OR c.closes_at > now()) LIMIT 1;
  v_bonus := round(v_commission.commission_amount * 0.02, 2);
  IF v_bonus <= 0 THEN RETURN NULL; END IF;
  INSERT INTO public.referral_bonus_ledger(campaign_id, relationship_id, referrer_id, referred_user_id, source_commission_id, source_commission_amount, bonus_rate, bonus_amount)
  VALUES (v_relationship.campaign_id, v_relationship.id, v_relationship.referrer_id, v_relationship.referred_user_id, p_commission_id, v_commission.commission_amount, 2.00, v_bonus) RETURNING id INTO v_bonus_id;
  INSERT INTO public.referral_bonus_events(bonus_id, event_type, amount, reference_type, reference_id, reason)
  VALUES (v_bonus_id, 'bonus_calculated', v_bonus, 'commission', p_commission_id, 'Bonus calculé pendant une fenêtre de campagne active.');
  RETURN v_bonus_id;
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
    'active_campaigns', (SELECT count(*) FROM public.referral_campaigns WHERE status = 'active' AND (starts_at IS NULL OR starts_at <= now()) AND (closes_at IS NULL OR closes_at > now())),
    'relationships', (SELECT count(*) FROM public.referral_relationships),
    'active_relationships', (SELECT count(*) FROM public.referral_relationships WHERE status = 'active'),
    'calculated_bonus', (SELECT coalesce(round(sum(bonus_amount),2),0) FROM public.referral_bonus_ledger WHERE status <> 'cancelled'),
    'payable_bonus', (SELECT coalesce(round(sum(bonus_amount - compensated_amount),2),0) FROM public.referral_bonus_ledger WHERE status IN ('payable','receivable_open','partially_compensated')),
    'open_anomalies', (SELECT count(*) FROM public.referral_anomalies WHERE status IN ('open','under_review')),
    'open_receivables', (SELECT coalesce(round(sum(amount - recovered_amount),2),0) FROM public.referral_receivables WHERE status IN ('open','partially_recovered'))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.list_current_referral_campaigns() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_current_referral_campaigns() TO authenticated;
REVOKE ALL ON FUNCTION public.get_or_create_referral_invite_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_referral_invite_code(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.register_referral_by_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_referral_by_code(text) TO authenticated;
REVOKE ALL ON FUNCTION public.register_referral_relationship(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_referral_relationship(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_referral_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referral_overview() TO authenticated;
