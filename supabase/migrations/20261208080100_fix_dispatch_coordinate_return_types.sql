-- Production coordinate columns are numeric; cast them to the declared dispatch API type.
BEGIN;

CREATE OR REPLACE FUNCTION public.dispatch_pickup_coordinates(p_delivery_id uuid)
RETURNS TABLE(latitude double precision, longitude double precision)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_delivery public.deliveries%rowtype;
BEGIN
  SELECT d.* INTO v_delivery FROM public.deliveries d WHERE d.id = p_delivery_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_delivery.delivery_mode = 'L1' THEN
    RETURN QUERY SELECT w.latitude::double precision, w.longitude::double precision
    FROM public.warehouses w
    WHERE w.id = v_delivery.origin_warehouse_id AND w.active IS TRUE;
  ELSIF v_delivery.delivery_mode = 'L2' THEN
    RETURN QUERY SELECT v_delivery.pickup_latitude::double precision, v_delivery.pickup_longitude::double precision;
  ELSIF v_delivery.delivery_mode = 'L3' THEN
    RETURN QUERY SELECT s.shop_lat::double precision, s.shop_lng::double precision
    FROM public.shops s WHERE s.id = v_delivery.origin_shop_id;
  ELSIF v_delivery.package_id IS NOT NULL THEN
    RETURN QUERY SELECT w.latitude::double precision, w.longitude::double precision
    FROM public.packages p JOIN public.warehouses w ON w.id = p.warehouse_id
    WHERE p.id = v_delivery.package_id AND w.active IS TRUE;
  ELSE
    RETURN QUERY SELECT v_delivery.pickup_latitude::double precision, v_delivery.pickup_longitude::double precision;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.dispatch_pickup_coordinates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_pickup_coordinates(uuid) TO service_role;

COMMIT;
