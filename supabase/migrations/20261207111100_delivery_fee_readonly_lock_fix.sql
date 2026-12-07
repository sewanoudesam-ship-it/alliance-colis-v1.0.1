-- Corrige le 503 de quote-delivery: calculate_delivery_fee est appelée par service_role,
-- qui doit conserver uniquement SELECT sur delivery_rates. Le verrou FOR SHARE exigeait
-- un privilège supplémentaire inutile pour ce calcul en lecture seule.
BEGIN;

CREATE OR REPLACE FUNCTION public.calculate_delivery_fee(distance numeric)
RETURNS numeric
LANGUAGE plpgsql
SET search_path = 'pg_catalog', 'public'
AS $$
DECLARE
  v_rate public.delivery_rates%ROWTYPE;
  v_active_rate_count integer;
BEGIN
  IF distance IS NULL OR distance < 0 THEN
    RAISE EXCEPTION 'invalid delivery distance';
  END IF;

  SELECT count(*)::integer
    INTO v_active_rate_count
  FROM public.delivery_rates
  WHERE active IS TRUE
    AND zone_id IS NULL;

  IF v_active_rate_count <> 1 THEN
    RAISE EXCEPTION 'delivery_rate_configuration_invalid';
  END IF;

  SELECT *
    INTO v_rate
  FROM public.delivery_rates
  WHERE active IS TRUE
    AND zone_id IS NULL;

  IF v_rate.base_distance_km IS NULL
     OR v_rate.base_price IS NULL
     OR v_rate.extra_price_per_km IS NULL
     OR v_rate.base_distance_km < 0
     OR v_rate.base_price < 0
     OR v_rate.extra_price_per_km < 0 THEN
    RAISE EXCEPTION 'delivery_rate_configuration_invalid';
  END IF;

  RETURN v_rate.base_price
    + GREATEST(0, CEIL(distance - v_rate.base_distance_km))
      * v_rate.extra_price_per_km;
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_delivery_fee(numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_delivery_fee(numeric)
  TO service_role;

COMMIT;
