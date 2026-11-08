-- Alliance Colis V1: la limite de précision est une règle serveur, pas seulement une règle UI.
-- Trigger additif : ne remplace pas checkout_cart_with_quote et protège aussi la consommation d'un devis existant.
BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_delivery_quote_precision_radius()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_origin_lat double precision;
  v_origin_lng double precision;
  v_reference_distance_km double precision;
BEGIN
  SELECT latitude, longitude INTO v_origin_lat, v_origin_lng
  FROM public.warehouses
  WHERE id = NEW.origin_warehouse_id;
  IF v_origin_lat IS NULL OR v_origin_lng IS NULL THEN
    RAISE EXCEPTION 'delivery reference coordinates missing';
  END IF;
  v_reference_distance_km := 6371 * 2 * asin(sqrt(
    sin(radians(NEW.delivery_latitude - v_origin_lat) / 2) ^ 2
    + cos(radians(v_origin_lat)) * cos(radians(NEW.delivery_latitude))
      * sin(radians(NEW.delivery_longitude - v_origin_lng) / 2) ^ 2
  ));
  IF v_reference_distance_km > 3 THEN
    RAISE EXCEPTION 'delivery_location_outside_precision_radius';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS delivery_quotes_precision_radius_trigger ON public.delivery_quotes;
CREATE TRIGGER delivery_quotes_precision_radius_trigger
BEFORE INSERT OR UPDATE OF origin_warehouse_id, delivery_latitude, delivery_longitude, consumed_at
ON public.delivery_quotes
FOR EACH ROW
EXECUTE FUNCTION public.enforce_delivery_quote_precision_radius();

REVOKE ALL ON FUNCTION public.enforce_delivery_quote_precision_radius() FROM PUBLIC, anon, authenticated;

COMMIT;
