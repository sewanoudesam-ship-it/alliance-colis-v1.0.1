-- Alliance Colis — Lot R0 parrainage financier.
-- Fondation additive uniquement : aucun crédit wallet, aucune campagne activée,
-- aucun paiement FeexPay et aucun backfill financier.

CREATE TABLE IF NOT EXISTS public.referral_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closed')),
  bonus_rate numeric(5,2) NOT NULL DEFAULT 2.00 CHECK (bonus_rate = 2.00),
  max_direct_referrals integer NOT NULL DEFAULT 5 CHECK (max_direct_referrals = 5),
  starts_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (closes_at IS NULL OR starts_at IS NULL OR closes_at >= starts_at)
);

CREATE TABLE IF NOT EXISTS public.referral_relationships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.referral_campaigns(id) ON DELETE RESTRICT,
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  referred_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (campaign_id, referred_user_id),
  CHECK (referrer_id <> referred_user_id),
  CHECK ((status = 'active' AND revoked_at IS NULL) OR (status = 'revoked' AND revoked_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS referral_relationships_referrer_idx
  ON public.referral_relationships(campaign_id, referrer_id, status);

CREATE TABLE IF NOT EXISTS public.referral_bonus_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.referral_campaigns(id) ON DELETE RESTRICT,
  relationship_id uuid NOT NULL REFERENCES public.referral_relationships(id) ON DELETE RESTRICT,
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  referred_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  source_commission_id uuid NOT NULL REFERENCES public.commissions(id) ON DELETE RESTRICT,
  source_commission_amount numeric(14,2) NOT NULL CHECK (source_commission_amount > 0),
  bonus_rate numeric(5,2) NOT NULL CHECK (bonus_rate = 2.00),
  bonus_amount numeric(14,2) NOT NULL CHECK (bonus_amount > 0),
  compensated_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (compensated_amount >= 0 AND compensated_amount <= bonus_amount),
  receivable_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (receivable_amount >= 0),
  status text NOT NULL DEFAULT 'calculated' CHECK (status IN ('calculated', 'payable', 'paid', 'partially_compensated', 'compensated', 'receivable_open', 'cancelled', 'closed')),
  source_cancelled_at timestamptz,
  source_cancel_reason text,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  payable_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_commission_id),
  CHECK (receivable_amount <= bonus_amount),
  CHECK (source_cancelled_at IS NULL OR source_cancel_reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS referral_bonus_ledger_referrer_status_idx
  ON public.referral_bonus_ledger(referrer_id, status, created_at);
CREATE INDEX IF NOT EXISTS referral_bonus_ledger_campaign_idx
  ON public.referral_bonus_ledger(campaign_id, created_at);

CREATE TABLE IF NOT EXISTS public.referral_bonus_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bonus_id uuid NOT NULL REFERENCES public.referral_bonus_ledger(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('bonus_calculated', 'bonus_payable', 'bonus_paid', 'source_cancelled', 'bonus_compensated', 'receivable_created', 'receivable_recovered', 'manual_adjustment')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reference_type text,
  reference_id uuid,
  reason text,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS referral_bonus_events_bonus_created_idx
  ON public.referral_bonus_events(bonus_id, created_at);

CREATE TABLE IF NOT EXISTS public.referral_receivables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bonus_id uuid NOT NULL UNIQUE REFERENCES public.referral_bonus_ledger(id) ON DELETE RESTRICT,
  referrer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  recovered_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (recovered_amount >= 0 AND recovered_amount <= amount),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partially_recovered', 'recovered', 'waived')),
  due_at timestamptz,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_anomalies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid REFERENCES public.referral_campaigns(id) ON DELETE RESTRICT,
  bonus_id uuid REFERENCES public.referral_bonus_ledger(id) ON DELETE RESTRICT,
  anomaly_type text NOT NULL CHECK (anomaly_type IN ('ambiguous_relationship', 'campaign_closed', 'source_not_acquired', 'duplicate_source', 'invalid_amount', 'manual_review')),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'resolved', 'rejected')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS referral_anomalies_queue_idx
  ON public.referral_anomalies(status, severity, created_at);

ALTER TABLE public.referral_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_bonus_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_bonus_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_receivables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_anomalies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS referral_campaigns_authenticated_read ON public.referral_campaigns;
DROP POLICY IF EXISTS referral_relationships_owner_read ON public.referral_relationships;
DROP POLICY IF EXISTS referral_bonus_owner_read ON public.referral_bonus_ledger;
DROP POLICY IF EXISTS referral_bonus_events_owner_read ON public.referral_bonus_events;
DROP POLICY IF EXISTS referral_receivables_owner_read ON public.referral_receivables;
DROP POLICY IF EXISTS referral_anomalies_admin_read ON public.referral_anomalies;

CREATE POLICY referral_campaigns_authenticated_read
  ON public.referral_campaigns FOR SELECT TO authenticated
  USING (status = 'active' OR public.is_admin_user());
CREATE POLICY referral_relationships_owner_read
  ON public.referral_relationships FOR SELECT TO authenticated
  USING (referrer_id = auth.uid() OR referred_user_id = auth.uid() OR public.is_admin_user());
CREATE POLICY referral_bonus_owner_read
  ON public.referral_bonus_ledger FOR SELECT TO authenticated
  USING (referrer_id = auth.uid() OR public.is_admin_user());
CREATE POLICY referral_bonus_events_owner_read
  ON public.referral_bonus_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.referral_bonus_ledger b WHERE b.id = bonus_id AND (b.referrer_id = auth.uid() OR public.is_admin_user())));
CREATE POLICY referral_receivables_owner_read
  ON public.referral_receivables FOR SELECT TO authenticated
  USING (referrer_id = auth.uid() OR public.is_admin_user());
CREATE POLICY referral_anomalies_admin_read
  ON public.referral_anomalies FOR SELECT TO authenticated
  USING (public.is_admin_user());

REVOKE ALL ON public.referral_campaigns, public.referral_relationships, public.referral_bonus_ledger, public.referral_bonus_events, public.referral_receivables, public.referral_anomalies FROM anon;
GRANT SELECT ON public.referral_campaigns, public.referral_relationships, public.referral_bonus_ledger, public.referral_bonus_events, public.referral_receivables, public.referral_anomalies TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.referral_campaigns, public.referral_relationships, public.referral_bonus_ledger, public.referral_bonus_events, public.referral_receivables, public.referral_anomalies FROM authenticated;

CREATE OR REPLACE FUNCTION public.register_referral_relationship(p_campaign_id uuid, p_referred_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_campaign public.referral_campaigns%rowtype;
  v_id uuid;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF auth.uid() = p_referred_user_id THEN RAISE EXCEPTION 'self_referral_not_allowed'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND OR v_campaign.status <> 'active' OR (v_campaign.starts_at IS NOT NULL AND now() < v_campaign.starts_at) OR (v_campaign.closes_at IS NOT NULL AND now() >= v_campaign.closes_at) THEN
    RAISE EXCEPTION 'campaign_not_active';
  END IF;
  SELECT count(*) INTO v_count FROM public.referral_relationships WHERE campaign_id = p_campaign_id AND referrer_id = auth.uid() AND status = 'active';
  IF v_count >= v_campaign.max_direct_referrals THEN RAISE EXCEPTION 'direct_referral_limit_reached'; END IF;
  INSERT INTO public.referral_relationships(campaign_id, referrer_id, referred_user_id)
  VALUES (p_campaign_id, auth.uid(), p_referred_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'referred_user_already_attached_to_campaign';
END;
$$;

CREATE OR REPLACE FUNCTION public.record_referral_acquired_commission(p_commission_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_commission public.commissions%rowtype;
  v_campaign_id uuid;
  v_relationship public.referral_relationships%rowtype;
  v_bonus_id uuid;
  v_match_count integer;
  v_bonus numeric(14,2);
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  SELECT * INTO v_commission FROM public.commissions WHERE id = p_commission_id FOR SHARE;
  IF NOT FOUND OR v_commission.commission_amount <= 0 THEN RAISE EXCEPTION 'commission_source_invalid'; END IF;
  IF EXISTS (SELECT 1 FROM public.referral_bonus_ledger WHERE source_commission_id = p_commission_id) THEN
    SELECT id INTO v_bonus_id FROM public.referral_bonus_ledger WHERE source_commission_id = p_commission_id;
    RETURN v_bonus_id;
  END IF;
  SELECT count(*) INTO v_match_count
  FROM public.referral_relationships r
  JOIN public.orders o ON o.customer_id = r.referred_user_id AND o.id = v_commission.order_id
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  WHERE r.status = 'active' AND c.status = 'active';
  IF v_match_count <> 1 THEN
    INSERT INTO public.referral_anomalies(anomaly_type, severity, details)
    VALUES (CASE WHEN v_match_count = 0 THEN 'source_not_acquired' ELSE 'ambiguous_relationship' END, CASE WHEN v_match_count = 0 THEN 'low' ELSE 'high' END, jsonb_build_object('commission_id', p_commission_id, 'match_count', v_match_count));
    RETURN NULL;
  END IF;
  SELECT r.* INTO v_relationship
  FROM public.referral_relationships r
  JOIN public.orders o ON o.customer_id = r.referred_user_id AND o.id = v_commission.order_id
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  WHERE r.status = 'active' AND c.status = 'active'
  LIMIT 1;
  SELECT id INTO v_campaign_id FROM public.referral_campaigns WHERE id = v_relationship.campaign_id;
  v_bonus := round(v_commission.commission_amount * 0.02, 2);
  IF v_bonus <= 0 THEN
    INSERT INTO public.referral_anomalies(campaign_id, anomaly_type, severity, details)
    VALUES (v_campaign_id, 'invalid_amount', 'medium', jsonb_build_object('commission_id', p_commission_id, 'commission_amount', v_commission.commission_amount));
    RETURN NULL;
  END IF;
  INSERT INTO public.referral_bonus_ledger(campaign_id, relationship_id, referrer_id, referred_user_id, source_commission_id, source_commission_amount, bonus_rate, bonus_amount)
  VALUES (v_campaign_id, v_relationship.id, v_relationship.referrer_id, v_relationship.referred_user_id, p_commission_id, v_commission.commission_amount, 2.00, v_bonus)
  RETURNING id INTO v_bonus_id;
  INSERT INTO public.referral_bonus_events(bonus_id, event_type, amount, reference_type, reference_id, reason)
  VALUES (v_bonus_id, 'bonus_calculated', v_bonus, 'commission', p_commission_id, 'Bonus de parrainage calculé à l’acquisition de la commission source.');
  RETURN v_bonus_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.close_referral_campaign(p_campaign_id uuid, p_reason text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.is_admin_user() AND coalesce(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'admin_or_service_role_required'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'closure_reason_required'; END IF;
  UPDATE public.referral_campaigns SET status = 'closed', closes_at = coalesce(closes_at, now()), updated_at = now() WHERE id = p_campaign_id AND status <> 'closed';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.register_referral_relationship(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_referral_acquired_commission(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_referral_campaign(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_referral_relationship(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_referral_acquired_commission(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.close_referral_campaign(uuid, text) TO authenticated, service_role;
