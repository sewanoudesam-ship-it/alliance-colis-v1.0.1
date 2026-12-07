-- Tests de régression du tarif de livraison confirmé.
-- À exécuter sur une base migrée; ce bloc est en lecture seule.
DO $tests$
DECLARE
  v_active_rate_count integer;
  v_base_distance numeric;
  v_base_price numeric;
  v_extra_price numeric;
BEGIN
  SELECT count(*)::integer,
         min(base_distance_km),
         min(base_price),
         min(extra_price_per_km)
    INTO v_active_rate_count,
         v_base_distance,
         v_base_price,
         v_extra_price
  FROM public.delivery_rates
  WHERE active IS TRUE
    AND zone_id IS NULL;

  IF v_active_rate_count <> 1
     OR v_base_distance IS DISTINCT FROM 5.00::numeric
     OR v_base_price IS DISTINCT FROM 10.00::numeric
     OR v_extra_price IS DISTINCT FROM 5.00::numeric THEN
    RAISE EXCEPTION 'delivery_fee_test_failed: active_rate_configuration';
  END IF;

  IF public.calculate_delivery_fee(0) IS DISTINCT FROM 10.00::numeric
     OR public.calculate_delivery_fee(5) IS DISTINCT FROM 10.00::numeric
     OR public.calculate_delivery_fee(5.001) IS DISTINCT FROM 15.00::numeric
     OR public.calculate_delivery_fee(6) IS DISTINCT FROM 15.00::numeric
     OR public.calculate_delivery_fee(6.001) IS DISTINCT FROM 20.00::numeric THEN
    RAISE EXCEPTION 'delivery_fee_test_failed: distance_boundaries_or_rounding';
  END IF;
END;
$tests$;
