-- Alliance Colis V1 — historique unifié des services et file admin L2/L3.
-- Additif : aucune donnée métier existante n'est modifiée.
BEGIN;

CREATE OR REPLACE FUNCTION public.list_customer_service_history(
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  service_type text,
  service_id uuid,
  order_id uuid,
  delivery_id uuid,
  delivery_mode text,
  status text,
  amount numeric,
  pickup_address text,
  delivery_address text,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_customer_id uuid := auth.uid();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF v_customer_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  RETURN QUERY
  SELECT * FROM (
    SELECT
      'order'::text,
      o.id,
      o.id,
      d.id,
      COALESCE(d.delivery_mode, 'L1')::text,
      o.status::text,
      o.total_amount,
      d.pickup_address,
      o.delivery_address,
      o.created_at,
      o.updated_at
    FROM public.orders o
    LEFT JOIN LATERAL (
      SELECT d1.* FROM public.deliveries d1
      WHERE d1.order_id = o.id
      ORDER BY d1.created_at DESC
      LIMIT 1
    ) d ON true
    WHERE o.customer_id = v_customer_id

    UNION ALL

    SELECT
      'delivery_request'::text,
      r.id,
      r.order_id,
      r.delivery_id,
      r.delivery_mode,
      r.status,
      COALESCE(r.delivery_fee, 0),
      r.pickup_address,
      r.delivery_address,
      r.created_at,
      r.updated_at
    FROM public.delivery_requests r
    WHERE r.customer_id = v_customer_id
  ) services
  ORDER BY created_at DESC, service_id
  LIMIT v_limit OFFSET v_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.list_customer_service_history(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_customer_service_history(integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delivery_request_queue(
  p_limit integer DEFAULT 200,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  request_id uuid,
  customer_id uuid,
  order_id uuid,
  delivery_id uuid,
  delivery_mode text,
  status text,
  amount numeric,
  route_distance_km numeric,
  route_duration_seconds integer,
  pickup_address text,
  delivery_address text,
  recipient_phone text,
  payer_phone text,
  payment_status text,
  courier_id uuid,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 200);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT
    r.id,
    r.customer_id,
    r.order_id,
    r.delivery_id,
    r.delivery_mode,
    r.status,
    COALESCE(r.delivery_fee, 0),
    r.route_distance_km,
    r.route_duration_seconds,
    r.pickup_address,
    r.delivery_address,
    r.recipient_phone,
    r.payer_phone,
    p.status::text,
    d.courier_id,
    r.created_at,
    r.updated_at
  FROM public.delivery_requests r
  LEFT JOIN LATERAL (
    SELECT p1.status FROM public.payments p1
    WHERE p1.delivery_request_id = r.id
    ORDER BY p1.created_at DESC
    LIMIT 1
  ) p ON true
  LEFT JOIN public.deliveries d ON d.id = r.delivery_id
  ORDER BY r.created_at DESC
  LIMIT v_limit OFFSET v_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delivery_request_queue(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delivery_request_queue(integer, integer) TO authenticated;

COMMIT;
