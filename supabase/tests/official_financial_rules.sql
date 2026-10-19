-- Tests de régression en lecture seule après application des migrations.
-- Exécuter sur une base de test migrée (par exemple supabase test db).
-- Ces assertions n’insèrent/modifient aucune donnée métier.
DO $tests$
DECLARE
  v_split record;
  v_active_count integer;
  v_income_definition text;
  v_schedule_definition text;
BEGIN
  -- Limites inclusives du barème vendeur officiel.
  IF public.get_seller_commission_rate(0) <> 5.00
     OR public.get_seller_commission_rate(9) <> 5.00
     OR public.get_seller_commission_rate(10) <> 8.00
     OR public.get_seller_commission_rate(24) <> 8.00
     OR public.get_seller_commission_rate(25) <> 10.00 THEN
    RAISE EXCEPTION 'financial_rules_test_failed: seller_commission_boundaries';
  END IF;

  IF public.calculate_shop_commission(0) <> 5.00
     OR public.calculate_shop_commission(9) <> 5.00
     OR public.calculate_shop_commission(10) <> 8.00
     OR public.calculate_shop_commission(24) <> 8.00
     OR public.calculate_shop_commission(25) <> 10.00 THEN
    RAISE EXCEPTION 'financial_rules_test_failed: legacy_commission_helper_diverged';
  END IF;

  SELECT count(*)::integer
    INTO v_active_count
  FROM public.seller_commission_rules
  WHERE active IS TRUE;

  IF v_active_count <> 3
     OR NOT EXISTS (
       SELECT 1 FROM public.seller_commission_rules
       WHERE active IS TRUE AND min_sales = 0 AND max_sales = 9 AND commission_rate = 5.00
     )
     OR NOT EXISTS (
       SELECT 1 FROM public.seller_commission_rules
       WHERE active IS TRUE AND min_sales = 10 AND max_sales = 24 AND commission_rate = 8.00
     )
     OR NOT EXISTS (
       SELECT 1 FROM public.seller_commission_rules
       WHERE active IS TRUE AND min_sales = 25 AND max_sales IS NULL AND commission_rate = 10.00
     ) THEN
    RAISE EXCEPTION 'financial_rules_test_failed: active_commission_configuration';
  END IF;

  -- Le compteur agrégé d’une boutique correspond aux commandes distinctes
  -- possédant une livraison terminée et confirmée.
  IF EXISTS (
    SELECT 1
    FROM public.shops AS s
    CROSS JOIN LATERAL (
      SELECT count(DISTINCT d.order_id)::integer AS successful_sales
      FROM public.deliveries AS d
      JOIN public.order_items AS oi ON oi.order_id = d.order_id
      WHERE oi.shop_id = s.id
        AND d.status = 'delivered'::public.delivery_status
        AND d.completed IS TRUE
        AND d.confirmed_at IS NOT NULL
    ) AS expected
    WHERE s.total_sales IS DISTINCT FROM expected.successful_sales
       OR s.commission_rate IS DISTINCT FROM public.get_seller_commission_rate(expected.successful_sales)
  ) THEN
    RAISE EXCEPTION 'financial_rules_test_failed: shop_sales_count_sync';
  END IF;

  -- Exemples officiels : commission Alliance, puis part nette vendeur.
  IF pg_catalog.round(10000 * public.get_seller_commission_rate(5) / 100, 2) <> 500.00
     OR pg_catalog.round(10000 * (1 - public.get_seller_commission_rate(5) / 100), 2) <> 9500.00
     OR pg_catalog.round(10000 * public.get_seller_commission_rate(15) / 100, 2) <> 800.00
     OR pg_catalog.round(10000 * (1 - public.get_seller_commission_rate(15) / 100), 2) <> 9200.00
     OR pg_catalog.round(10000 * public.get_seller_commission_rate(30) / 100, 2) <> 1000.00
     OR pg_catalog.round(10000 * (1 - public.get_seller_commission_rate(30) / 100), 2) <> 9000.00 THEN
    RAISE EXCEPTION 'financial_rules_test_failed: seller_commission_examples';
  END IF;

  -- Partage 81/19 arrondi au centime, avec somme égale au montant de référence.
  SELECT * INTO v_split FROM public.calculate_delivery_fee_split(1000.00);
  IF v_split.courier_amount <> 810.00 OR v_split.alliance_amount <> 190.00
     OR v_split.courier_amount + v_split.alliance_amount <> 1000.00 THEN
    RAISE EXCEPTION 'financial_rules_test_failed: delivery_split_1000';
  END IF;

  SELECT * INTO v_split FROM public.calculate_delivery_fee_split(1234.56);
  IF v_split.courier_amount <> 999.99
     OR v_split.alliance_amount <> 234.57
     OR v_split.courier_amount + v_split.alliance_amount <> pg_catalog.round(1234.56, 2) THEN
    RAISE EXCEPTION 'financial_rules_test_failed: delivery_split_rounding';
  END IF;

  -- Contrôle de non-régression sur les fonctions raccordées aux triggers actifs.
  v_income_definition := pg_catalog.pg_get_functiondef(
    'public.distribute_delivery_income()'::pg_catalog.regprocedure
  );
  IF pg_catalog.strpos(v_income_definition, 'calculate_delivery_fee_split') = 0
     OR pg_catalog.strpos(v_income_definition, 'Commission livraison Alliance Colis') = 0
     OR pg_catalog.strpos(v_income_definition, 'Revenu livraison coursier') > 0
     OR pg_catalog.strpos(v_income_definition, '0.75') > 0
     OR pg_catalog.strpos(v_income_definition, '0.25') > 0 THEN
    RAISE EXCEPTION 'financial_rules_test_failed: immediate_delivery_split_is_stale';
  END IF;

  v_schedule_definition := pg_catalog.pg_get_functiondef(
    'public.schedule_deferred_delivery_payouts()'::pg_catalog.regprocedure
  );
  IF pg_catalog.strpos(v_schedule_definition, 'calculate_delivery_fee_split') = 0
     OR pg_catalog.strpos(v_schedule_definition, 'get_seller_commission_rate') = 0
     OR pg_catalog.strpos(v_schedule_definition, '10 minutes') = 0
     OR pg_catalog.strpos(v_schedule_definition, '24 hours') = 0
     OR pg_catalog.strpos(v_schedule_definition, 'v_shop.commission_rate') > 0
     OR pg_catalog.strpos(v_schedule_definition, 'count(DISTINCT d.order_id)') = 0
     OR pg_catalog.strpos(v_schedule_definition, 'd.status = ''delivered''::public.delivery_status') = 0
     OR pg_catalog.strpos(v_schedule_definition, 'd.completed IS TRUE') = 0
     OR pg_catalog.strpos(v_schedule_definition, 'd.confirmed_at IS NOT NULL') = 0 THEN
    RAISE EXCEPTION 'financial_rules_test_failed: deferred_payout_path_is_stale';
  END IF;
END;
$tests$;
