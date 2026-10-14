-- Restore the admin logistics queue RPC that is required by the admin frontend.
-- The function is intentionally admin-only and exposes no write capability.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_logistics_queue()
RETURNS TABLE (
  order_id uuid,
  order_status public.order_status,
  created_at timestamptz,
  total_amount numeric,
  preparation_count bigint,
  ready_preparation_count bigint,
  package_status text,
  delivery_id uuid,
  delivery_status public.delivery_status,
  courier_id uuid,
  stage text,
  blocker_code text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  RETURN QUERY
  WITH prep AS (
    SELECT sp.order_id,
      count(*) AS preparation_count,
      count(*) FILTER (WHERE sp.status = 'ready'::public.preparation_status) AS ready_preparation_count
    FROM public.shop_preparations sp
    GROUP BY sp.order_id
  ), pkg AS (
    SELECT p.order_id, max(p.status::text) AS package_status
    FROM public.packages p
    GROUP BY p.order_id
  ), del AS (
    SELECT DISTINCT ON (d.order_id) d.order_id, d.id, d.status, d.courier_id
    FROM public.deliveries d
    ORDER BY d.order_id, d.created_at DESC
  )
  SELECT o.id, o.status, o.created_at, o.total_amount,
    coalesce(prep.preparation_count, 0), coalesce(prep.ready_preparation_count, 0),
    pkg.package_status, del.id, del.status, del.courier_id,
    CASE
      WHEN o.status IN ('pending','payment_pending') THEN 'payment_pending'
      WHEN o.status = 'paid' AND coalesce(prep.preparation_count, 0) = 0 THEN 'preparation_not_created'
      WHEN coalesce(prep.ready_preparation_count, 0) < coalesce(prep.preparation_count, 0) THEN 'preparation_in_progress'
      WHEN del.id IS NULL AND pkg.order_id IS NULL THEN 'awaiting_package'
      WHEN del.id IS NULL THEN 'awaiting_delivery_creation'
      WHEN del.status = 'waiting' THEN 'waiting_courier'
      WHEN del.status = 'assigned' THEN 'courier_assigned'
      WHEN del.status IN ('accepted','picked_up','in_progress') THEN 'delivery_in_progress'
      WHEN del.status = 'delivered' THEN 'delivered'
      WHEN del.status IN ('failed','cancelled') THEN 'delivery_exception'
      ELSE 'unknown'
    END,
    CASE
      WHEN o.status = 'paid' AND coalesce(prep.preparation_count, 0) = 0 THEN 'missing_preparation'
      WHEN coalesce(prep.ready_preparation_count, 0) < coalesce(prep.preparation_count, 0) THEN 'preparation_not_ready'
      WHEN del.id IS NULL AND pkg.order_id IS NULL THEN 'package_not_consolidated'
      WHEN del.id IS NULL THEN 'delivery_not_created'
      WHEN del.status = 'waiting' THEN 'no_courier_assigned'
      WHEN del.status = 'assigned' THEN 'awaiting_courier_acceptance'
      ELSE NULL
    END
  FROM public.orders o
  LEFT JOIN prep ON prep.order_id = o.id
  LEFT JOIN pkg ON pkg.order_id = o.id
  LEFT JOIN del ON del.order_id = o.id
  WHERE o.status NOT IN ('cancelled','refunded','completed')
  ORDER BY o.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_logistics_queue() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_logistics_queue() TO authenticated;

COMMIT;
