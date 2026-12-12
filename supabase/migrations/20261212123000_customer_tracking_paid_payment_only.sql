-- Customer tracking must never expose non-confirmed payment states.
-- Payment rows remain intact for reconciliation and administration.
BEGIN;

UPDATE public.order_share_tracking
   SET payment_status = NULL
 WHERE payment_status IS NOT NULL AND payment_status <> 'paid';

CREATE OR REPLACE FUNCTION public.refresh_order_share_tracking(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_order record; v_delivery record; v_items jsonb; v_payment_status text; v_share record;
BEGIN
  SELECT o.id, o.public_reference, o.status::text, o.created_at, o.delivery_address INTO v_order FROM public.orders o WHERE o.id=p_order_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('name',oi.product_name,'quantity',oi.quantity) ORDER BY oi.created_at,oi.id),'[]'::jsonb) INTO v_items FROM public.order_items oi WHERE oi.order_id=p_order_id;
  SELECT 'paid'::text INTO v_payment_status FROM public.payments p WHERE p.order_id=p_order_id AND p.status = 'paid' ORDER BY p.updated_at DESC,p.created_at DESC,p.id DESC LIMIT 1;
  SELECT d.status::text AS delivery_status, COALESCE(d.delivery_address,v_order.delivery_address) AS delivery_address, d.route_geometry, d.remaining_route_geometry, d.courier_id, d.route_distance_km, d.remaining_route_distance_m, d.remaining_route_duration_seconds, pr.full_name AS courier_name, pr.phone AS courier_phone, pr.avatar_url AS courier_avatar_url,
    CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress') AND cp.is_online IS TRUE AND cp.last_seen_at >= now()-interval '2 minutes' THEN cp.latitude END AS courier_lat,
    CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress') AND cp.is_online IS TRUE AND cp.last_seen_at >= now()-interval '2 minutes' THEN cp.longitude END AS courier_lng,
    CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress') AND cp.is_online IS TRUE AND cp.last_seen_at >= now()-interval '2 minutes' THEN cp.accuracy_m END AS courier_accuracy_m,
    CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress') AND cp.is_online IS TRUE AND cp.last_seen_at >= now()-interval '2 minutes' THEN cp.last_seen_at END AS courier_last_seen_at
    INTO v_delivery FROM public.deliveries d LEFT JOIN public.profiles pr ON pr.id=d.courier_id LEFT JOIN public.courier_presence cp ON cp.courier_id=d.courier_id WHERE d.order_id=p_order_id ORDER BY d.created_at DESC,d.id DESC LIMIT 1;
  FOR v_share IN SELECT s.id FROM public.order_share_links s WHERE s.order_id=p_order_id AND s.revoked_at IS NULL AND s.expires_at>now() LOOP
    INSERT INTO public.order_share_tracking (share_link_id,order_reference,order_status,payment_status,order_created_at,items,delivery_status,delivery_address,courier_name,courier_phone,courier_avatar_url,route_distance_km,remaining_route_distance_m,remaining_route_duration_seconds,route_geometry,remaining_route_geometry,courier_lat,courier_lng,courier_accuracy_m,courier_last_seen_at,updated_at)
    VALUES (v_share.id,COALESCE(v_order.public_reference,'Alliance Colis'),v_order.status,v_payment_status,v_order.created_at,v_items,v_delivery.delivery_status,v_delivery.delivery_address,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_name END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_phone END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_avatar_url END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.route_distance_km END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_distance_m END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_duration_seconds END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.route_geometry END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_geometry END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_lat END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_lng END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_accuracy_m END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_last_seen_at END,now())
    ON CONFLICT (share_link_id) DO UPDATE SET order_reference=EXCLUDED.order_reference,order_status=EXCLUDED.order_status,payment_status=EXCLUDED.payment_status,order_created_at=EXCLUDED.order_created_at,items=EXCLUDED.items,delivery_status=EXCLUDED.delivery_status,delivery_address=EXCLUDED.delivery_address,courier_name=EXCLUDED.courier_name,courier_phone=EXCLUDED.courier_phone,courier_avatar_url=EXCLUDED.courier_avatar_url,route_distance_km=EXCLUDED.route_distance_km,remaining_route_distance_m=EXCLUDED.remaining_route_distance_m,remaining_route_duration_seconds=EXCLUDED.remaining_route_duration_seconds,route_geometry=EXCLUDED.route_geometry,remaining_route_geometry=EXCLUDED.remaining_route_geometry,courier_lat=EXCLUDED.courier_lat,courier_lng=EXCLUDED.courier_lng,courier_accuracy_m=EXCLUDED.courier_accuracy_m,courier_last_seen_at=EXCLUDED.courier_last_seen_at,updated_at=now();
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_delivery_request_share_tracking(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  v_request record;
  v_delivery record;
  v_payment_status text;
  v_share record;
BEGIN
  SELECT r.id, r.delivery_mode, r.status::text AS request_status, r.created_at,
         r.pickup_address, r.delivery_address
    INTO v_request
    FROM public.delivery_requests r WHERE r.id = p_request_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT 'paid'::text INTO v_payment_status
    FROM public.payments p
   WHERE p.delivery_request_id = p_request_id AND p.status = 'paid'
   ORDER BY p.updated_at DESC, p.created_at DESC, p.id DESC LIMIT 1;

  SELECT d.status::text AS delivery_status, d.delivery_address, d.route_distance_km,
         d.remaining_route_distance_m, d.remaining_route_duration_seconds,
         d.route_geometry, d.remaining_route_geometry, d.courier_id,
         pr.full_name AS courier_name, pr.phone AS courier_phone, pr.avatar_url AS courier_avatar_url,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.latitude END AS courier_lat,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.longitude END AS courier_lng,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.accuracy_m END AS courier_accuracy_m,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.last_seen_at END AS courier_last_seen_at
    INTO v_delivery
    FROM public.deliveries d
    LEFT JOIN public.profiles pr ON pr.id = d.courier_id
    LEFT JOIN public.courier_presence cp ON cp.courier_id = d.courier_id
   WHERE d.delivery_request_id = p_request_id
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1;

  FOR v_share IN SELECT s.id FROM public.order_share_links s
   WHERE s.delivery_request_id = p_request_id AND s.revoked_at IS NULL AND s.expires_at > now()
  LOOP
    INSERT INTO public.order_share_tracking (
      share_link_id, order_reference, order_status, payment_status, order_created_at, items,
      delivery_mode, delivery_status, delivery_address, courier_name, courier_phone, courier_avatar_url,
      route_distance_km, remaining_route_distance_m, remaining_route_duration_seconds,
      route_geometry, remaining_route_geometry, courier_lat, courier_lng, courier_accuracy_m,
      courier_last_seen_at, updated_at
    ) VALUES (
      v_share.id, 'Course ' || v_request.delivery_mode || ' #' || upper(left(v_request.id::text, 8)),
      v_request.request_status, v_payment_status, v_request.created_at, '[]'::jsonb,
      v_request.delivery_mode, v_delivery.delivery_status, COALESCE(v_delivery.delivery_address, v_request.delivery_address),
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_name END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_phone END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_avatar_url END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.route_distance_km END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_distance_m END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_duration_seconds END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.route_geometry END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_geometry END,
      v_delivery.courier_lat, v_delivery.courier_lng, v_delivery.courier_accuracy_m,
      v_delivery.courier_last_seen_at, now()
    ) ON CONFLICT (share_link_id) DO UPDATE SET
      order_reference=EXCLUDED.order_reference, order_status=EXCLUDED.order_status,
      payment_status=EXCLUDED.payment_status, order_created_at=EXCLUDED.order_created_at,
      items=EXCLUDED.items, delivery_mode=EXCLUDED.delivery_mode, delivery_status=EXCLUDED.delivery_status,
      delivery_address=EXCLUDED.delivery_address, courier_name=EXCLUDED.courier_name,
      courier_phone=EXCLUDED.courier_phone, courier_avatar_url=EXCLUDED.courier_avatar_url,
      route_distance_km=EXCLUDED.route_distance_km, remaining_route_distance_m=EXCLUDED.remaining_route_distance_m,
      remaining_route_duration_seconds=EXCLUDED.remaining_route_duration_seconds,
      route_geometry=EXCLUDED.route_geometry, remaining_route_geometry=EXCLUDED.remaining_route_geometry,
      courier_lat=EXCLUDED.courier_lat, courier_lng=EXCLUDED.courier_lng,
      courier_accuracy_m=EXCLUDED.courier_accuracy_m, courier_last_seen_at=EXCLUDED.courier_last_seen_at,
      updated_at=now();
  END LOOP;
END;
$function$;

UPDATE public.order_share_tracking t
   SET payment_status = NULL
 WHERE t.payment_status IS NOT NULL AND t.payment_status <> 'paid';

COMMIT;
