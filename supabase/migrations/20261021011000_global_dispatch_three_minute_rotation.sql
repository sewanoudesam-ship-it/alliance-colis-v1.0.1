-- Alliance Colis V1 — dispatch global par proximité, rotation de 3 minutes.
-- La précision GPS et la distance de recherche sont deux règles distinctes.
-- Aucun plafond de distance n'est appliqué : le candidat disponible le plus proche
-- est choisi parmi tous les coursiers éligibles.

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

  -- Une seule offre active à la fois pour une livraison.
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
    FROM public.packages p JOIN public.warehouses w ON w.id = p.warehouse_id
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
    -- La précision GPS n'est pas une distance maximale de dispatch.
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
$$;

CREATE OR REPLACE FUNCTION public.auto_dispatch_waiting_deliveries()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
$$;

-- Le premier candidat est proposé dès la création de la livraison.
CREATE OR REPLACE FUNCTION public.trigger_auto_dispatch_new_delivery()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status = 'waiting'::public.delivery_status THEN
    PERFORM public.dispatch_next_courier(NEW.id, 180);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_dispatch_next_courier(p_delivery_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN public.dispatch_next_courier(p_delivery_id, 180);
END;
$$;

DROP TRIGGER IF EXISTS deliveries_auto_dispatch_new ON public.deliveries;
CREATE TRIGGER deliveries_auto_dispatch_new
AFTER INSERT ON public.deliveries
FOR EACH ROW EXECUTE FUNCTION public.trigger_auto_dispatch_new_delivery();

-- Chaque minute : expiration des offres échues puis proposition au coursier suivant.
DO $$
DECLARE v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job
  WHERE jobname = 'alliance-auto-dispatch-waiting-deliveries' LIMIT 1;
  IF v_job_id IS NOT NULL THEN PERFORM cron.unschedule(v_job_id); END IF;
  PERFORM cron.schedule(
    'alliance-auto-dispatch-waiting-deliveries',
    '* * * * *',
    $cron$SELECT public.auto_dispatch_waiting_deliveries();$cron$
  );
END;
$$;

-- L'administration dispose d'un état serveur unique pour le tableau de sélection.
CREATE OR REPLACE FUNCTION public.admin_list_courier_assignment_options()
RETURNS TABLE (
  courier_id uuid,
  courier_name text,
  is_online boolean,
  is_available boolean,
  is_busy boolean,
  has_recent_gps boolean,
  last_seen_at timestamptz,
  accuracy_m double precision,
  active_delivery_id uuid,
  assignable boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT p.id, p.full_name,
    coalesce(cp.is_online, false),
    coalesce(cp.is_available, false),
    EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p.id AND d.status::text IN ('assigned','accepted','picked_up','in_progress')),
    coalesce(cp.last_seen_at >= now() - interval '2 minutes', false),
    cp.last_seen_at, cp.accuracy_m,
    (SELECT d.id FROM public.deliveries d WHERE d.courier_id = p.id AND d.status::text IN ('assigned','accepted','picked_up','in_progress') ORDER BY d.updated_at DESC LIMIT 1),
    coalesce(cp.is_online, false) AND coalesce(cp.is_available, false)
      AND cp.last_seen_at >= now() - interval '2 minutes'
      AND NOT EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p.id AND d.status::text IN ('assigned','accepted','picked_up','in_progress'))
  FROM public.profiles p
  LEFT JOIN public.courier_presence cp ON cp.courier_id = p.id
  WHERE p.is_active IS TRUE AND 'courier'::public.user_role = ANY(p.roles)
  ORDER BY assignable DESC, p.full_name;
END;
$$;

-- L'assignation manuelle respecte exactement la même disponibilité serveur.
CREATE OR REPLACE FUNCTION public.admin_assign_delivery_courier(p_delivery_id uuid, p_courier_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p JOIN public.courier_presence cp ON cp.courier_id = p.id
    WHERE p.id = p_courier_id AND p.is_active IS TRUE
      AND 'courier'::public.user_role = ANY(p.roles)
      AND cp.is_online IS TRUE AND cp.is_available IS TRUE
      AND cp.last_seen_at >= now() - interval '2 minutes'
      AND cp.latitude IS NOT NULL AND cp.longitude IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p_courier_id AND d.status::text IN ('assigned','accepted','picked_up','in_progress'))
  ) THEN RAISE EXCEPTION 'courier_not_available'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_courier_id::text, 0));
  UPDATE public.deliveries SET courier_id=p_courier_id, status='assigned'::public.delivery_status, updated_at=now()
  WHERE id=p_delivery_id AND status='waiting'::public.delivery_status;
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_not_assignable'; END IF;
  UPDATE public.courier_presence SET is_available=false, updated_at=now() WHERE courier_id=p_courier_id;
  PERFORM public.create_notification(p_courier_id, 'Nouvelle course assignée', 'Une course vous a été assignée par l’administration. Consultez votre espace coursier.', 'delivery'::public.notification_type, 'delivery', p_delivery_id);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_next_courier(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auto_dispatch_waiting_deliveries() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_courier_assignment_options() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_dispatch_next_courier(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_courier_assignment_options() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dispatch_next_courier(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_delivery_courier(uuid, uuid) TO authenticated;
