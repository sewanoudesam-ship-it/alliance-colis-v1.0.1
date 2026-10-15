-- Suivi GPS client : expose uniquement la position du coursier de sa propre commande.
BEGIN;

CREATE OR REPLACE FUNCTION public.get_customer_delivery_courier_position(p_delivery_id uuid)
RETURNS TABLE (
  courier_id uuid,
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  last_seen_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  RETURN QUERY
  SELECT cp.courier_id, cp.latitude, cp.longitude, cp.accuracy_m, cp.last_seen_at
  FROM public.deliveries d
  JOIN public.orders o ON o.id = d.order_id AND o.customer_id = auth.uid()
  JOIN public.courier_presence cp ON cp.courier_id = d.courier_id
  WHERE d.id = p_delivery_id
    AND d.courier_id IS NOT NULL
    AND d.status::text IN ('accepted', 'picked_up', 'in_progress')
    AND cp.is_online = true
    AND cp.latitude IS NOT NULL
    AND cp.longitude IS NOT NULL
  ORDER BY cp.updated_at DESC
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_customer_delivery_courier_position(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_customer_delivery_courier_position(uuid) TO authenticated;

COMMIT;
