-- Corrige deux défauts de parcours d'offre coursier sans réécrire les données existantes.
-- 1) Une livraison en attente porte parfois courier_amount = 0 par défaut,
--    alors que le partage officiel n'est calculé qu'à la clôture.
-- 2) La RPC retourne alors 0 au coursier au lieu de la rémunération estimée.

-- La règle métier confirmée est 80 % coursier / 20 % Alliance Colis.
-- Elle s'applique aux nouveaux calculs ; les montants historiques restent inchangés.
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
  v_courier := pg_catalog.round(v_total * 0.80, 2);
  RETURN QUERY SELECT v_courier, v_total - v_courier;
END;
$function$;

CREATE OR REPLACE FUNCTION public.courier_list_dispatch_offer_details()
RETURNS TABLE (
  offer_id uuid,
  delivery_id uuid,
  offer_source text,
  status text,
  distance_km numeric,
  offered_at timestamptz,
  expires_at timestamptz,
  server_now timestamptz,
  pickup_address text,
  delivery_address text,
  delivery_mode text,
  route_distance_km numeric,
  route_duration_seconds integer,
  courier_amount numeric,
  package_description text,
  customer_instructions text,
  customer_rating numeric,
  customer_rating_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  RETURN QUERY
  SELECT o.id, d.id, o.offer_source, o.status, o.distance_km, o.offered_at,
    o.expires_at, clock_timestamp(), d.pickup_address, d.delivery_address,
    d.delivery_mode::text,
    coalesce(d.route_distance_km, dr.route_distance_km),
    coalesce(d.route_duration_seconds, dr.route_duration_seconds),
    coalesce(
      nullif(d.courier_amount, 0),
      nullif(dr.courier_amount, 0),
      split.courier_amount
    ),
    (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
     FROM public.order_items oi
     WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)),
    coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')),
    NULL::numeric, 0::integer
  FROM public.delivery_dispatch_offers o
  JOIN public.deliveries d ON d.id = o.delivery_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
  LEFT JOIN public.packages pkg ON pkg.id = d.package_id
  LEFT JOIN LATERAL public.calculate_delivery_fee_split(d.delivery_fee) split ON true
  WHERE o.courier_id = auth.uid() AND o.status = 'pending'
    AND o.expires_at > clock_timestamp() AND d.status::text = 'waiting'
  ORDER BY o.offered_at DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.courier_list_dispatch_offer_details() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_list_dispatch_offer_details() TO authenticated;
