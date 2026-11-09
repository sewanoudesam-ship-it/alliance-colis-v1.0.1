BEGIN;

CREATE OR REPLACE FUNCTION public.dispatch_next_courier(
  p_delivery_id uuid,
  p_offer_seconds integer DEFAULT 180
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_delivery public.deliveries%rowtype;
  v_pickup_lat double precision;
  v_pickup_lng double precision;
  v_courier_id uuid;
  v_courier_name text;
  v_distance numeric;
  v_offer_id uuid;
  v_expires timestamptz;
BEGIN
  IF p_offer_seconds <> 180 THEN
    RAISE EXCEPTION 'dispatch_offer_duration_must_be_180_seconds';
  END IF;

  SELECT * INTO v_delivery
  FROM public.deliveries
  WHERE id = p_delivery_id
  FOR UPDATE;
  IF NOT FOUND OR v_delivery.status <> 'waiting'::public.delivery_status THEN
    RETURN false;
  END IF;

  UPDATE public.delivery_dispatch_offers
  SET status = 'expired', responded_at = coalesce(responded_at, now())
  WHERE delivery_id = p_delivery_id
    AND status = 'pending'
    AND expires_at <= now();

  IF EXISTS (
    SELECT 1 FROM public.delivery_dispatch_offers
    WHERE delivery_id = p_delivery_id AND status = 'pending' AND expires_at > now()
  ) THEN
    RETURN false;
  END IF;

  IF v_delivery.delivery_mode = 'L1' THEN
    SELECT w.latitude, w.longitude INTO v_pickup_lat, v_pickup_lng
    FROM public.warehouses w
    WHERE w.id = v_delivery.origin_warehouse_id AND w.active IS TRUE;
  ELSIF v_delivery.delivery_mode = 'L2' THEN
    v_pickup_lat := v_delivery.pickup_latitude;
    v_pickup_lng := v_delivery.pickup_longitude;
  ELSIF v_delivery.delivery_mode = 'L3' THEN
    SELECT s.shop_lat, s.shop_lng INTO v_pickup_lat, v_pickup_lng
    FROM public.shops s
    WHERE s.id = v_delivery.origin_shop_id;
  ELSE
    SELECT w.latitude, w.longitude INTO v_pickup_lat, v_pickup_lng
    FROM public.packages p
    JOIN public.warehouses w ON w.id = p.warehouse_id
    WHERE p.id = v_delivery.package_id AND w.active IS TRUE;
  END IF;

  IF v_pickup_lat IS NULL OR v_pickup_lng IS NULL THEN
    RETURN false;
  END IF;

  SELECT cp.courier_id, pr.full_name,
    round((6371 * acos(least(1, greatest(-1,
      cos(radians(v_pickup_lat)) * cos(radians(cp.latitude)) *
      cos(radians(cp.longitude) - radians(v_pickup_lng)) +
      sin(radians(v_pickup_lat)) * sin(radians(cp.latitude))
    ))))::numeric, 3)
  INTO v_courier_id, v_courier_name, v_distance
  FROM public.courier_presence cp
  JOIN public.profiles pr ON pr.id = cp.courier_id
  WHERE cp.is_online IS TRUE
    AND cp.is_available IS TRUE
    AND cp.latitude IS NOT NULL AND cp.longitude IS NOT NULL
    AND cp.last_seen_at >= now() - interval '2 minutes'
    AND coalesce(cp.accuracy_m, 10000) <= 10000
    AND pr.is_active IS TRUE
    AND 'courier'::public.user_role = ANY(pr.roles)
    AND NOT EXISTS (
      SELECT 1 FROM public.deliveries busy
      WHERE busy.courier_id = cp.courier_id
        AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_dispatch_offers previous
      WHERE previous.delivery_id = p_delivery_id
        AND previous.courier_id = cp.courier_id
        AND previous.status IN ('pending', 'accepted', 'rejected', 'expired')
    )
  ORDER BY v_distance ASC, cp.last_seen_at DESC
  LIMIT 1;

  IF v_courier_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_courier_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.deliveries busy
    WHERE busy.courier_id = v_courier_id
      AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  ) THEN
    RETURN false;
  END IF;

  v_expires := now() + interval '180 seconds';
  INSERT INTO public.delivery_dispatch_offers
    (delivery_id, courier_id, distance_km, expires_at)
  VALUES (p_delivery_id, v_courier_id, v_distance, v_expires)
  RETURNING id INTO v_offer_id;

  PERFORM public.create_notification(
    v_courier_id,
    'Nouvelle course disponible',
    format('Une course vous est proposée à %s km du point de collecte. Vous avez 3 minutes pour répondre.', to_char(v_distance, 'FM999990.00')),
    'delivery'::public.notification_type,
    'delivery',
    p_delivery_id
  );
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_dispatch_waiting_deliveries()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_delivery_id uuid;
  v_count integer := 0;
BEGIN
  FOR v_delivery_id IN
    SELECT d.id
    FROM public.deliveries d
    WHERE d.status = 'waiting'::public.delivery_status
    ORDER BY d.created_at ASC
    FOR UPDATE SKIP LOCKED
  LOOP
    IF public.dispatch_next_courier(v_delivery_id, 180) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.courier_update_presence(
  p_is_online boolean,
  p_is_available boolean DEFAULT false,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL,
  p_delivery_id uuid DEFAULT NULL
)
RETURNS public.courier_presence
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_presence public.courier_presence;
  v_effective_available boolean;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_user_id AND p.is_active IS TRUE
      AND 'courier'::public.user_role = ANY(p.roles)
  ) THEN RAISE EXCEPTION 'active courier role required'; END IF;

  IF p_is_online THEN
    IF p_latitude IS NULL OR p_longitude IS NULL THEN RAISE EXCEPTION 'gps_coordinates_required'; END IF;
    IF p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'invalid GPS coordinates'; END IF;
    IF p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN RAISE EXCEPTION 'gps_accuracy_required'; END IF;
    IF p_accuracy_m > 10000 THEN RAISE EXCEPTION 'gps_accuracy_insufficient'; END IF;
  END IF;

  IF p_delivery_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.deliveries d
    WHERE d.id = p_delivery_id AND d.courier_id = v_user_id
      AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  ) THEN RAISE EXCEPTION 'delivery is not assigned to the active courier'; END IF;

  v_effective_available := p_is_online AND p_is_available AND NOT EXISTS (
    SELECT 1 FROM public.deliveries d
    WHERE d.courier_id = v_user_id
      AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  );

  INSERT INTO public.courier_presence (
    courier_id, is_online, is_available, latitude, longitude, accuracy_m,
    last_seen_at, updated_at
  ) VALUES (
    v_user_id, p_is_online, v_effective_available,
    CASE WHEN p_is_online THEN p_latitude ELSE NULL END,
    CASE WHEN p_is_online THEN p_longitude ELSE NULL END,
    CASE WHEN p_is_online THEN p_accuracy_m ELSE NULL END,
    now(), now()
  )
  ON CONFLICT (courier_id) DO UPDATE SET
    is_online = EXCLUDED.is_online,
    is_available = EXCLUDED.is_available,
    latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude,
    accuracy_m = EXCLUDED.accuracy_m,
    last_seen_at = EXCLUDED.last_seen_at,
    updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_presence;

  IF v_effective_available THEN
    PERFORM public.auto_dispatch_waiting_deliveries();
  END IF;

  RETURN v_presence;
END;
$function$;

COMMIT;
