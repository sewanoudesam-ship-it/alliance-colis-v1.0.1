-- Alliance Colis V1 — journalisation comptable des commissions sur ventes boutique.
-- Les commissions sont des écritures de traçabilité : cette migration ne modifie
-- aucun solde wallet et ne recrédite aucun vendeur.

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS commissions_order_shop_unique
  ON public.commissions (order_id, shop_id)
  WHERE shop_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.schedule_deferred_delivery_payouts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_courier_wallet uuid;
  v_seller_wallet uuid;
  v_shop record;
  v_rate numeric;
  v_seller_amount numeric;
  v_sales_count integer;
  v_courier_amount numeric;
  v_confirmed_at timestamptz;
BEGIN
  IF NEW.status <> 'delivered'::public.delivery_status
     OR NEW.completed IS NOT TRUE
     OR NEW.confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  v_confirmed_at := NEW.confirmed_at;

  IF NEW.courier_id IS NOT NULL THEN
    SELECT w.id INTO v_courier_wallet
    FROM public.wallets AS w
    WHERE w.user_id = NEW.courier_id AND w.wallet_type = 'courier'
    FOR UPDATE;

    IF v_courier_wallet IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.wallet_transactions AS wt
         WHERE wt.wallet_id = v_courier_wallet
           AND wt.reference_id = NEW.id
           AND wt.type = 'credit'
       ) THEN
      SELECT split.courier_amount INTO v_courier_amount
      FROM public.calculate_delivery_fee_split(NEW.delivery_fee) AS split;

      INSERT INTO public.scheduled_wallet_payouts
        (wallet_id, payout_type, amount, available_at, reference_type, reference_id, description)
      VALUES
        (v_courier_wallet, 'courier', v_courier_amount,
         v_confirmed_at + interval '10 minutes', 'delivery', NEW.id,
         'Rémunération coursier - 81% des frais de livraison')
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  FOR v_shop IN
    SELECT oi.shop_id,
           COALESCE(SUM(oi.subtotal), 0)::numeric AS gross_amount,
           s.owner_id
    FROM public.order_items AS oi
    JOIN public.shops AS s ON s.id = oi.shop_id
    WHERE oi.order_id = NEW.order_id
    GROUP BY oi.shop_id, s.owner_id
    ORDER BY oi.shop_id
  LOOP
    PERFORM 1 FROM public.shops AS s WHERE s.id = v_shop.shop_id FOR UPDATE;

    SELECT count(DISTINCT d.order_id)::integer INTO v_sales_count
    FROM public.deliveries AS d
    JOIN public.order_items AS historical_items ON historical_items.order_id = d.order_id
    WHERE historical_items.shop_id = v_shop.shop_id
      AND d.status = 'delivered'::public.delivery_status
      AND d.completed IS TRUE
      AND d.confirmed_at IS NOT NULL;

    v_rate := public.get_seller_commission_rate(v_sales_count);
    v_seller_amount := pg_catalog.round(v_shop.gross_amount * (1 - v_rate / 100), 2);

    -- Écriture comptable de la commission Alliance sur la vente boutique.
    -- Elle est indépendante de l’existence du wallet vendeur afin de ne jamais
    -- perdre la traçabilité si le wallet doit être réparé séparément.
    INSERT INTO public.commissions
      (order_id, shop_id, seller_id, sales_count, commission_rate,
       sale_amount, commission_amount, created_at)
    VALUES
      (NEW.order_id, v_shop.shop_id, v_shop.owner_id, v_sales_count, v_rate,
       v_shop.gross_amount,
       pg_catalog.round(v_shop.gross_amount * v_rate / 100, 2),
       v_confirmed_at)
    ON CONFLICT (order_id, shop_id) WHERE shop_id IS NOT NULL DO NOTHING;

    SELECT w.id INTO v_seller_wallet
    FROM public.wallets AS w
    WHERE w.user_id = v_shop.owner_id AND w.wallet_type = 'seller'
    FOR UPDATE;

    IF v_seller_wallet IS NULL OR v_seller_amount <= 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.scheduled_wallet_payouts
      (wallet_id, payout_type, amount, available_at, reference_type, reference_id, description)
    VALUES
      (v_seller_wallet, 'seller', v_seller_amount,
       v_confirmed_at + interval '24 hours', 'delivery', NEW.id,
       pg_catalog.format('Règlement vendeur - montant net après commission de %s%%', v_rate))
    ON CONFLICT DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$function$;

-- Reconstituer uniquement les écritures absentes pour les livraisons déjà
-- confirmées. Le rang historique détermine le taux applicable à chaque vente.
WITH delivered_shop_sales AS (
  SELECT d.id AS delivery_id,
         d.order_id,
         d.confirmed_at,
         oi.shop_id,
         s.owner_id,
         ROUND(COALESCE(SUM(oi.subtotal), 0), 2) AS sale_amount,
         (
           SELECT COUNT(DISTINCT prior_d.order_id)::integer
           FROM public.deliveries prior_d
           JOIN public.order_items prior_oi ON prior_oi.order_id = prior_d.order_id
           WHERE prior_oi.shop_id = oi.shop_id
             AND prior_d.status = 'delivered'::public.delivery_status
             AND prior_d.completed IS TRUE
             AND prior_d.confirmed_at IS NOT NULL
             AND prior_d.confirmed_at <= d.confirmed_at
         ) AS sales_count
  FROM public.deliveries d
  JOIN public.order_items oi ON oi.order_id = d.order_id
  JOIN public.shops s ON s.id = oi.shop_id
  WHERE d.status = 'delivered'::public.delivery_status
    AND d.completed IS TRUE
    AND d.confirmed_at IS NOT NULL
  GROUP BY d.id, d.order_id, d.confirmed_at, oi.shop_id, s.owner_id
)
INSERT INTO public.commissions
  (order_id, shop_id, seller_id, sales_count, commission_rate,
   sale_amount, commission_amount, created_at)
SELECT order_id,
       shop_id,
       owner_id,
       sales_count,
       public.get_seller_commission_rate(sales_count),
       sale_amount,
       ROUND(sale_amount * public.get_seller_commission_rate(sales_count) / 100, 2),
       confirmed_at
FROM delivered_shop_sales
WHERE sale_amount > 0
ON CONFLICT (order_id, shop_id) WHERE shop_id IS NOT NULL DO NOTHING;

COMMIT;
