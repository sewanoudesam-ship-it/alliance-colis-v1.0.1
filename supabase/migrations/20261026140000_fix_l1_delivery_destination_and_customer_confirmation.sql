BEGIN;

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS delivery_latitude double precision,
  ADD COLUMN IF NOT EXISTS delivery_longitude double precision;

COMMENT ON COLUMN public.deliveries.delivery_latitude IS 'Latitude du point B, accessible au coursier via sa mission.';
COMMENT ON COLUMN public.deliveries.delivery_longitude IS 'Longitude du point B, accessible au coursier via sa mission.';

CREATE OR REPLACE FUNCTION public.sync_delivery_destination_coordinates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.delivery_request_id IS NOT NULL THEN
    SELECT r.delivery_latitude, r.delivery_longitude
      INTO NEW.delivery_latitude, NEW.delivery_longitude
    FROM public.delivery_requests r
    WHERE r.id = NEW.delivery_request_id;
  ELSIF NEW.order_id IS NOT NULL THEN
    SELECT o.delivery_latitude, o.delivery_longitude
      INTO NEW.delivery_latitude, NEW.delivery_longitude
    FROM public.orders o
    WHERE o.id = NEW.order_id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS deliveries_sync_destination_coordinates ON public.deliveries;
CREATE TRIGGER deliveries_sync_destination_coordinates
  BEFORE INSERT OR UPDATE OF order_id, delivery_request_id, delivery_latitude, delivery_longitude
  ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.sync_delivery_destination_coordinates();

UPDATE public.deliveries d
SET delivery_latitude = o.delivery_latitude,
    delivery_longitude = o.delivery_longitude
FROM public.orders o
WHERE d.order_id = o.id
  AND (d.delivery_latitude IS NULL OR d.delivery_longitude IS NULL);

UPDATE public.deliveries d
SET delivery_latitude = r.delivery_latitude,
    delivery_longitude = r.delivery_longitude
FROM public.delivery_requests r
WHERE d.delivery_request_id = r.id
  AND (d.delivery_latitude IS NULL OR d.delivery_longitude IS NULL);

CREATE OR REPLACE FUNCTION public.get_customer_delivery_by_order(p_order_id uuid)
RETURNS SETOF public.deliveries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.customer_id = auth.uid()) THEN
    RAISE EXCEPTION 'order_not_accessible';
  END IF;
  RETURN QUERY
  SELECT d.*
  FROM public.deliveries d
  WHERE d.order_id = p_order_id
  ORDER BY d.created_at DESC
  LIMIT 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_customer_delivery_by_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_delivery_by_order(uuid) TO authenticated;

COMMIT;
