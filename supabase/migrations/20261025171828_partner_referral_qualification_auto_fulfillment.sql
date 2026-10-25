-- Alliance Colis — correction partenaire actif + fulfillment automatique
-- Additif : aucune donnée existante n'est supprimée et aucun bonus historique n'est recalculé.

BEGIN;

-- Un compte client peut recevoir/enregistrer un code, mais ne peut jamais
-- participer, générer un code personnel ou recevoir les notifications partenaires.
CREATE OR REPLACE FUNCTION public.is_referral_program_participant()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active IS TRUE
      AND (
        'seller'::public.user_role = ANY(p.roles)
        OR 'courier'::public.user_role = ANY(p.roles)
      )
  );
$$;

-- Le ledger accepte désormais une source de revenu vendeur ou coursier.
ALTER TABLE public.referral_bonus_ledger
  ALTER COLUMN source_commission_id DROP NOT NULL;

ALTER TABLE public.referral_bonus_ledger
  ADD COLUMN IF NOT EXISTS source_earning_type text,
  ADD COLUMN IF NOT EXISTS source_earning_id uuid;

UPDATE public.referral_bonus_ledger
SET source_earning_type = 'seller_commission',
    source_earning_id = source_commission_id
WHERE source_earning_type IS NULL;

ALTER TABLE public.referral_bonus_ledger
  ALTER COLUMN source_earning_type SET DEFAULT 'seller_commission';

ALTER TABLE public.referral_bonus_ledger
  ADD CONSTRAINT referral_bonus_ledger_source_earning_check
  CHECK (
    (source_earning_type = 'seller_commission' AND source_commission_id IS NOT NULL AND source_earning_id = source_commission_id)
    OR (source_earning_type = 'courier_payout' AND source_commission_id IS NULL AND source_earning_id IS NOT NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS referral_bonus_ledger_source_earning_uidx
  ON public.referral_bonus_ledger(source_earning_type, source_earning_id);

-- Le bonus vendeur est fondé sur la commission générée par le filleul vendeur,
-- pas sur une commande qu'il aurait passée comme simple client.
CREATE OR REPLACE FUNCTION public._record_referral_acquired_commission(p_commission_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_commission public.commissions%rowtype;
  v_relationship public.referral_relationships%rowtype;
  v_bonus_id uuid;
  v_match_count integer;
  v_bonus numeric(14,2);
  v_now timestamptz;
BEGIN
  SELECT * INTO v_commission
  FROM public.commissions
  WHERE id = p_commission_id
  FOR SHARE;
  IF NOT FOUND OR v_commission.commission_amount <= 0 OR v_commission.seller_id IS NULL THEN RETURN NULL; END IF;

  IF EXISTS (
    SELECT 1 FROM public.referral_bonus_ledger
    WHERE source_earning_type = 'seller_commission'
      AND source_earning_id = p_commission_id
  ) THEN
    SELECT id INTO v_bonus_id
    FROM public.referral_bonus_ledger
    WHERE source_earning_type = 'seller_commission'
      AND source_earning_id = p_commission_id;
    RETURN v_bonus_id;
  END IF;

  v_now := clock_timestamp();
  SELECT count(*) INTO v_match_count
  FROM public.referral_relationships r
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  JOIN public.profiles p ON p.id = r.referred_user_id
  WHERE r.referred_user_id = v_commission.seller_id
    AND r.status = 'active'
    AND p.is_active IS TRUE
    AND 'seller'::public.user_role = ANY(p.roles)
    AND c.status = 'active'
    AND c.starts_at IS NOT NULL AND c.starts_at <= v_now
    AND c.closes_at IS NOT NULL AND c.closes_at > v_now;

  IF v_match_count = 0 THEN RETURN NULL; END IF;
  IF v_match_count <> 1 THEN
    INSERT INTO public.referral_anomalies(anomaly_type, severity, details)
    VALUES ('ambiguous_relationship', 'high', jsonb_build_object('commission_id', p_commission_id, 'match_count', v_match_count));
    RETURN NULL;
  END IF;

  SELECT r.* INTO v_relationship
  FROM public.referral_relationships r
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  JOIN public.profiles p ON p.id = r.referred_user_id
  WHERE r.referred_user_id = v_commission.seller_id
    AND r.status = 'active'
    AND p.is_active IS TRUE
    AND 'seller'::public.user_role = ANY(p.roles)
    AND c.status = 'active'
    AND c.starts_at IS NOT NULL AND c.starts_at <= v_now
    AND c.closes_at IS NOT NULL AND c.closes_at > v_now
  LIMIT 1;

  v_bonus := round(v_commission.commission_amount * 0.02, 2);
  IF v_bonus <= 0 THEN RETURN NULL; END IF;

  INSERT INTO public.referral_bonus_ledger(
    campaign_id, relationship_id, referrer_id, referred_user_id,
    source_commission_id, source_earning_type, source_earning_id,
    source_commission_amount, bonus_rate, bonus_amount
  )
  VALUES (
    v_relationship.campaign_id, v_relationship.id, v_relationship.referrer_id, v_relationship.referred_user_id,
    p_commission_id, 'seller_commission', p_commission_id,
    v_commission.commission_amount, 2.00, v_bonus
  )
  RETURNING id INTO v_bonus_id;

  INSERT INTO public.referral_bonus_events(bonus_id, event_type, amount, reference_type, reference_id, reason)
  VALUES (v_bonus_id, 'bonus_calculated', v_bonus, 'seller_commission', p_commission_id,
          'Bonus calculé après commission acquise par le filleul vendeur actif.');
  RETURN v_bonus_id;
END;
$$;

-- Le revenu coursier est matérialisé par un scheduled_wallet_payout de type courier.
CREATE OR REPLACE FUNCTION public._record_referral_acquired_courier_payout(p_payout_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payout public.scheduled_wallet_payouts%rowtype;
  v_courier_id uuid;
  v_relationship public.referral_relationships%rowtype;
  v_bonus_id uuid;
  v_match_count integer;
  v_bonus numeric(14,2);
  v_now timestamptz;
BEGIN
  SELECT swp.* INTO v_payout
  FROM public.scheduled_wallet_payouts swp
  JOIN public.wallets w ON w.id = swp.wallet_id
  WHERE swp.id = p_payout_id AND swp.payout_type = 'courier'
  FOR SHARE;
  IF NOT FOUND OR v_payout.amount <= 0 OR v_payout.status IN ('failed', 'cancelled') THEN RETURN NULL; END IF;
  SELECT w.user_id INTO v_courier_id
  FROM public.wallets w
  WHERE w.id = v_payout.wallet_id;
  IF v_courier_id IS NULL THEN RETURN NULL; END IF;

  IF EXISTS (
    SELECT 1 FROM public.referral_bonus_ledger
    WHERE source_earning_type = 'courier_payout' AND source_earning_id = p_payout_id
  ) THEN
    SELECT id INTO v_bonus_id FROM public.referral_bonus_ledger
    WHERE source_earning_type = 'courier_payout' AND source_earning_id = p_payout_id;
    RETURN v_bonus_id;
  END IF;

  v_now := clock_timestamp();
  SELECT count(*) INTO v_match_count
  FROM public.referral_relationships r
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  JOIN public.profiles p ON p.id = r.referred_user_id
  WHERE r.referred_user_id = v_courier_id
    AND r.status = 'active'
    AND p.is_active IS TRUE
    AND 'courier'::public.user_role = ANY(p.roles)
    AND c.status = 'active'
    AND c.starts_at IS NOT NULL AND c.starts_at <= v_now
    AND c.closes_at IS NOT NULL AND c.closes_at > v_now;
  IF v_match_count = 0 THEN RETURN NULL; END IF;
  IF v_match_count <> 1 THEN
    INSERT INTO public.referral_anomalies(anomaly_type, severity, details)
    VALUES ('ambiguous_relationship', 'high', jsonb_build_object('payout_id', p_payout_id, 'match_count', v_match_count));
    RETURN NULL;
  END IF;

  SELECT r.* INTO v_relationship
  FROM public.referral_relationships r
  JOIN public.referral_campaigns c ON c.id = r.campaign_id
  JOIN public.profiles p ON p.id = r.referred_user_id
  WHERE r.referred_user_id = v_courier_id
    AND r.status = 'active'
    AND p.is_active IS TRUE
    AND 'courier'::public.user_role = ANY(p.roles)
    AND c.status = 'active'
    AND c.starts_at IS NOT NULL AND c.starts_at <= v_now
    AND c.closes_at IS NOT NULL AND c.closes_at > v_now
  LIMIT 1;

  v_bonus := round(v_payout.amount * 0.02, 2);
  IF v_bonus <= 0 THEN RETURN NULL; END IF;

  INSERT INTO public.referral_bonus_ledger(
    campaign_id, relationship_id, referrer_id, referred_user_id,
    source_commission_id, source_earning_type, source_earning_id,
    source_commission_amount, bonus_rate, bonus_amount
  )
  VALUES (
    v_relationship.campaign_id, v_relationship.id, v_relationship.referrer_id, v_relationship.referred_user_id,
    NULL, 'courier_payout', p_payout_id,
    v_payout.amount, 2.00, v_bonus
  )
  RETURNING id INTO v_bonus_id;

  INSERT INTO public.referral_bonus_events(bonus_id, event_type, amount, reference_type, reference_id, reason)
  VALUES (v_bonus_id, 'bonus_calculated', v_bonus, 'courier_payout', p_payout_id,
          'Bonus calculé après règlement coursier acquis par le filleul coursier actif.');
  RETURN v_bonus_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_referral_courier_payout_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public._record_referral_acquired_courier_payout(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS referral_courier_payout_insert ON public.scheduled_wallet_payouts;
CREATE TRIGGER referral_courier_payout_insert
AFTER INSERT ON public.scheduled_wallet_payouts
FOR EACH ROW EXECUTE FUNCTION public.handle_referral_courier_payout_insert();

REVOKE ALL ON FUNCTION public._record_referral_acquired_courier_payout(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.handle_referral_courier_payout_insert() FROM PUBLIC, anon, authenticated, service_role;

-- Le regroupement et la création de livraison repartent automatiquement dès que
-- la dernière préparation boutique passe à ready. La fonction webhook reste
-- protégée par le secret Vault déjà utilisé en production.
DROP TRIGGER IF EXISTS automatic_order_fulfillment_shop_preparation_ready ON public.shop_preparations;
CREATE TRIGGER automatic_order_fulfillment_shop_preparation_ready
AFTER UPDATE ON public.shop_preparations
FOR EACH ROW EXECUTE FUNCTION public.trigger_automatic_order_fulfillment();

COMMIT;
