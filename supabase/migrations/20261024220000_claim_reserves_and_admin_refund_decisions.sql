-- Alliance Colis V1: réclamations financières et réserve des dus boutiques.
-- Additif: aucune commande, aucun paiement ni portefeuille historique n'est supprimé.
BEGIN;

ALTER TABLE public.scheduled_wallet_payouts
  DROP CONSTRAINT IF EXISTS scheduled_wallet_payouts_status_check;
ALTER TABLE public.scheduled_wallet_payouts
  ADD CONSTRAINT scheduled_wallet_payouts_status_check
  CHECK (status IN ('pending', 'processing', 'held', 'paid', 'failed', 'cancelled'));

CREATE TABLE IF NOT EXISTS public.claim_financial_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL UNIQUE REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.profiles(id),
  order_id uuid REFERENCES public.orders(id),
  delivery_id uuid REFERENCES public.deliveries(id),
  requested_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (requested_amount >= 0),
  approved_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (approved_amount >= 0),
  provider_fee_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (provider_fee_amount >= 0),
  alliance_refund_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (alliance_refund_amount >= 0),
  status text NOT NULL DEFAULT 'under_review' CHECK (status IN ('under_review', 'approved_pending_refund', 'partially_approved_pending_refund', 'rejected', 'refunded', 'closed')),
  decision_note text,
  decided_by uuid REFERENCES public.profiles(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.claim_shop_reserves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES public.claim_financial_cases(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id),
  seller_id uuid NOT NULL REFERENCES public.profiles(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'released', 'applied')),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  UNIQUE (claim_id, shop_id)
);

CREATE INDEX IF NOT EXISTS claim_financial_cases_status_created_idx ON public.claim_financial_cases(status, created_at DESC);
CREATE INDEX IF NOT EXISTS claim_financial_cases_order_idx ON public.claim_financial_cases(order_id);
CREATE INDEX IF NOT EXISTS claim_shop_reserves_seller_status_idx ON public.claim_shop_reserves(seller_id, status);

ALTER TABLE public.claim_financial_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claim_shop_reserves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.claim_financial_cases, public.claim_shop_reserves FROM anon, authenticated;
GRANT SELECT ON public.claim_financial_cases TO authenticated;
CREATE POLICY claim_financial_owner_or_admin_select ON public.claim_financial_cases
  FOR SELECT TO authenticated USING (customer_id = auth.uid() OR public.is_admin_user());

CREATE OR REPLACE FUNCTION public.hold_seller_payout_for_active_claim()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_order_id uuid;
BEGIN
  IF NEW.payout_type = 'seller' AND NEW.reference_type = 'delivery' THEN
    SELECT d.order_id INTO v_order_id FROM public.deliveries d WHERE d.id = NEW.reference_id;
    IF EXISTS (
      SELECT 1 FROM public.claim_financial_cases c
      WHERE c.order_id = v_order_id
        AND c.status IN ('under_review', 'approved_pending_refund', 'partially_approved_pending_refund')
    ) THEN
      NEW.status := 'held';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS hold_seller_payout_for_active_claim ON public.scheduled_wallet_payouts;
CREATE TRIGGER hold_seller_payout_for_active_claim
BEFORE INSERT OR UPDATE OF status ON public.scheduled_wallet_payouts
FOR EACH ROW EXECUTE FUNCTION public.hold_seller_payout_for_active_claim();

CREATE OR REPLACE FUNCTION public.reserve_claim_shop_dues()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_order_id uuid; v_delivery_id uuid; v_shop record; v_claim_id uuid;
BEGIN
  IF NEW.order_id IS NULL AND NEW.delivery_id IS NOT NULL THEN
    SELECT d.order_id INTO v_order_id FROM public.deliveries d WHERE d.id = NEW.delivery_id;
  ELSE
    v_order_id := NEW.order_id;
  END IF;
  IF v_order_id IS NULL THEN RETURN NEW; END IF;
  SELECT d.id INTO v_delivery_id FROM public.deliveries d WHERE d.order_id = v_order_id ORDER BY d.created_at DESC LIMIT 1;

  INSERT INTO public.claim_financial_cases(ticket_id, customer_id, order_id, delivery_id, requested_amount)
  SELECT NEW.id, NEW.user_id, v_order_id, COALESCE(NEW.delivery_id, v_delivery_id),
         CASE WHEN NEW.category = 'refund_request' THEN COALESCE(o.total_amount, 0) ELSE 0 END
  FROM public.orders o WHERE o.id = v_order_id
  ON CONFLICT (ticket_id) DO NOTHING
  RETURNING id INTO v_claim_id;
  IF v_claim_id IS NULL THEN RETURN NEW; END IF;

  FOR v_shop IN
    SELECT oi.shop_id, s.owner_id,
      round(sum(oi.subtotal) * (1 - coalesce(s.commission_rate, public.get_seller_commission_rate(coalesce(s.total_sales, 0))) / 100), 2) AS net_due
    FROM public.order_items oi JOIN public.shops s ON s.id = oi.shop_id
    WHERE oi.order_id = v_order_id
    GROUP BY oi.shop_id, s.owner_id, s.commission_rate, s.total_sales
  LOOP
    IF v_shop.net_due > 0 THEN
      INSERT INTO public.claim_shop_reserves(claim_id, shop_id, seller_id, amount)
      VALUES (v_claim_id, v_shop.shop_id, v_shop.owner_id, v_shop.net_due)
      ON CONFLICT (claim_id, shop_id) DO NOTHING;
    END IF;
  END LOOP;

  UPDATE public.scheduled_wallet_payouts swp
  SET status = 'held', last_error = 'Réserve active liée à une réclamation'
  WHERE swp.payout_type = 'seller'
    AND swp.reference_type = 'delivery'
    AND swp.reference_id IN (SELECT d.id FROM public.deliveries d WHERE d.order_id = v_order_id)
    AND swp.status IN ('pending', 'failed');
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS reserve_claim_shop_dues ON public.support_tickets;
CREATE TRIGGER reserve_claim_shop_dues
AFTER INSERT ON public.support_tickets
FOR EACH ROW EXECUTE FUNCTION public.reserve_claim_shop_dues();

CREATE OR REPLACE FUNCTION public.admin_list_claim_financial_cases(p_status text DEFAULT NULL)
RETURNS TABLE(
  id uuid, ticket_id uuid, customer_id uuid, order_id uuid, delivery_id uuid,
  requested_amount numeric, approved_amount numeric, provider_fee_amount numeric,
  alliance_refund_amount numeric, status text, decision_note text,
  decided_by uuid, decided_at timestamptz, created_at timestamptz,
  reserve_amount numeric
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT c.id, c.ticket_id, c.customer_id, c.order_id, c.delivery_id,
    c.requested_amount, c.approved_amount, c.provider_fee_amount,
    c.alliance_refund_amount, c.status, c.decision_note, c.decided_by,
    c.decided_at, c.created_at, coalesce(sum(r.amount) FILTER (WHERE r.status = 'held'), 0)
  FROM public.claim_financial_cases c
  LEFT JOIN public.claim_shop_reserves r ON r.claim_id = c.id
  WHERE p_status IS NULL OR c.status = p_status
  GROUP BY c.id
  ORDER BY c.created_at DESC
  LIMIT 200;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_decide_claim(
  p_claim_id uuid, p_decision text, p_approved_amount numeric DEFAULT 0,
  p_provider_fee_amount numeric DEFAULT 0, p_note text DEFAULT NULL
) RETURNS public.claim_financial_cases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_claim public.claim_financial_cases%rowtype; v_status text; v_alliance numeric;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v_claim FROM public.claim_financial_cases WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim_not_found'; END IF;
  IF v_claim.status NOT IN ('under_review', 'approved_pending_refund', 'partially_approved_pending_refund') THEN RAISE EXCEPTION 'claim_terminal_state'; END IF;
  IF p_decision NOT IN ('approve', 'partial', 'reject') THEN RAISE EXCEPTION 'invalid_claim_decision'; END IF;
  IF coalesce(p_approved_amount, 0) < 0 OR coalesce(p_provider_fee_amount, 0) < 0 OR p_approved_amount > v_claim.requested_amount THEN RAISE EXCEPTION 'invalid_claim_amount'; END IF;
  IF p_decision = 'reject' THEN
    v_status := 'rejected'; v_alliance := 0;
    UPDATE public.claim_shop_reserves SET status = 'released', released_at = now() WHERE claim_id = v_claim.id AND status = 'held';
    UPDATE public.scheduled_wallet_payouts swp SET status = 'pending', last_error = NULL
    WHERE swp.status = 'held' AND swp.reference_type = 'delivery'
      AND swp.reference_id IN (SELECT d.id FROM public.deliveries d WHERE d.order_id = v_claim.order_id);
  ELSIF p_decision = 'partial' THEN
    v_status := 'partially_approved_pending_refund'; v_alliance := greatest(round(p_approved_amount - p_provider_fee_amount, 2), 0);
  ELSE
    v_status := 'approved_pending_refund'; v_alliance := greatest(round(p_approved_amount - p_provider_fee_amount, 2), 0);
  END IF;
  UPDATE public.claim_financial_cases SET status = v_status, approved_amount = coalesce(p_approved_amount,0), provider_fee_amount = coalesce(p_provider_fee_amount,0), alliance_refund_amount = v_alliance, decision_note = nullif(trim(coalesce(p_note,'')), ''), decided_by = auth.uid(), decided_at = now(), updated_at = now() WHERE id = v_claim.id RETURNING * INTO v_claim;
  RETURN v_claim;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_claim_financial_cases(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_decide_claim(uuid, text, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_claim_financial_cases(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_decide_claim(uuid, text, numeric, numeric, text) TO authenticated;

COMMIT;
