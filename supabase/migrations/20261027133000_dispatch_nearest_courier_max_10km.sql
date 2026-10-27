-- Alliance Colis — Dispatch professionnel par disponibilité, précision et proximité.
--
-- Règles distinctes :
--   1. accuracy_m mesure la qualité de la position GPS en mètres.
--   2. is_online/is_available et l'absence de mission active déterminent la disponibilité.
--   3. v_distance mesure la distance coursier -> point de collecte.
--   4. Le dispatcher choisit le candidat disponible le plus proche dans un rayon de 10 km.
--
-- Le plafond de 10 km est une distance de dispatch, jamais une précision GPS.

CREATE OR REPLACE FUNCTION public.dispatch_next_courier(
  p_delivery_id uuid,
  p_offer_seconds integer DEFAULT 180
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_delivery public.deliveries%rowtype;
  v_pickup_lat double precision;
  v_pickup_lng double precision;
  v_courier_id uuid;
  v_distance numeric;
  v_offer_id uuid;
  v_expires timestamptz;
  v_max_dispatch_distance_km constant numeric := 10;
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

  SELECT candidate.courier_id, candidate.distance_km
  INTO v_courier_id, v_distance
  FROM (
    SELECT
      cp.courier_id,
      round((6371 * acos(least(1, greatest(-1,
        cos(radians(v_pickup_lat)) * cos(radians(cp.latitude)) *
        cos(radians(cp.longitude) - radians(v_pickup_lng)) +
        sin(radians(v_pickup_lat)) * sin(radians(cp.latitude))
      ))))::numeric, 3) AS distance_km,
      cp.last_seen_at
    FROM public.courier_presence cp
    JOIN public.profiles pr ON pr.id = cp.courier_id
    WHERE cp.is_online IS TRUE
      AND cp.is_available IS TRUE
      AND cp.latitude IS NOT NULL
      AND cp.longitude IS NOT NULL
      AND cp.last_seen_at >= now() - interval '2 minutes'
      -- accuracy_m remains a GPS quality field, not the dispatch radius.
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
  ) AS candidate
  WHERE candidate.distance_km <= v_max_dispatch_distance_km
  ORDER BY candidate.distance_km ASC, candidate.last_seen_at DESC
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
$$;

REVOKE ALL ON FUNCTION public.dispatch_next_courier(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_next_courier(uuid, integer) TO authenticated;
