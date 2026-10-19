-- Alliance Colis V1 — alignement des règles financières officielles.
--
-- Règles actives après cette migration :
--   vendeur : 0–9 ventes réussies = 5 %, 10–24 = 8 %, 25+ = 10 % ;
--   livraison : coursier 81 %, Alliance Colis = solde restant (19 % à l’arrondi) ;
--   disponibilité : coursier +10 min, vendeur +24 h après confirmation réussie.
--
-- Une vente vendeur = une commande DISTINCT liée à la boutique qui possède une
-- livraison confirmée (status='delivered', completed=true, confirmed_at renseigné).
-- Le trigger AFTER voit la livraison courante; plusieurs livraisons d’une même
-- commande ne comptent qu’une fois. Le compteur shops.total_sales est synchronisé
-- comme agrégat; les montants historiques de wallets, payouts et transactions ne
-- sont ni recalculés ni modifiés.

BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.seller_commission_rules') IS NULL THEN
    RAISE EXCEPTION 'financial_rules_precondition_failed: seller_commission_rules_missing';
  END IF;
  IF to_regclass('public.scheduled_wallet_payouts') IS NULL THEN
    RAISE EXCEPTION 'financial_rules_precondition_failed: scheduled_wallet_payouts_missing';
  END IF;
  IF to_regprocedure('public.get_seller_commission_rate(integer)') IS NULL
     OR to_regprocedure('public.calculate_shop_commission(integer)') IS NULL
     OR to_regprocedure('public.update_shop_commission_rate()') IS NULL
     OR to_regprocedure('public.distribute_delivery_income()') IS NULL
     OR to_regprocedure('public.schedule_deferred_delivery_payouts()') IS NULL THEN
    RAISE EXCEPTION 'financial_rules_precondition_failed: expected_financial_functions_missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.deliveries'::regclass
      AND tgname = 'delivery_income_distribution'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'financial_rules_precondition_failed: delivery_income_trigger_missing';
  END IF;
END;
$preflight$;

-- Garder l’historique de configuration, mais désactiver ses tranches actives.
-- Les trois nouvelles lignes deviennent l’unique barème utilisé par le helper.
UPDATE public.seller_commission_rules
SET active = FALSE
WHERE active IS DISTINCT FROM FALSE;

INSERT INTO public.seller_commission_rules
  (id, min_sales, max_sales, commission_rate, active, created_at)
VALUES
  (pg_catalog.gen_random_uuid(), 0, 9, 5.00, TRUE, pg_catalog.now()),
  (pg_catalog.gen_random_uuid(), 10, 24, 8.00, TRUE, pg_catalog.now()),
  (pg_catalog.gen_random_uuid(), 25, NULL, 10.00, TRUE, pg_catalog.now());

-- Source canonique du taux vendeur : seller_commission_rules.
CREATE OR REPLACE FUNCTION public.get_seller_commission_rate(sales_count integer)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_rate numeric;
BEGIN
  IF sales_count IS NULL OR sales_count < 0 THEN
    RAISE EXCEPTION 'seller_sales_count_invalid';
  END IF;

  SELECT r.commission_rate
    INTO v_rate
  FROM public.seller_commission_rules AS r
  WHERE r.active IS TRUE
    AND sales_count >= r.min_sales
    AND (r.max_sales IS NULL OR sales_count <= r.max_sales)
  ORDER BY r.min_sales DESC
  LIMIT 1;

  IF v_rate IS NULL THEN
    RAISE EXCEPTION 'seller_commission_rule_missing_for_sales_count_%', sales_count;
  END IF;
  RETURN v_rate;
END;
$function$;

-- Conserver la fonction appelée par le déclencheur de shops, mais déléguer le
-- barème à la seule source canonique ci-dessus.
CREATE OR REPLACE FUNCTION public.calculate_shop_commission(sales_count integer)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RETURN public.get_seller_commission_rate(sales_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_shop_commission_rate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  NEW.commission_rate := public.get_seller_commission_rate(NEW.total_sales);
  RETURN NEW;
END;
$function$;

-- Synchroniser l’agrégat de ventes et son taux courant, sans toucher aux écritures
-- financières historiques. La contrainte unique shops.owner_id garantit une
-- boutique par vendeur dans le modèle Supabase actuellement déployé.
UPDATE public.shops AS s
SET total_sales = sales.successful_sales,
    commission_rate = public.get_seller_commission_rate(sales.successful_sales)
FROM (
  SELECT sh.id AS shop_id,
         count(DISTINCT d.order_id)::integer AS successful_sales
  FROM public.shops AS sh
  LEFT JOIN public.order_items AS oi ON oi.shop_id = sh.id
  LEFT JOIN public.deliveries AS d
    ON d.order_id = oi.order_id
   AND d.status = 'delivered'::public.delivery_status
   AND d.completed IS TRUE
   AND d.confirmed_at IS NOT NULL
  GROUP BY sh.id
) AS sales
WHERE s.id = sales.shop_id
  AND (s.total_sales IS DISTINCT FROM sales.successful_sales
       OR s.commission_rate IS DISTINCT FROM public.get_seller_commission_rate(sales.successful_sales));

-- Partage monétaire déterministe. Le coursier reçoit 81 % arrondis à 2 décimales;
-- Alliance Colis reçoit le reste du montant de référence arrondi, garantissant
-- que les deux parts totalisent exactement la base monétaire.
CREATE OR REPLACE FUNCTION public.calculate_delivery_fee_split(p_delivery_fee numeric)
RETURNS TABLE(courier_amount numeric, alliance_amount numeric)
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_total numeric;
  v_courier numeric;
BEGIN
  IF p_delivery_fee IS NULL OR p_delivery_fee < 0 THEN
    RAISE EXCEPTION 'delivery_fee_invalid';
  END IF;

  v_total := pg_catalog.round(p_delivery_fee, 2);
  v_courier := pg_catalog.round(v_total * 0.81, 2);
  RETURN QUERY SELECT v_courier, v_total - v_courier;
END;
$function$;

-- À la clôture, enregistrer le partage 81/19 et créditer uniquement la part
-- Alliance Colis immédiatement. La part coursier sera créditée par le traitement
-- différé, jamais par ce trigger immédiat.
CREATE OR REPLACE FUNCTION public.distribute_delivery_income()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_system_wallet uuid;
  v_split record;
BEGIN
  IF NEW.status = 'delivered'::public.delivery_status
     AND OLD.status IS DISTINCT FROM 'delivered'::public.delivery_status THEN
    SELECT split.courier_amount, split.alliance_amount
      INTO v_split
    FROM public.calculate_delivery_fee_split(NEW.delivery_fee) AS split;

    NEW.courier_amount := v_split.courier_amount;
    NEW.alliance_amount := v_split.alliance_amount;

    SELECT w.id
      INTO v_system_wallet
    FROM public.wallets AS w
    WHERE w.wallet_type = 'system'
    ORDER BY w.id
    LIMIT 1;

    IF v_system_wallet IS NOT NULL AND v_split.alliance_amount > 0 THEN
      PERFORM public.credit_wallet(
        v_system_wallet,
        v_split.alliance_amount,
        'Commission livraison Alliance Colis - 19%',
        NEW.id
      );
    END IF;

    NEW.completed := TRUE;
    NEW.delivered_at := COALESCE(NEW.delivered_at, pg_catalog.now());
  END IF;
  RETURN NEW;
END;
$function$;

-- Recalcul des seuls nouveaux règlements déclenchés par une livraison confirmée.
-- Les commissions vendeurs sont basées sur le nombre réel de commandes distinctes
-- réussies, pas sur shops.commission_rate (valeur dénormalisée potentiellement
-- ancienne) ni sur le compteur shops.total_sales qui n’est pas fiable partout.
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
    SELECT w.id
      INTO v_courier_wallet
    FROM public.wallets AS w
    WHERE w.user_id = NEW.courier_id
      AND w.wallet_type = 'courier'
    FOR UPDATE;

    IF v_courier_wallet IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM public.wallet_transactions AS wt
         WHERE wt.wallet_id = v_courier_wallet
           AND wt.reference_id = NEW.id
           AND wt.type = 'credit'
       ) THEN
      SELECT split.courier_amount
        INTO v_courier_amount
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
    -- Sérialiser le calcul du seuil par boutique lorsque plusieurs livraisons
    -- se terminent simultanément.
    PERFORM 1
    FROM public.shops AS s
    WHERE s.id = v_shop.shop_id
    FOR UPDATE;

    SELECT w.id
      INTO v_seller_wallet
    FROM public.wallets AS w
    WHERE w.user_id = v_shop.owner_id
      AND w.wallet_type = 'seller'
    FOR UPDATE;

    IF v_seller_wallet IS NULL THEN
      CONTINUE;
    END IF;

    -- Compter des commandes, pas des lignes de livraison : une commande reste
    -- une seule vente même si elle comporte plusieurs livraisons.
    SELECT count(DISTINCT d.order_id)::integer
      INTO v_sales_count
    FROM public.deliveries AS d
    JOIN public.order_items AS oi ON oi.order_id = d.order_id
    WHERE oi.shop_id = v_shop.shop_id
      AND d.status = 'delivered'::public.delivery_status
      AND d.completed IS TRUE
      AND d.confirmed_at IS NOT NULL;

    v_rate := public.get_seller_commission_rate(v_sales_count);
    v_seller_amount := pg_catalog.round(v_shop.gross_amount * (1 - v_rate / 100), 2);

    IF v_seller_amount > 0 THEN
      INSERT INTO public.scheduled_wallet_payouts
        (wallet_id, payout_type, amount, available_at, reference_type, reference_id, description)
      VALUES
        (v_seller_wallet, 'seller', v_seller_amount,
         v_confirmed_at + interval '24 hours', 'delivery', NEW.id,
         pg_catalog.format('Règlement vendeur - montant net après commission de %s%%', v_rate))
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

COMMIT;
