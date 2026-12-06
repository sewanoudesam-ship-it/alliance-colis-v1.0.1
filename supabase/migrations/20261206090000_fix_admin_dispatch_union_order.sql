BEGIN;

-- Fix PostgreSQL's UNION ORDER BY resolution without changing the event feed,
-- pagination, data, permissions, or dispatch business rules.
CREATE OR REPLACE FUNCTION public.admin_list_dispatch_proposals(
  p_limit integer DEFAULT 200,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  offer_id uuid,
  delivery_id uuid,
  courier_id uuid,
  courier_name text,
  offer_status text,
  offer_source text,
  distance_km numeric,
  offered_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz,
  response_reason text,
  incident_id uuid,
  offered_by uuid,
  delivery_status text,
  delivery_mode text,
  pickup_address text,
  delivery_address text,
  route_distance_km numeric,
  route_duration_seconds integer,
  courier_amount numeric,
  package_description text,
  customer_instructions text,
  created_at timestamptz,
  server_now timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;

  RETURN QUERY
  SELECT events.offer_id, events.delivery_id, events.courier_id,
    events.courier_name, events.offer_status, events.offer_source,
    events.distance_km, events.offered_at, events.expires_at,
    events.responded_at, events.response_reason, events.incident_id,
    events.offered_by, events.delivery_status, events.delivery_mode,
    events.pickup_address, events.delivery_address,
    events.route_distance_km, events.route_duration_seconds,
    events.courier_amount, events.package_description,
    events.customer_instructions, events.created_at, events.server_now
  FROM (
    SELECT o.id AS offer_id, d.id AS delivery_id, o.courier_id,
      p.full_name AS courier_name, o.status AS offer_status,
      o.offer_source, o.distance_km, o.offered_at, o.expires_at,
      o.responded_at, o.response_reason, o.incident_id, o.offered_by,
      d.status::text AS delivery_status, d.delivery_mode::text AS delivery_mode,
      d.pickup_address, d.delivery_address,
      coalesce(d.route_distance_km, dr.route_distance_km) AS route_distance_km,
      coalesce(d.route_duration_seconds, dr.route_duration_seconds) AS route_duration_seconds,
      coalesce(d.courier_amount, dr.courier_amount) AS courier_amount,
      (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
       FROM public.order_items oi
       WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)) AS package_description,
      coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')) AS customer_instructions,
      o.created_at AS created_at, clock_timestamp() AS server_now
    FROM public.delivery_dispatch_offers o
    JOIN public.deliveries d ON d.id = o.delivery_id
    LEFT JOIN public.profiles p ON p.id = o.courier_id
    LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
    LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
    LEFT JOIN public.packages pkg ON pkg.id = d.package_id
    WHERE d.status::text IN ('waiting','assigned','accepted','picked_up','in_progress','delivered','failed','cancelled')

    UNION ALL

    SELECT NULL::uuid AS offer_id, d.id AS delivery_id, d.courier_id,
      p.full_name AS courier_name, NULL::text AS offer_status,
      NULL::text AS offer_source, NULL::numeric AS distance_km,
      NULL::timestamptz AS offered_at, NULL::timestamptz AS expires_at,
      NULL::timestamptz AS responded_at, NULL::text AS response_reason,
      NULL::uuid AS incident_id, NULL::uuid AS offered_by,
      d.status::text AS delivery_status, d.delivery_mode::text AS delivery_mode,
      d.pickup_address, d.delivery_address,
      coalesce(d.route_distance_km, dr.route_distance_km) AS route_distance_km,
      coalesce(d.route_duration_seconds, dr.route_duration_seconds) AS route_duration_seconds,
      coalesce(d.courier_amount, dr.courier_amount) AS courier_amount,
      (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
       FROM public.order_items oi
       WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)) AS package_description,
      coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')) AS customer_instructions,
      d.created_at AS created_at, clock_timestamp() AS server_now
    FROM public.deliveries d
    LEFT JOIN public.profiles p ON p.id = d.courier_id
    LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
    LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
    LEFT JOIN public.packages pkg ON pkg.id = d.package_id
    WHERE d.status::text = 'waiting'
      AND NOT EXISTS (
        SELECT 1
        FROM public.delivery_dispatch_offers o
        WHERE o.delivery_id = d.id
          AND o.status = 'pending'
          AND o.expires_at > clock_timestamp()
      )
  ) AS events
  ORDER BY events.created_at DESC, events.delivery_id
  LIMIT greatest(1, least(coalesce(p_limit, 200), 500))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$function$;

-- Preserve the existing API surface: authenticated callers reach the guarded
-- admin wrapper, while anonymous callers cannot execute it.
REVOKE ALL ON FUNCTION public.admin_list_dispatch_proposals(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_dispatch_proposals(integer, integer) TO authenticated;

COMMIT;
