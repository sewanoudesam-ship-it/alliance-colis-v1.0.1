-- Alliance Colis V1: deferred wallet settlement.
-- Seller: available 24h after a delivery is confirmed.
-- Courier: available 10m after a delivery is confirmed.
-- All amounts and percentages are computed server-side and credits are idempotent.

CREATE TABLE IF NOT EXISTS public.scheduled_wallet_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.wallets(id),
  payout_type text NOT NULL CHECK (payout_type IN ('seller', 'courier')),
  amount numeric NOT NULL CHECK (amount > 0),
  available_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'paid', 'failed')),
  reference_type text NOT NULL,
  reference_id uuid NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  last_error text,
  UNIQUE (wallet_id, payout_type, reference_type, reference_id)
);

CREATE INDEX IF NOT EXISTS scheduled_wallet_payouts_due_idx
  ON public.scheduled_wallet_payouts (status, available_at);

ALTER TABLE public.scheduled_wallet_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_wallet_payouts FROM anon, authenticated;

-- Existing profile creation historically created a system wallet. Promote only
-- wallets belonging to active seller/courier profiles; never touch admin wallets.
UPDATE public.wallets w
SET wallet_type = CASE
  WHEN 'seller'::public.user_role = ANY(p.roles) THEN 'seller'
  WHEN 'courier'::public.user_role = ANY(p.roles) THEN 'courier'
  ELSE w.wallet_type
END,
updated_at = now()
FROM public.profiles p
WHERE p.id = w.user_id
  AND p.is_active = true
  AND w.wallet_type = 'system'
  AND (
    'seller'::public.user_role = ANY(p.roles)
    OR 'courier'::public.user_role = ANY(p.roles)
  );

CREATE OR REPLACE FUNCTION public.schedule_deferred_delivery_payouts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_courier_wallet uuid;
  v_seller_wallet uuid;
  v_shop record;
  v_rate numeric;
  v_seller_amount numeric;
  v_confirmed_at timestamptz;
BEGIN
  IF NEW.status <> 'delivered'::public.delivery_status
     OR NEW.completed IS NOT TRUE
     OR NEW.confirmed_at IS NULL
     OR (TG_OP <> 'INSERT' AND OLD.status = 'delivered'::public.delivery_status) THEN
    RETURN NEW;
  END IF;

  v_confirmed_at := NEW.confirmed_at;

  IF NEW.courier_id IS NOT NULL THEN
    SELECT id INTO v_courier_wallet
    FROM public.wallets
    WHERE user_id = NEW.courier_id
      AND wallet_type = 'courier'
    FOR UPDATE;

    IF v_courier_wallet IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.wallet_transactions wt
         WHERE wt.wallet_id = v_courier_wallet
           AND wt.reference_id = NEW.id
           AND wt.type = 'credit'
       ) THEN
      INSERT INTO public.scheduled_wallet_payouts
        (wallet_id, payout_type, amount, available_at, reference_type, reference_id, description)
      VALUES
        (v_courier_wallet, 'courier', round(COALESCE(NEW.delivery_fee, 0) * 0.75, 2),
         v_confirmed_at + interval '10 minutes', 'delivery', NEW.id,
         'Rémunération coursier - 75% des frais de livraison')
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  FOR v_shop IN
    SELECT oi.shop_id, COALESCE(SUM(oi.subtotal), 0)::numeric AS gross_amount,
           s.owner_id, s.total_sales, s.commission_rate
    FROM public.order_items oi
    JOIN public.shops s ON s.id = oi.shop_id
    WHERE oi.order_id = NEW.order_id
    GROUP BY oi.shop_id, s.owner_id, s.total_sales, s.commission_rate
  LOOP
    SELECT id INTO v_seller_wallet
    FROM public.wallets
    WHERE user_id = v_shop.owner_id
      AND wallet_type = 'seller'
    FOR UPDATE;

    IF v_seller_wallet IS NULL THEN
      CONTINUE;
    END IF;

    v_rate := COALESCE(v_shop.commission_rate, public.get_seller_commission_rate(COALESCE(v_shop.total_sales, 0)));
    v_seller_amount := round(v_shop.gross_amount * (1 - v_rate / 100), 2);

    IF v_seller_amount > 0 THEN
      INSERT INTO public.scheduled_wallet_payouts
        (wallet_id, payout_type, amount, available_at, reference_type, reference_id, description)
      VALUES
        (v_seller_wallet, 'seller', v_seller_amount,
         v_confirmed_at + interval '24 hours', 'delivery', NEW.id,
         format('Règlement vendeur - montant net après commission de %s%%', v_rate))
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS schedule_deferred_delivery_payouts ON public.deliveries;
CREATE TRIGGER schedule_deferred_delivery_payouts
AFTER INSERT OR UPDATE OF status, completed, confirmed_at ON public.deliveries
FOR EACH ROW EXECUTE FUNCTION public.schedule_deferred_delivery_payouts();

CREATE OR REPLACE FUNCTION public.process_due_wallet_payouts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payout public.scheduled_wallet_payouts%rowtype;
  v_count integer := 0;
BEGIN
  FOR v_payout IN
    SELECT *
    FROM public.scheduled_wallet_payouts
    WHERE status IN ('pending', 'failed')
      AND available_at <= now()
    ORDER BY available_at
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      UPDATE public.scheduled_wallet_payouts
      SET status = 'processing', last_error = NULL
      WHERE id = v_payout.id;

      PERFORM public.credit_wallet(
        v_payout.wallet_id,
        v_payout.amount,
        v_payout.description,
        v_payout.id
      );

      UPDATE public.scheduled_wallet_payouts
      SET status = 'paid', processed_at = now(), last_error = NULL
      WHERE id = v_payout.id;
      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.scheduled_wallet_payouts
      SET status = 'failed', last_error = SQLERRM
      WHERE id = v_payout.id;
    END;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.process_due_wallet_payouts() FROM PUBLIC, anon, authenticated;

-- Backfill seller settlements for already confirmed deliveries. Courier rows
-- are only created when no historical credit exists, preventing double pay.
INSERT INTO public.scheduled_wallet_payouts
  (wallet_id, payout_type, amount, available_at, reference_type, reference_id, description)
SELECT w.id, 'seller',
       round(SUM(oi.subtotal) * (1 - COALESCE(s.commission_rate, public.get_seller_commission_rate(COALESCE(s.total_sales, 0))) / 100), 2),
       d.confirmed_at + interval '24 hours', 'delivery', d.id,
       format('Règlement vendeur - montant net après commission de %s%%', COALESCE(s.commission_rate, public.get_seller_commission_rate(COALESCE(s.total_sales, 0))))
FROM public.deliveries d
JOIN public.order_items oi ON oi.order_id = d.order_id
JOIN public.shops s ON s.id = oi.shop_id
JOIN public.wallets w ON w.user_id = s.owner_id AND w.wallet_type = 'seller'
WHERE d.status = 'delivered'::public.delivery_status
  AND d.completed IS TRUE
  AND d.confirmed_at IS NOT NULL
GROUP BY w.id, d.id, d.confirmed_at, s.commission_rate, s.total_sales
HAVING round(SUM(oi.subtotal) * (1 - COALESCE(s.commission_rate, public.get_seller_commission_rate(COALESCE(s.total_sales, 0))) / 100), 2) > 0
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'alliance-process-deferred-wallet-payouts' LIMIT 1;
  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;
  PERFORM cron.schedule(
    'alliance-process-deferred-wallet-payouts',
    '* * * * *',
    $cron$SELECT public.process_due_wallet_payouts();$cron$
  );
END;
$$;
