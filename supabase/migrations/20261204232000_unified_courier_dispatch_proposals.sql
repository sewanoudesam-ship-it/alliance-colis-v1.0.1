BEGIN;

-- The existing 180-second behavior is preserved as the initial server setting.
-- Administrators can change it through the guarded RPC below (30–600 seconds).
INSERT INTO public.system_settings (key, value, description)
VALUES (
  'courier_dispatch_offer_seconds',
  jsonb_build_object('seconds', 180),
  'Durée, en secondes, d’une proposition de course au coursier.'
)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.delivery_dispatch_offers
  ADD COLUMN IF NOT EXISTS offer_source text NOT NULL DEFAULT 'automatic',
  ADD COLUMN IF NOT EXISTS offered_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS response_reason text,
  ADD COLUMN IF NOT EXISTS incident_id uuid REFERENCES public.delivery_incidents(id) ON DELETE SET NULL;

ALTER TABLE public.delivery_dispatch_offers
  DROP CONSTRAINT IF EXISTS delivery_dispatch_offers_source_check,
  ADD CONSTRAINT delivery_dispatch_offers_source_check
    CHECK (offer_source IN ('automatic', 'manual')),
  DROP CONSTRAINT IF EXISTS delivery_dispatch_offers_response_reason_length_check,
  ADD CONSTRAINT delivery_dispatch_offers_response_reason_length_check
    CHECK (response_reason IS NULL OR char_length(response_reason) <= 500);

-- Preserve all old offer rows; close duplicate active rows instead of deleting history.
UPDATE public.delivery_dispatch_offers
SET status = 'expired', responded_at = coalesce(responded_at, clock_timestamp()),
    response_reason = coalesce(response_reason, 'expired_before_unified_dispatch')
WHERE status = 'pending' AND expires_at <= clock_timestamp();

UPDATE public.delivery_dispatch_offers o
SET status = 'cancelled', responded_at = coalesce(o.responded_at, clock_timestamp()),
    response_reason = coalesce(o.response_reason, 'superseded_before_unified_dispatch')
WHERE o.status = 'pending'
  AND EXISTS (
    SELECT 1 FROM public.deliveries d
    WHERE d.id = o.delivery_id AND d.status::text <> 'waiting'
  );

WITH ranked AS (
  SELECT id,
         row_number() OVER (PARTITION BY delivery_id ORDER BY offered_at DESC, created_at DESC, id DESC) AS delivery_rank,
         row_number() OVER (PARTITION BY courier_id ORDER BY offered_at DESC, created_at DESC, id DESC) AS courier_rank
  FROM public.delivery_dispatch_offers
  WHERE status = 'pending' AND expires_at > clock_timestamp()
)
UPDATE public.delivery_dispatch_offers o
SET status = 'cancelled', responded_at = coalesce(o.responded_at, clock_timestamp()),
    response_reason = coalesce(o.response_reason, 'superseded_before_unified_dispatch')
FROM ranked r
WHERE r.id = o.id AND (r.delivery_rank > 1 OR r.courier_rank > 1);

CREATE UNIQUE INDEX IF NOT EXISTS delivery_dispatch_offers_one_pending_per_delivery_uidx
  ON public.delivery_dispatch_offers (delivery_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS delivery_dispatch_offers_one_pending_per_courier_uidx
  ON public.delivery_dispatch_offers (courier_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS delivery_dispatch_offers_history_idx
  ON public.delivery_dispatch_offers (delivery_id, created_at DESC);

-- A suspected parcel is a separate, auditable delivery incident. Other system
-- incidents keep their existing per-delivery/code/status uniqueness rule.
ALTER TABLE public.delivery_incidents
  DROP CONSTRAINT IF EXISTS delivery_incidents_code_check,
  ADD CONSTRAINT delivery_incidents_code_check CHECK (code IN (
    'missing_delivery_mode',
    'missing_origin_coordinates',
    'missing_destination_coordinates',
    'invalid_origin_coordinates',
    'invalid_destination_coordinates',
    'courier_position_invalid',
    'courier_position_stale',
    'route_provider_unavailable',
    'suspected_package'
  ));
DROP INDEX IF EXISTS public.delivery_incidents_delivery_code_status_uidx;
CREATE UNIQUE INDEX delivery_incidents_delivery_code_status_uidx
  ON public.delivery_incidents (delivery_id, code, status)
  WHERE code <> 'suspected_package';
CREATE INDEX IF NOT EXISTS delivery_incidents_suspected_package_idx
  ON public.delivery_incidents (delivery_id, created_at DESC)
  WHERE code = 'suspected_package';

CREATE OR REPLACE FUNCTION public.current_dispatch_offer_seconds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_seconds integer;
BEGIN
  SELECT (s.value ->> 'seconds')::integer INTO v_seconds
  FROM public.system_settings s
  WHERE s.key = 'courier_dispatch_offer_seconds';
  IF v_seconds IS NULL OR v_seconds < 30 OR v_seconds > 600 THEN
    RETURN 180;
  END IF;
  RETURN v_seconds;
EXCEPTION WHEN OTHERS THEN
  RETURN 180;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_dispatch_offer_seconds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN public.current_dispatch_offer_seconds();
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_dispatch_offer_seconds(p_seconds integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_seconds IS NULL OR p_seconds < 30 OR p_seconds > 600 THEN
    RAISE EXCEPTION 'dispatch_offer_seconds_out_of_range';
  END IF;
  INSERT INTO public.system_settings (key, value, description, updated_by, updated_at)
  VALUES (
    'courier_dispatch_offer_seconds',
    jsonb_build_object('seconds', p_seconds),
    'Durée, en secondes, d’une proposition de course au coursier.',
    auth.uid(), clock_timestamp()
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, description = EXCLUDED.description,
      updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  RETURN p_seconds;
END;
$function$;

CREATE OR REPLACE FUNCTION public.dispatch_pickup_coordinates(p_delivery_id uuid)
RETURNS TABLE (latitude double precision, longitude double precision)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_delivery public.deliveries%rowtype;
BEGIN
  SELECT d.* INTO v_delivery FROM public.deliveries d WHERE d.id = p_delivery_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_delivery.delivery_mode = 'L1' THEN
    RETURN QUERY SELECT w.latitude, w.longitude
    FROM public.warehouses w
    WHERE w.id = v_delivery.origin_warehouse_id AND w.active IS TRUE;
  ELSIF v_delivery.delivery_mode = 'L2' THEN
    RETURN QUERY SELECT v_delivery.pickup_latitude, v_delivery.pickup_longitude;
  ELSIF v_delivery.delivery_mode = 'L3' THEN
    RETURN QUERY SELECT s.shop_lat, s.shop_lng
    FROM public.shops s WHERE s.id = v_delivery.origin_shop_id;
  ELSIF v_delivery.package_id IS NOT NULL THEN
    RETURN QUERY SELECT w.latitude, w.longitude
    FROM public.packages p
    JOIN public.warehouses w ON w.id = p.warehouse_id
    WHERE p.id = v_delivery.package_id AND w.active IS TRUE;
  ELSE
    RETURN QUERY SELECT v_delivery.pickup_latitude, v_delivery.pickup_longitude;
  END IF;
END;
$function$;

-- One shared creation path is used by automatic dispatch and manual admin offers.
-- Lock order is always delivery row, then courier advisory lock.
CREATE OR REPLACE FUNCTION public.create_delivery_dispatch_offer(
  p_delivery_id uuid,
  p_courier_id uuid,
  p_source text,
  p_offered_by uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_delivery public.deliveries%rowtype;
  v_presence public.courier_presence%rowtype;
  v_point_lat double precision;
  v_point_lng double precision;
  v_distance numeric;
  v_offer_id uuid;
  v_seconds integer;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_source NOT IN ('automatic', 'manual') THEN RAISE EXCEPTION 'invalid_offer_source'; END IF;
  SELECT d.* INTO v_delivery
  FROM public.deliveries d WHERE d.id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v_delivery.status::text <> 'waiting' THEN RETURN NULL; END IF;

  UPDATE public.delivery_dispatch_offers
  SET status = 'expired', responded_at = coalesce(responded_at, v_now),
      response_reason = coalesce(response_reason, 'offer_expired')
  WHERE delivery_id = p_delivery_id AND status = 'pending' AND expires_at <= v_now;

  IF p_source = 'automatic' AND EXISTS (
    SELECT 1 FROM public.delivery_dispatch_offers o
    WHERE o.delivery_id = p_delivery_id AND o.status = 'pending' AND o.expires_at > v_now
  ) THEN RETURN NULL; END IF;

  -- A manual re-proposal explicitly replaces the previous active offer; the old
  -- row is retained as a cancelled history event.
  IF p_source = 'manual' THEN
    UPDATE public.delivery_dispatch_offers
    SET status = 'cancelled', responded_at = coalesce(responded_at, v_now),
        response_reason = coalesce(response_reason, 'replaced_by_admin')
    WHERE delivery_id = p_delivery_id AND status = 'pending';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_courier_id::text, 0));
  SELECT cp.* INTO v_presence
  FROM public.courier_presence cp
  JOIN public.profiles p ON p.id = cp.courier_id
  WHERE cp.courier_id = p_courier_id
    AND cp.is_online IS TRUE AND cp.is_available IS TRUE
    AND cp.last_seen_at >= v_now - interval '2 minutes'
    AND cp.latitude IS NOT NULL AND cp.longitude IS NOT NULL
    AND coalesce(cp.accuracy_m, 10000) <= 10000
    AND p.is_active IS TRUE AND 'courier'::public.user_role = ANY(p.roles)
    AND NOT EXISTS (
      SELECT 1 FROM public.deliveries busy
      WHERE busy.courier_id = p_courier_id
        AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_dispatch_offers pending
      WHERE pending.courier_id = p_courier_id AND pending.status = 'pending'
        AND pending.delivery_id <> p_delivery_id AND pending.expires_at > v_now
    );
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT point.latitude, point.longitude INTO v_point_lat, v_point_lng
  FROM public.dispatch_pickup_coordinates(p_delivery_id) point;
  IF v_point_lat IS NULL OR v_point_lng IS NULL THEN
    IF p_source = 'manual' THEN RAISE EXCEPTION 'pickup_coordinates_missing'; END IF;
    RETURN NULL;
  END IF;

  v_distance := round((6371 * acos(least(1, greatest(-1,
    cos(radians(v_point_lat)) * cos(radians(v_presence.latitude)) *
    cos(radians(v_presence.longitude) - radians(v_point_lng)) +
    sin(radians(v_point_lat)) * sin(radians(v_presence.latitude))
  ))))::numeric, 3);
  v_seconds := public.current_dispatch_offer_seconds();

  INSERT INTO public.delivery_dispatch_offers (
    delivery_id, courier_id, status, distance_km, offered_at, expires_at,
    offer_source, offered_by
  ) VALUES (
    p_delivery_id, p_courier_id, 'pending', v_distance, v_now,
    v_now + make_interval(secs => v_seconds), p_source, p_offered_by
  ) RETURNING id INTO v_offer_id;

  INSERT INTO public.notifications (
    user_id, title, message, type, reference_type, reference_id, target_surface
  ) VALUES (
    p_courier_id,
    'Nouvelle mission à accepter',
    format('Une mission vous est proposée à %s km du point de collecte. Répondez avant son échéance.', to_char(v_distance, 'FM999990.00')),
    'delivery'::public.notification_type,
    'dispatch_offer', v_offer_id, 'professional'
  );
  RETURN v_offer_id;
END;
$function$;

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
  v_point_lat double precision;
  v_point_lng double precision;
  v_candidate record;
  v_now timestamptz := clock_timestamp();
BEGIN
  -- p_offer_seconds is retained for existing internal callers only. The effective
  -- duration always comes from system_settings via current_dispatch_offer_seconds().
  PERFORM public.current_dispatch_offer_seconds();
  SELECT d.* INTO v_delivery FROM public.deliveries d
  WHERE d.id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v_delivery.status::text <> 'waiting' THEN RETURN false; END IF;

  UPDATE public.delivery_dispatch_offers
  SET status = 'expired', responded_at = coalesce(responded_at, v_now),
      response_reason = coalesce(response_reason, 'offer_expired')
  WHERE delivery_id = p_delivery_id AND status = 'pending' AND expires_at <= v_now;
  IF EXISTS (
    SELECT 1 FROM public.delivery_dispatch_offers o
    WHERE o.delivery_id = p_delivery_id AND o.status = 'pending' AND o.expires_at > v_now
  ) THEN RETURN false; END IF;

  SELECT point.latitude, point.longitude INTO v_point_lat, v_point_lng
  FROM public.dispatch_pickup_coordinates(p_delivery_id) point;
  IF v_point_lat IS NULL OR v_point_lng IS NULL THEN RETURN false; END IF;

  FOR v_candidate IN
    SELECT cp.courier_id,
      round((6371 * acos(least(1, greatest(-1,
        cos(radians(v_point_lat)) * cos(radians(cp.latitude)) *
        cos(radians(cp.longitude) - radians(v_point_lng)) +
        sin(radians(v_point_lat)) * sin(radians(cp.latitude))
      ))))::numeric, 3) AS distance_km
    FROM public.courier_presence cp
    JOIN public.profiles p ON p.id = cp.courier_id
    WHERE cp.is_online IS TRUE AND cp.is_available IS TRUE
      AND cp.latitude IS NOT NULL AND cp.longitude IS NOT NULL
      AND cp.last_seen_at >= v_now - interval '2 minutes'
      AND coalesce(cp.accuracy_m, 10000) <= 10000
      AND p.is_active IS TRUE AND 'courier'::public.user_role = ANY(p.roles)
      AND NOT EXISTS (
        SELECT 1 FROM public.deliveries busy
        WHERE busy.courier_id = cp.courier_id
          AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.delivery_dispatch_offers previous
        WHERE previous.delivery_id = p_delivery_id AND previous.courier_id = cp.courier_id
          AND previous.status IN ('pending', 'accepted', 'rejected', 'expired')
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.delivery_dispatch_offers pending
        WHERE pending.courier_id = cp.courier_id AND pending.status = 'pending'
          AND pending.expires_at > v_now
      )
    ORDER BY distance_km ASC, cp.last_seen_at DESC
  LOOP
    IF public.create_delivery_dispatch_offer(
      p_delivery_id, v_candidate.courier_id, 'automatic', NULL
    ) IS NOT NULL THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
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
    SELECT d.id FROM public.deliveries d
    WHERE d.status::text = 'waiting'
    ORDER BY d.created_at ASC
    FOR UPDATE SKIP LOCKED
  LOOP
    IF public.dispatch_next_courier(v_delivery_id, 180) THEN v_count := v_count + 1; END IF;
  END LOOP;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trigger_auto_dispatch_new_delivery()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.status::text = 'waiting' THEN PERFORM public.dispatch_next_courier(NEW.id, 180); END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_dispatch_next_courier(p_delivery_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN public.dispatch_next_courier(p_delivery_id, 180);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_assign_delivery_courier(
  p_delivery_id uuid,
  p_courier_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_offer_id uuid;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  v_offer_id := public.create_delivery_dispatch_offer(
    p_delivery_id, p_courier_id, 'manual', auth.uid()
  );
  IF v_offer_id IS NULL THEN RAISE EXCEPTION 'courier_not_available_or_delivery_not_assignable'; END IF;
  RETURN true;
END;
$function$;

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
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT p.id, p.full_name,
    coalesce(cp.is_online, false), coalesce(cp.is_available, false),
    EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p.id AND d.status::text IN ('assigned','accepted','picked_up','in_progress')),
    coalesce(cp.last_seen_at >= clock_timestamp() - interval '2 minutes', false),
    cp.last_seen_at, cp.accuracy_m,
    (SELECT d.id FROM public.deliveries d WHERE d.courier_id = p.id AND d.status::text IN ('assigned','accepted','picked_up','in_progress') ORDER BY d.updated_at DESC LIMIT 1),
    coalesce(cp.is_online, false) AND coalesce(cp.is_available, false)
      AND cp.last_seen_at >= clock_timestamp() - interval '2 minutes'
      AND cp.latitude IS NOT NULL AND cp.longitude IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p.id AND d.status::text IN ('assigned','accepted','picked_up','in_progress'))
      AND NOT EXISTS (SELECT 1 FROM public.delivery_dispatch_offers o WHERE o.courier_id = p.id AND o.status = 'pending' AND o.expires_at > clock_timestamp())
  FROM public.profiles p LEFT JOIN public.courier_presence cp ON cp.courier_id = p.id
  WHERE p.is_active IS TRUE AND 'courier'::public.user_role = ANY(p.roles)
  ORDER BY 10 DESC, p.full_name;
END;
$function$;

-- Persist expiration/refusal before returning. Do not RAISE after a state update:
-- PostgreSQL would roll the update back with the exception.
CREATE OR REPLACE FUNCTION public.process_courier_dispatch_offer_response(
  p_offer_id uuid,
  p_action text,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_offer public.delivery_dispatch_offers%rowtype;
  v_delivery public.deliveries%rowtype;
  v_incident_id uuid;
  v_now timestamptz;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_action NOT IN ('accept', 'reject', 'suspected_package') THEN RAISE EXCEPTION 'invalid_dispatch_offer_action'; END IF;

  SELECT o.* INTO v_offer FROM public.delivery_dispatch_offers o
  WHERE o.id = p_offer_id AND o.courier_id = v_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'dispatch_offer_not_accessible'; END IF;

  SELECT d.* INTO v_delivery FROM public.deliveries d
  WHERE d.id = v_offer.delivery_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
  SELECT o.* INTO v_offer FROM public.delivery_dispatch_offers o
  WHERE o.id = p_offer_id AND o.courier_id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'dispatch_offer_not_accessible'; END IF;
  IF v_offer.status <> 'pending' THEN RETURN false; END IF;

  v_now := clock_timestamp();
  IF v_offer.expires_at <= v_now THEN
    UPDATE public.delivery_dispatch_offers
    SET status = 'expired', responded_at = coalesce(responded_at, v_now),
        response_reason = coalesce(response_reason, 'offer_expired')
    WHERE id = p_offer_id;
    PERFORM public.dispatch_next_courier(v_offer.delivery_id, 180);
    RETURN false;
  END IF;
  IF v_delivery.status::text <> 'waiting' THEN
    UPDATE public.delivery_dispatch_offers
    SET status = 'cancelled', responded_at = coalesce(responded_at, v_now),
        response_reason = coalesce(response_reason, 'delivery_no_longer_waiting')
    WHERE id = p_offer_id;
    RETURN false;
  END IF;

  IF p_action = 'accept' THEN
    IF EXISTS (
      SELECT 1 FROM public.deliveries d WHERE d.courier_id = v_user_id
        AND d.id <> v_offer.delivery_id
        AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    ) THEN
      UPDATE public.delivery_dispatch_offers
      SET status = 'rejected', responded_at = v_now,
          response_reason = 'courier_already_has_active_delivery'
      WHERE id = p_offer_id;
      PERFORM public.dispatch_next_courier(v_offer.delivery_id, 180);
      RETURN false;
    END IF;
    UPDATE public.delivery_dispatch_offers
    SET status = 'accepted', responded_at = v_now, response_reason = NULL
    WHERE id = p_offer_id;
    UPDATE public.deliveries
    SET courier_id = v_user_id, status = 'accepted'::public.delivery_status,
        accepted_at = v_now, updated_at = v_now
    WHERE id = v_offer.delivery_id AND status::text = 'waiting';
    IF NOT FOUND THEN
      UPDATE public.delivery_dispatch_offers
      SET status = 'cancelled', response_reason = 'delivery_claimed_concurrently'
      WHERE id = p_offer_id;
      RETURN false;
    END IF;
    UPDATE public.courier_presence SET is_available = false, updated_at = v_now
    WHERE courier_id = v_user_id;
    UPDATE public.delivery_dispatch_offers
    SET status = 'cancelled', responded_at = coalesce(responded_at, v_now),
        response_reason = 'another_courier_accepted'
    WHERE delivery_id = v_offer.delivery_id AND id <> p_offer_id AND status = 'pending';
    RETURN true;
  END IF;

  UPDATE public.delivery_dispatch_offers
  SET status = 'rejected', responded_at = v_now,
      response_reason = CASE WHEN p_action = 'suspected_package'
        THEN coalesce(v_reason, 'suspected_package') ELSE v_reason END
  WHERE id = p_offer_id;

  IF p_action = 'suspected_package' THEN
    INSERT INTO public.delivery_incidents (
      delivery_id, code, severity, status, details
    ) VALUES (
      v_offer.delivery_id, 'suspected_package', 'blocking', 'open',
      jsonb_strip_nulls(jsonb_build_object(
        'offer_id', p_offer_id,
        'courier_id', v_user_id,
        'offer_source', v_offer.offer_source,
        'report', v_reason
      ))
    ) RETURNING id INTO v_incident_id;
    UPDATE public.delivery_dispatch_offers SET incident_id = v_incident_id WHERE id = p_offer_id;
  END IF;

  -- Decline makes the still-waiting delivery immediately eligible for the same
  -- automatic proposal engine; the refusing courier is excluded by history.
  PERFORM public.dispatch_next_courier(v_offer.delivery_id, 180);
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.courier_respond_dispatch_offer_with_reason(
  p_offer_id uuid,
  p_accept boolean,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.process_courier_dispatch_offer_response(
    p_offer_id, CASE WHEN p_accept THEN 'accept' ELSE 'reject' END, p_reason
  );
$function$;

CREATE OR REPLACE FUNCTION public.courier_respond_dispatch_offer(p_offer_id uuid, p_accept boolean)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.process_courier_dispatch_offer_response(
    p_offer_id, CASE WHEN p_accept THEN 'accept' ELSE 'reject' END, NULL
  );
$function$;

CREATE OR REPLACE FUNCTION public.courier_report_suspected_package(
  p_offer_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT public.process_courier_dispatch_offer_response(
    p_offer_id, 'suspected_package', p_reason
  );
$function$;

-- Courier-only detail RPC: no direct client reads of other couriers' missions,
-- customer phone numbers, order totals or private review comments.
CREATE OR REPLACE FUNCTION public.courier_list_dispatch_offer_details()
RETURNS TABLE (
  offer_id uuid,
  delivery_id uuid,
  offer_source text,
  status text,
  distance_km numeric,
  offered_at timestamptz,
  expires_at timestamptz,
  server_now timestamptz,
  pickup_address text,
  delivery_address text,
  delivery_mode text,
  route_distance_km numeric,
  route_duration_seconds integer,
  courier_amount numeric,
  package_description text,
  customer_instructions text,
  customer_rating numeric,
  customer_rating_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  RETURN QUERY
  SELECT o.id, d.id, o.offer_source, o.status, o.distance_km, o.offered_at,
    o.expires_at, clock_timestamp(), d.pickup_address, d.delivery_address,
    d.delivery_mode::text,
    coalesce(d.route_distance_km, dr.route_distance_km),
    coalesce(d.route_duration_seconds, dr.route_duration_seconds),
    coalesce(d.courier_amount, dr.courier_amount),
    (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
     FROM public.order_items oi
     WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)),
    coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')),
    NULL::numeric, 0::integer
  FROM public.delivery_dispatch_offers o
  JOIN public.deliveries d ON d.id = o.delivery_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
  LEFT JOIN public.packages pkg ON pkg.id = d.package_id
  WHERE o.courier_id = auth.uid() AND o.status = 'pending'
    AND o.expires_at > clock_timestamp() AND d.status::text = 'waiting'
  ORDER BY o.offered_at DESC;
END;
$function$;

-- Admin event feed: one row per offer (including prior refusals/expirations),
-- plus deliveries with no offer yet. The browser paginates with bounded reads.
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
  SELECT o.id, d.id, o.courier_id, p.full_name, o.status, o.offer_source,
    o.distance_km, o.offered_at, o.expires_at, o.responded_at, o.response_reason,
    o.incident_id, o.offered_by, d.status::text, d.delivery_mode::text,
    d.pickup_address, d.delivery_address,
    coalesce(d.route_distance_km, dr.route_distance_km),
    coalesce(d.route_duration_seconds, dr.route_duration_seconds),
    coalesce(d.courier_amount, dr.courier_amount),
    (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
     FROM public.order_items oi
     WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)),
    coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')),
    o.created_at, clock_timestamp()
  FROM public.delivery_dispatch_offers o
  JOIN public.deliveries d ON d.id = o.delivery_id
  LEFT JOIN public.profiles p ON p.id = o.courier_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
  LEFT JOIN public.packages pkg ON pkg.id = d.package_id
  WHERE d.status::text IN ('waiting','assigned','accepted','picked_up','in_progress','delivered','failed','cancelled')

  UNION ALL

  SELECT NULL::uuid, d.id, d.courier_id, p.full_name, NULL::text, NULL::text,
    NULL::numeric, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz,
    NULL::text, NULL::uuid, NULL::uuid, d.status::text, d.delivery_mode::text,
    d.pickup_address, d.delivery_address,
    coalesce(d.route_distance_km, dr.route_distance_km),
    coalesce(d.route_duration_seconds, dr.route_duration_seconds),
    coalesce(d.courier_amount, dr.courier_amount),
    (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
     FROM public.order_items oi
     WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)),
    coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')),
    d.created_at, clock_timestamp()
  FROM public.deliveries d
  LEFT JOIN public.profiles p ON p.id = d.courier_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
  LEFT JOIN public.packages pkg ON pkg.id = d.package_id
  WHERE d.status::text = 'waiting'
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_dispatch_offers o
      WHERE o.delivery_id = d.id AND o.status = 'pending' AND o.expires_at > clock_timestamp()
    )
  ORDER BY created_at DESC, delivery_id
  LIMIT greatest(1, least(coalesce(p_limit, 200), 500))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$function$;

-- Keep the existing nearest-courier admin RPC from bypassing the proposal flow.
-- It is not used by the current UI; authenticated callers now have the single
-- admin_dispatch_next_courier / admin_assign_delivery_courier proposal APIs.
REVOKE ALL ON FUNCTION public.admin_assign_nearest_courier(uuid, numeric) FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deliveries_auto_dispatch_new ON public.deliveries;
CREATE TRIGGER deliveries_auto_dispatch_new
AFTER INSERT ON public.deliveries
FOR EACH ROW EXECUTE FUNCTION public.trigger_auto_dispatch_new_delivery();

DO $block$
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
$block$;

REVOKE ALL ON FUNCTION public.current_dispatch_offer_seconds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispatch_pickup_coordinates(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_delivery_dispatch_offer(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispatch_next_courier(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auto_dispatch_waiting_deliveries() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trigger_auto_dispatch_new_delivery() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_courier_dispatch_offer_response(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_dispatch_offer_seconds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_dispatch_offer_seconds(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_dispatch_next_courier(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_assign_delivery_courier(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_courier_assignment_options() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.courier_respond_dispatch_offer_with_reason(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.courier_respond_dispatch_offer(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.courier_report_suspected_package(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.courier_list_dispatch_offer_details() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_dispatch_proposals(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_dispatch_offer_seconds() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_dispatch_offer_seconds(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dispatch_next_courier(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_delivery_courier(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_courier_assignment_options() TO authenticated;
GRANT EXECUTE ON FUNCTION public.courier_respond_dispatch_offer_with_reason(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.courier_respond_dispatch_offer(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.courier_report_suspected_package(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.courier_list_dispatch_offer_details() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_dispatch_proposals(integer, integer) TO authenticated;

COMMIT;
