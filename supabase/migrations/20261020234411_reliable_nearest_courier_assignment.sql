-- Alliance Colis V1 — fiabilisation du dispatch et de l'assignation livreur.
-- Additif : conserve le parcours d'offres existant et ajoute une assignation admin directe.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'delivery_dispatch_offers'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.delivery_dispatch_offers;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END;
$$;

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
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_presence public.courier_presence;
  v_effective_available boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.is_active = true
      AND 'courier'::public.user_role = ANY(p.roles)
  ) THEN
    RAISE EXCEPTION 'active courier role required';
  END IF;
  IF p_is_online THEN
    IF p_latitude IS NULL OR p_longitude IS NULL THEN
      RAISE EXCEPTION 'coordinates are required while online';
    END IF;
    IF p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'invalid GPS coordinates';
    END IF;
    IF p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
      RAISE EXCEPTION 'valid GPS accuracy is required';
    END IF;
  END IF;
  IF p_delivery_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.deliveries d
    WHERE d.id = p_delivery_id
      AND d.courier_id = v_user_id
      AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'delivery is not assigned to the active courier';
  END IF;

  -- assigned is deliberately included: a courier must not be redispatched
  -- between admin assignment and the courier's operational acceptance.
  v_effective_available := p_is_online
    AND p_is_available
    AND NOT EXISTS (
      SELECT 1
      FROM public.deliveries d
      WHERE d.courier_id = v_user_id
        AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    );

  INSERT INTO public.courier_presence (
    courier_id, is_online, is_available, latitude, longitude,
    accuracy_m, last_seen_at, updated_at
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

  RETURN v_presence;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_assign_delivery_courier(
  p_delivery_id uuid,
  p_courier_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_courier_id
      AND 'courier'::public.user_role = ANY(roles)
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'courier_not_eligible';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_courier_id::text, 0));
  IF EXISTS (
    SELECT 1
    FROM public.deliveries
    WHERE courier_id = p_courier_id
      AND status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'courier_already_has_active_delivery';
  END IF;

  UPDATE public.deliveries
  SET courier_id = p_courier_id,
      status = 'assigned'::public.delivery_status,
      updated_at = now()
  WHERE id = p_delivery_id
    AND status = 'waiting'::public.delivery_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery_not_assignable';
  END IF;

  UPDATE public.courier_presence
  SET is_available = false,
      updated_at = now()
  WHERE courier_id = p_courier_id;

  PERFORM public.create_notification(
    p_courier_id,
    'Nouvelle course assignée',
    'Une course vous a été assignée par l’administration. Consultez votre espace coursier pour l’accepter.',
    'delivery'::public.notification_type,
    'delivery',
    p_delivery_id
  );
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_assign_nearest_courier(
  p_delivery_id uuid,
  p_max_distance_km numeric DEFAULT 25
)
RETURNS TABLE (
  delivery_id uuid,
  courier_id uuid,
  courier_name text,
  distance_km numeric,
  assigned_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_delivery public.deliveries%rowtype;
  v_pickup_lat double precision;
  v_pickup_lng double precision;
  v_courier_id uuid;
  v_courier_name text;
  v_distance numeric;
  v_assigned_at timestamptz;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_max_distance_km IS NULL OR p_max_distance_km <= 0 THEN
    RAISE EXCEPTION 'invalid_max_distance';
  END IF;

  SELECT * INTO v_delivery
  FROM public.deliveries
  WHERE id = p_delivery_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery_not_found';
  END IF;
  IF v_delivery.status <> 'waiting' THEN
    RAISE EXCEPTION 'delivery_not_waiting';
  END IF;

  IF v_delivery.delivery_mode = 'L1' THEN
    SELECT w.latitude, w.longitude
    INTO v_pickup_lat, v_pickup_lng
    FROM public.warehouses w
    WHERE w.id = v_delivery.origin_warehouse_id
      AND w.active = true
      AND w.latitude IS NOT NULL
      AND w.longitude IS NOT NULL;
  ELSIF v_delivery.delivery_mode = 'L2' THEN
    v_pickup_lat := v_delivery.pickup_latitude;
    v_pickup_lng := v_delivery.pickup_longitude;
  ELSIF v_delivery.delivery_mode = 'L3' THEN
    SELECT s.shop_lat, s.shop_lng
    INTO v_pickup_lat, v_pickup_lng
    FROM public.shops s
    WHERE s.id = v_delivery.origin_shop_id
      AND s.shop_lat IS NOT NULL
      AND s.shop_lng IS NOT NULL;
  ELSE
    SELECT w.latitude, w.longitude
    INTO v_pickup_lat, v_pickup_lng
    FROM public.packages p
    JOIN public.warehouses w ON w.id = p.warehouse_id
    WHERE p.id = v_delivery.package_id
      AND w.active = true
      AND w.latitude IS NOT NULL
      AND w.longitude IS NOT NULL;
    IF v_pickup_lat IS NOT NULL AND v_pickup_lng IS NOT NULL THEN
      UPDATE public.deliveries
      SET delivery_mode = 'L1',
          origin_warehouse_id = (
            SELECT p.warehouse_id FROM public.packages p WHERE p.id = v_delivery.package_id
          ),
          pickup_latitude = v_pickup_lat,
          pickup_longitude = v_pickup_lng,
          updated_at = now()
      WHERE id = v_delivery.id;
    ELSE
      SELECT s.shop_lat, s.shop_lng
      INTO v_pickup_lat, v_pickup_lng
      FROM public.order_items oi
      JOIN public.shops s ON s.id = oi.shop_id
      WHERE oi.order_id = v_delivery.order_id
        AND s.shop_lat IS NOT NULL
        AND s.shop_lng IS NOT NULL
      LIMIT 1;
    END IF;
  END IF;

  IF v_pickup_lat IS NULL OR v_pickup_lng IS NULL THEN
    RAISE EXCEPTION 'pickup_coordinates_missing';
  END IF;

  SELECT cp.courier_id,
         pr.full_name,
         round((6371 * acos(least(1, greatest(-1,
           cos(radians(v_pickup_lat)) * cos(radians(cp.latitude)) *
           cos(radians(cp.longitude) - radians(v_pickup_lng)) +
           sin(radians(v_pickup_lat)) * sin(radians(cp.latitude))
         ))))::numeric, 3)
  INTO v_courier_id, v_courier_name, v_distance
  FROM public.courier_presence cp
  JOIN public.profiles pr ON pr.id = cp.courier_id
  WHERE cp.is_online = true
    AND cp.is_available = true
    AND cp.latitude IS NOT NULL
    AND cp.longitude IS NOT NULL
    AND cp.last_seen_at >= now() - interval '2 minutes'
    AND coalesce(cp.accuracy_m, 9999) <= 1000
    AND pr.is_active = true
    AND 'courier'::public.user_role = ANY(pr.roles)
    AND NOT EXISTS (
      SELECT 1 FROM public.deliveries busy
      WHERE busy.courier_id = cp.courier_id
        AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_dispatch_offers pending
      WHERE pending.courier_id = cp.courier_id
        AND pending.status = 'pending'
        AND pending.expires_at > now()
    )
  ORDER BY 3 ASC, cp.last_seen_at DESC
  LIMIT 1;

  IF v_courier_id IS NULL OR v_distance > p_max_distance_km THEN
    RAISE EXCEPTION 'no_eligible_courier_nearby';
  END IF;

  -- Serialize concurrent assignments for the same courier, then re-check busy state.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_courier_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.deliveries busy
    WHERE busy.courier_id = v_courier_id
      AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'no_eligible_courier_nearby';
  END IF;

  UPDATE public.deliveries
  SET courier_id = v_courier_id,
      status = 'assigned'::public.delivery_status,
      updated_at = now()
  WHERE id = p_delivery_id
    AND status = 'waiting'::public.delivery_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery_not_assignable';
  END IF;
  UPDATE public.courier_presence
  SET is_available = false,
      updated_at = now()
  WHERE courier_id = v_courier_id;
  v_assigned_at := now();

  PERFORM public.create_notification(
    v_courier_id,
    'Nouvelle course assignée',
    format('Une course vous a été assignée par l’administration à %s km du point de collecte. Consultez votre espace coursier.', to_char(v_distance, 'FM999990.00')),
    'delivery'::public.notification_type,
    'delivery',
    p_delivery_id
  );

  RETURN QUERY SELECT p_delivery_id, v_courier_id, v_courier_name, v_distance, v_assigned_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_respond_dispatch_offer(
  p_offer_id uuid,
  p_accept boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_offer public.delivery_dispatch_offers%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;
  SELECT * INTO v_offer
  FROM public.delivery_dispatch_offers
  WHERE id = p_offer_id
    AND courier_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'dispatch_offer_not_accessible';
  END IF;
  IF v_offer.status <> 'pending' OR v_offer.expires_at <= now() THEN
    UPDATE public.delivery_dispatch_offers
    SET status = 'expired', responded_at = coalesce(responded_at, now())
    WHERE id = p_offer_id;
    RAISE EXCEPTION 'dispatch_offer_expired';
  END IF;
  IF p_accept AND EXISTS (
    SELECT 1 FROM public.deliveries
    WHERE courier_id = auth.uid()
      AND status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
      AND id <> v_offer.delivery_id
  ) THEN
    UPDATE public.delivery_dispatch_offers SET status = 'rejected', responded_at = now() WHERE id = p_offer_id;
    RAISE EXCEPTION 'courier_already_has_active_delivery';
  END IF;
  IF p_accept THEN
    UPDATE public.deliveries
    SET courier_id = auth.uid(), status = 'assigned', updated_at = now()
    WHERE id = v_offer.delivery_id
      AND status = 'waiting';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'delivery_not_assignable';
    END IF;
    UPDATE public.delivery_dispatch_offers SET status = 'accepted', responded_at = now() WHERE id = p_offer_id;
    UPDATE public.courier_presence SET is_available = false, updated_at = now() WHERE courier_id = auth.uid();
  ELSE
    UPDATE public.delivery_dispatch_offers SET status = 'rejected', responded_at = now() WHERE id = p_offer_id;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_assign_nearest_courier(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_nearest_courier(uuid, numeric) TO authenticated;
