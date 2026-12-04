-- Alliance Colis — rétablir le suivi GPS client pour les livraisons L2/L3.
-- Ces livraisons peuvent ne pas avoir de ligne orders : leur propriétaire
-- est alors delivery_requests.customer_id.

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
  SELECT cp.courier_id,
         cp.latitude,
         cp.longitude,
         cp.accuracy_m,
         cp.last_seen_at
  FROM public.deliveries AS d
  LEFT JOIN public.orders AS o ON o.id = d.order_id
  LEFT JOIN public.delivery_requests AS dr ON dr.id = d.delivery_request_id
  JOIN public.courier_presence AS cp ON cp.courier_id = d.courier_id
  WHERE d.id = p_delivery_id
    AND COALESCE(o.customer_id, dr.customer_id) = auth.uid()
    AND d.courier_id IS NOT NULL
    AND d.status::text IN ('accepted', 'picked_up', 'in_progress')
    AND cp.is_online IS TRUE
    AND cp.latitude IS NOT NULL
    AND cp.longitude IS NOT NULL
    AND cp.last_seen_at >= now() - interval '2 minutes'
  ORDER BY cp.updated_at DESC
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_customer_delivery_courier_position(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_customer_delivery_courier_position(uuid) TO authenticated;

DROP POLICY IF EXISTS courier_presence_select_active_customer_delivery ON public.courier_presence;
CREATE POLICY courier_presence_select_active_customer_delivery
ON public.courier_presence
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.deliveries AS d
    LEFT JOIN public.orders AS o ON o.id = d.order_id
    LEFT JOIN public.delivery_requests AS dr ON dr.id = d.delivery_request_id
    WHERE d.courier_id = courier_presence.courier_id
      AND COALESCE(o.customer_id, dr.customer_id) = (SELECT auth.uid())
      AND d.status::text IN ('accepted', 'picked_up', 'in_progress')
  )
);

COMMIT;
