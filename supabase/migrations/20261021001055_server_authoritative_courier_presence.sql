-- Alliance Colis V1 — présence coursier autoritaire côté serveur.
-- En ligne signifie désormais : GPS confirmé et précision <= 1000 m.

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
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_user_id AND p.is_active = true
      AND 'courier'::public.user_role = ANY(p.roles)
  ) THEN RAISE EXCEPTION 'active courier role required'; END IF;

  IF p_is_online THEN
    IF p_latitude IS NULL OR p_longitude IS NULL THEN
      RAISE EXCEPTION 'gps_coordinates_required';
    END IF;
    IF p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'invalid GPS coordinates';
    END IF;
    IF p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
      RAISE EXCEPTION 'gps_accuracy_required';
    END IF;
    IF p_accuracy_m > 1000 THEN
      RAISE EXCEPTION 'gps_accuracy_insufficient';
    END IF;
  END IF;

  IF p_delivery_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.deliveries d
    WHERE d.id = p_delivery_id AND d.courier_id = v_user_id
      AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'delivery is not assigned to the active courier';
  END IF;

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

  RETURN v_presence;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_get_presence_state()
RETURNS TABLE (
  is_online boolean,
  is_available boolean,
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  last_seen_at timestamptz,
  is_stale boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  RETURN QUERY
  SELECT
    cp.is_online AND cp.last_seen_at >= now() - interval '2 minutes' AS is_online,
    cp.is_online AND cp.is_available AND cp.last_seen_at >= now() - interval '2 minutes' AS is_available,
    CASE WHEN cp.last_seen_at >= now() - interval '2 minutes' THEN cp.latitude ELSE NULL END,
    CASE WHEN cp.last_seen_at >= now() - interval '2 minutes' THEN cp.longitude ELSE NULL END,
    CASE WHEN cp.last_seen_at >= now() - interval '2 minutes' THEN cp.accuracy_m ELSE NULL END,
    cp.last_seen_at,
    cp.last_seen_at IS NULL OR cp.last_seen_at < now() - interval '2 minutes'
  FROM public.courier_presence cp
  WHERE cp.courier_id = auth.uid()
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.courier_get_presence_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.courier_get_presence_state() TO authenticated;
