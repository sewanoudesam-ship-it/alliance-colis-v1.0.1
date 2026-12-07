-- Alliance Colis: tarif serveur de livraison à 10 FCFA sur 5 km,
-- puis 5 FCFA par kilomètre entamé supplémentaire.
-- Seuls les nouveaux devis utilisent ce tarif; les commandes et paiements historiques restent inchangés.
BEGIN;

DO $migration$
DECLARE
  v_active_rate_count integer;
BEGIN
  SELECT count(*)::integer
    INTO v_active_rate_count
  FROM public.delivery_rates
  WHERE active IS TRUE
    AND zone_id IS NULL;

  IF v_active_rate_count <> 1 THEN
    RAISE EXCEPTION 'delivery_rate_configuration_invalid: expected exactly one active global rate, found %', v_active_rate_count;
  END IF;
END;
$migration$;

UPDATE public.delivery_rates
SET base_distance_km = 5.00,
    base_price = 10.00,
    extra_price_per_km = 5.00
WHERE active IS TRUE
  AND zone_id IS NULL;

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
    AND zone_id IS NULL
  FOR SHARE;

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
