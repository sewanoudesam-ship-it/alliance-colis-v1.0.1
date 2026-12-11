BEGIN;

-- Keep the existing transfer tables and QR workflow. Add only the offer deadline
-- needed for the same 180-second dispatch contract used by normal deliveries.
ALTER TABLE public.delivery_transfer_requests
  ADD COLUMN IF NOT EXISTS acceptance_expires_at timestamptz;

-- The offer screen consumes one bounded RPC. Normal offers retain their current
-- payload; an active transfer is exposed as an offer with its own transfer data.
CREATE OR REPLACE FUNCTION public.courier_list_dispatch_and_transfer_offers()
RETURNS TABLE(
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
  customer_rating_count integer,
  transfer_id uuid,
  transfer_reason_code text,
  transfer_description text,
  transfer_remaining_distance_km numeric,
  transfer_remaining_duration_seconds integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  RETURN QUERY
  SELECT o.id, d.id, o.offer_source, o.status, o.distance_km, o.offered_at,
    o.expires_at, clock_timestamp(), d.pickup_address, d.delivery_address,
    d.delivery_mode::text,
    coalesce(d.route_distance_km, dr.route_distance_km),
    coalesce(d.route_duration_seconds, dr.route_duration_seconds),
    coalesce(nullif(d.courier_amount, 0), nullif(dr.courier_amount, 0), split.courier_amount),
    (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
     FROM public.order_items oi
     WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)),
    coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')),
    NULL::numeric, 0::integer,
    NULL::uuid, NULL::text, NULL::text, NULL::numeric, NULL::integer
  FROM public.delivery_dispatch_offers o
  JOIN public.deliveries d ON d.id = o.delivery_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
  LEFT JOIN public.packages pkg ON pkg.id = d.package_id
  LEFT JOIN LATERAL public.calculate_delivery_fee_split(d.delivery_fee) split ON true
  WHERE o.courier_id = auth.uid() AND o.status = 'pending'
    AND o.expires_at > clock_timestamp() AND d.status::text = 'waiting'

  UNION ALL

  SELECT r.id, d.id, 'transfer'::text, 'pending'::text,
    (evt.details ->> 'distance_to_outgoing_km')::numeric,
    evt.created_at, r.acceptance_expires_at, clock_timestamp(),
    coalesce(d.pickup_address, dr.pickup_address),
    coalesce(d.delivery_address, dr.delivery_address),
    coalesce(d.delivery_mode, dr.delivery_mode)::text,
    coalesce(d.route_distance_km, dr.route_distance_km),
    coalesce(d.route_duration_seconds, dr.route_duration_seconds),
    coalesce(nullif(d.courier_amount, 0), nullif(dr.courier_amount, 0), split.courier_amount),
    (SELECT string_agg(format('%s × %s', nullif(btrim(oi.product_name), ''), oi.quantity), ', ' ORDER BY oi.created_at)
     FROM public.order_items oi
     WHERE oi.order_id = coalesce(d.order_id, dr.order_id, pkg.order_id)),
    coalesce(nullif(btrim(dr.instructions), ''), nullif(btrim(ord.notes), '')),
    NULL::numeric, 0::integer,
    r.id, r.reason_code, r.description,
    (evt.details ->> 'distance_to_client_km')::numeric,
    NULL::integer
  FROM public.delivery_transfer_requests r
  JOIN public.deliveries d ON d.id = r.delivery_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  LEFT JOIN public.orders ord ON ord.id = coalesce(d.order_id, dr.order_id)
  LEFT JOIN public.packages pkg ON pkg.id = d.package_id
  LEFT JOIN LATERAL public.calculate_delivery_fee_split(d.delivery_fee) split ON true
  LEFT JOIN LATERAL (
    SELECT e.details, e.created_at
    FROM public.delivery_transfer_events e
    WHERE e.transfer_id = r.id AND e.event_type = 'replacement_offered'
      AND e.details ->> 'candidate_id' = auth.uid()::text
    ORDER BY e.created_at DESC LIMIT 1
  ) evt ON true
  WHERE r.replacement_courier_id = auth.uid()
    AND r.status = 'awaiting_acceptance'
    AND r.acceptance_expires_at > clock_timestamp()
  ORDER BY 6 DESC;
END;
$function$;

-- Preserve the standard offer creator while excluding couriers already holding
-- an unexpired transfer offer. Both paths share the same per-courier advisory lock.
CREATE OR REPLACE FUNCTION public.create_delivery_dispatch_offer(
  p_delivery_id uuid,
  p_courier_id uuid,
  p_source text,
  p_offered_by uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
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
  SELECT d.* INTO v_delivery FROM public.deliveries d WHERE d.id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v_delivery.status::text <> 'waiting' THEN RETURN NULL; END IF;

  UPDATE public.delivery_dispatch_offers
  SET status = 'expired', responded_at = coalesce(responded_at, v_now),
      response_reason = coalesce(response_reason, 'offer_expired')
  WHERE delivery_id = p_delivery_id AND status = 'pending' AND expires_at <= v_now;

  IF p_source = 'automatic' AND EXISTS (
    SELECT 1 FROM public.delivery_dispatch_offers o
    WHERE o.delivery_id = p_delivery_id AND o.status = 'pending' AND o.expires_at > v_now
  ) THEN RETURN NULL; END IF;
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
      SELECT 1 FROM public.deliveries busy WHERE busy.courier_id = p_courier_id
        AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_dispatch_offers pending
      WHERE pending.courier_id = p_courier_id AND pending.status = 'pending'
        AND pending.delivery_id <> p_delivery_id AND pending.expires_at > v_now
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_transfer_requests pending
      WHERE pending.replacement_courier_id = p_courier_id
        AND (
          pending.status = 'designated_waiting_handoff'
          OR (pending.status = 'awaiting_acceptance' AND pending.acceptance_expires_at > v_now)
        )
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
    p_courier_id, 'Nouvelle mission à accepter',
    format('Une mission vous est proposée à %s km du point de collecte. Répondez avant son échéance.', to_char(v_distance, 'FM999990.00')),
    'delivery'::public.notification_type, 'dispatch_offer', v_offer_id, 'professional'
  );
  RETURN v_offer_id;
END;
$function$;

-- Candidate rotation is based on the outgoing courier's captured position, not
-- the original pickup. Each courier can receive at most one transfer offer.
CREATE OR REPLACE FUNCTION public.dispatch_next_delivery_transfer_courier(p_transfer_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v public.delivery_transfer_requests%rowtype;
  d public.deliveries%rowtype;
  source_lat double precision;
  source_lng double precision;
  v_candidate record;
  v_now timestamptz := clock_timestamp();
  -- Transfer offers have a fixed 180-second response window, regardless of
  -- the configurable timeout used for standard delivery dispatch.
  v_offer_seconds integer := 180;
BEGIN
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.status NOT IN ('approved_searching', 'pending_review') THEN RETURN false; END IF;
  SELECT * INTO d FROM public.deliveries WHERE id = v.delivery_id FOR UPDATE;
  IF NOT FOUND OR d.status::text NOT IN ('assigned', 'accepted', 'picked_up', 'in_progress') THEN RETURN false; END IF;

  SELECT coalesce(v.requested_latitude, cp.latitude),
         coalesce(v.requested_longitude, cp.longitude)
    INTO source_lat, source_lng
  FROM (SELECT 1) seed
  LEFT JOIN public.courier_presence cp ON cp.courier_id = v.current_courier_id;
  IF source_lat IS NULL OR source_lng IS NULL THEN RETURN false; END IF;

  FOR v_candidate IN
    SELECT cp.courier_id,
      round((6371 * acos(least(1, greatest(-1,
        cos(radians(source_lat)) * cos(radians(cp.latitude)) *
        cos(radians(cp.longitude) - radians(source_lng)) +
        sin(radians(source_lat)) * sin(radians(cp.latitude))
      ))))::numeric, 3) AS distance_to_outgoing_km,
      CASE WHEN d.delivery_latitude IS NOT NULL AND d.delivery_longitude IS NOT NULL THEN
        round((6371 * acos(least(1, greatest(-1,
          cos(radians(cp.latitude)) * cos(radians(d.delivery_latitude)) *
          cos(radians(d.delivery_longitude) - radians(cp.longitude)) +
          sin(radians(cp.latitude)) * sin(radians(d.delivery_latitude))
        ))))::numeric, 3)
      ELSE coalesce(d.route_distance_km, dr.route_distance_km) END AS distance_to_client_km
    FROM public.courier_presence cp
    JOIN public.profiles p ON p.id = cp.courier_id
    LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
    WHERE cp.courier_id <> v.current_courier_id
      AND p.is_active IS TRUE AND 'courier'::public.user_role = ANY(p.roles)
      AND cp.is_online IS TRUE AND cp.is_available IS TRUE
      AND cp.latitude IS NOT NULL AND cp.longitude IS NOT NULL
      AND cp.last_seen_at >= v_now - interval '2 minutes'
      AND coalesce(cp.accuracy_m, 10000) <= 10000
      AND NOT EXISTS (
        SELECT 1 FROM public.deliveries busy
        WHERE busy.courier_id = cp.courier_id
          AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.delivery_dispatch_offers pending
        WHERE pending.courier_id = cp.courier_id AND pending.status = 'pending'
          AND pending.expires_at > v_now
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.delivery_transfer_requests pending
        WHERE pending.replacement_courier_id = cp.courier_id
          AND pending.id <> v.id
          AND (
            pending.status = 'designated_waiting_handoff'
            OR (pending.status = 'awaiting_acceptance' AND pending.acceptance_expires_at > v_now)
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.delivery_transfer_events tried
        WHERE tried.transfer_id = v.id AND tried.event_type = 'replacement_offered'
          AND tried.details ->> 'candidate_id' = cp.courier_id::text
      )
    ORDER BY distance_to_outgoing_km ASC, cp.last_seen_at DESC
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_candidate.courier_id::text, 0));
    IF EXISTS (
      SELECT 1 FROM public.deliveries busy
      WHERE busy.courier_id = v_candidate.courier_id
        AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    ) OR EXISTS (
      SELECT 1 FROM public.delivery_dispatch_offers pending
      WHERE pending.courier_id = v_candidate.courier_id AND pending.status = 'pending'
        AND pending.expires_at > clock_timestamp()
    ) OR EXISTS (
      SELECT 1 FROM public.delivery_transfer_requests pending
      WHERE pending.replacement_courier_id = v_candidate.courier_id
        AND pending.id <> v.id
        AND (
          pending.status = 'designated_waiting_handoff'
          OR (pending.status = 'awaiting_acceptance' AND pending.acceptance_expires_at > clock_timestamp())
        )
    ) THEN
      CONTINUE;
    END IF;

    UPDATE public.delivery_transfer_requests
    SET replacement_courier_id = v_candidate.courier_id,
        status = 'awaiting_acceptance',
        decided_at = coalesce(decided_at, v_now),
        acceptance_expires_at = v_now + make_interval(secs => v_offer_seconds)
    WHERE id = v.id AND status IN ('approved_searching', 'pending_review');
    IF NOT FOUND THEN RETURN false; END IF;

    PERFORM public.delivery_transfer_event_append(
      v.id, v.delivery_id, 'replacement_offered', NULL, 'system',
      jsonb_build_object(
        'candidate_id', v_candidate.courier_id,
        'distance_to_outgoing_km', v_candidate.distance_to_outgoing_km,
        'distance_to_client_km', v_candidate.distance_to_client_km,
        'offer_seconds', v_offer_seconds
      )
    );

    -- Use the same notification type, reference and professional surface as a
    -- standard dispatch offer so existing push routing and deep-links are reused.
    INSERT INTO public.notifications(
      user_id, title, message, type, reference_type, reference_id, target_surface
    ) VALUES (
      v_candidate.courier_id,
      'Nouvelle mission à accepter',
      format('Transfert de course · %s. Distance vers le coursier sortant : %s km · distance restante estimée vers le client : %s km. Répondez sous %s secondes.',
        v.reason_code,
        to_char(v_candidate.distance_to_outgoing_km, 'FM999990.0'),
        coalesce(to_char(v_candidate.distance_to_client_km, 'FM999990.0'), 'non disponible'),
        v_offer_seconds
      ),
      'delivery'::public.notification_type,
      'dispatch_offer', v.id, 'professional'
    );
    RETURN true;
  END LOOP;
  RETURN false;
END;
$function$;

-- A new request immediately enters automatic search; admin approval is retained
-- only for legacy requests and exceptional supervision/recovery.
CREATE OR REPLACE FUNCTION public.courier_request_delivery_transfer(
  p_delivery_id uuid,
  p_reason_code text,
  p_description text DEFAULT NULL,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v public.deliveries%rowtype;
  v_id uuid;
  v_picked boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v FROM public.deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v.courier_id <> auth.uid() THEN RAISE EXCEPTION 'delivery_not_accessible'; END IF;
  IF v.status::text NOT IN ('assigned', 'accepted', 'picked_up', 'in_progress') THEN RAISE EXCEPTION 'delivery_not_transferable'; END IF;
  IF p_reason_code NOT IN (
    'motorcycle_breakdown', 'car_breakdown', 'accident', 'health_issue',
    'flat_tire', 'mechanical_issue', 'dead_battery', 'out_of_fuel',
    'urgent_unavailability', 'major_delay', 'courier_unreachable',
    'inaccessible_area', 'security_issue', 'unsuitable_vehicle',
    'administrative_intervention', 'other'
  ) THEN RAISE EXCEPTION 'invalid_transfer_reason'; END IF;
  IF p_reason_code = 'other' AND nullif(btrim(p_description), '') IS NULL THEN RAISE EXCEPTION 'transfer_description_required'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.delivery_transfer_requests r
    WHERE r.delivery_id = p_delivery_id
      AND r.status IN ('pending_review', 'approved_searching', 'awaiting_acceptance', 'designated_waiting_handoff')
  ) THEN RAISE EXCEPTION 'transfer_already_open'; END IF;

  v_picked := v.status::text IN ('picked_up', 'in_progress');
  INSERT INTO public.delivery_transfer_requests(
    delivery_id, requested_by, current_courier_id, reason_code, description,
    package_picked_up, status, requested_latitude, requested_longitude, requested_accuracy_m
  ) VALUES (
    p_delivery_id, auth.uid(), auth.uid(), p_reason_code, nullif(btrim(p_description), ''),
    v_picked, 'approved_searching', p_latitude, p_longitude, p_accuracy_m
  ) RETURNING id INTO v_id;

  PERFORM public.delivery_transfer_event_append(
    v_id, p_delivery_id, 'request_created', auth.uid(), 'courier',
    jsonb_build_object('reason_code', p_reason_code, 'package_picked_up', v_picked),
    p_latitude, p_longitude, p_accuracy_m
  );
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  SELECT p.id, 'Transfert en recherche automatique',
         'Le système recherche le coursier disponible le plus proche. Aucune approbation préalable n’est requise.',
         'system'::public.notification_type, 'delivery_transfer', v_id, 'professional'
  FROM public.profiles p WHERE p.is_active AND 'admin'::public.user_role = ANY(p.roles);

  PERFORM public.dispatch_next_delivery_transfer_courier(v_id);
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.courier_accept_delivery_transfer(p_transfer_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v public.delivery_transfer_requests%rowtype;
  d public.deliveries%rowtype;
  token_value text;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.replacement_courier_id <> auth.uid() OR v.status <> 'awaiting_acceptance' THEN
    RAISE EXCEPTION 'transfer_acceptance_not_allowed';
  END IF;
  IF v.acceptance_expires_at IS NULL OR v.acceptance_expires_at <= v_now THEN
    UPDATE public.delivery_transfer_requests
       SET replacement_courier_id = NULL, status = 'approved_searching', acceptance_expires_at = NULL
     WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
    PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id,
      'replacement_acceptance_expired', NULL, 'system', jsonb_build_object('candidate_id', auth.uid()));
    PERFORM public.dispatch_next_delivery_transfer_courier(p_transfer_id);
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.deliveries busy WHERE busy.courier_id = auth.uid()
      AND busy.id <> v.delivery_id AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
  ) THEN
    UPDATE public.delivery_transfer_requests SET replacement_courier_id = NULL,
      status = 'approved_searching', acceptance_expires_at = NULL
      WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
    PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id,
      'replacement_declined', auth.uid(), 'courier', jsonb_build_object('reason', 'courier_already_has_active_delivery'));
    PERFORM public.dispatch_next_delivery_transfer_courier(p_transfer_id);
    RETURN false;
  END IF;

  SELECT * INTO d FROM public.deliveries WHERE id = v.delivery_id FOR UPDATE;
  IF NOT FOUND OR d.courier_id <> v.current_courier_id THEN RAISE EXCEPTION 'delivery_assignment_conflict'; END IF;
  IF v.package_picked_up THEN
    UPDATE public.delivery_transfer_requests
       SET status = 'designated_waiting_handoff', acceptance_expires_at = NULL
     WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
    IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
    token_value := encode(extensions.gen_random_bytes(32), 'hex');
    INSERT INTO public.delivery_transfer_handoffs(transfer_id, token_hash, token_value)
    VALUES (p_transfer_id, encode(extensions.digest(token_value, 'sha256'), 'hex'), token_value)
    ON CONFLICT (transfer_id) DO NOTHING;
  ELSE
    UPDATE public.deliveries SET courier_id = auth.uid(), status = 'accepted'::public.delivery_status,
      accepted_at = coalesce(accepted_at, v_now), updated_at = v_now
     WHERE id = v.delivery_id AND courier_id = v.current_courier_id
       AND status::text IN ('assigned', 'accepted');
    IF NOT FOUND THEN RAISE EXCEPTION 'delivery_assignment_conflict'; END IF;
    UPDATE public.delivery_transfer_requests SET status = 'confirmed', confirmed_at = v_now,
      acceptance_expires_at = NULL
      WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
    IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  END IF;
  UPDATE public.courier_presence SET is_available = false, updated_at = v_now WHERE courier_id = auth.uid();

  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id,
    'replacement_accepted', auth.uid(), 'courier', jsonb_build_object('package_picked_up', v.package_picked_up));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  VALUES (v.current_courier_id, 'Transfert accepté',
    CASE WHEN v.package_picked_up THEN 'Le coursier remplaçant a accepté. La remise physique reste à confirmer par QR.'
         ELSE 'Le coursier remplaçant a accepté la course.' END,
    'system'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional');
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.courier_decline_delivery_transfer(p_transfer_id uuid, p_reason text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v public.delivery_transfer_requests%rowtype;
  v_reason text := coalesce(nullif(left(btrim(coalesce(p_reason, '')), 500), ''), 'refus sans motif précisé');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.replacement_courier_id <> auth.uid() OR v.status <> 'awaiting_acceptance' THEN
    RAISE EXCEPTION 'transfer_decline_not_allowed';
  END IF;
  UPDATE public.delivery_transfer_requests SET replacement_courier_id = NULL,
    status = 'approved_searching', acceptance_expires_at = NULL
    WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id,
    'replacement_declined', auth.uid(), 'courier', jsonb_build_object('reason', v_reason));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  SELECT p.id, 'Offre de transfert refusée', 'Un coursier a refusé l’offre : ' || v_reason,
    'system'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional'
  FROM public.profiles p WHERE p.is_active AND 'admin'::public.user_role = ANY(p.roles);
  PERFORM public.dispatch_next_delivery_transfer_courier(p_transfer_id);
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.courier_list_delivery_transfers()
RETURNS TABLE(
  id uuid, delivery_id uuid, status text, reason_code text, description text,
  package_picked_up boolean, requested_by uuid, current_courier_id uuid,
  replacement_courier_id uuid, created_at timestamptz, decided_at timestamptz,
  confirmed_at timestamptz, completed_at timestamptz, acceptance_expires_at timestamptz,
  current_courier_name text, current_courier_phone text,
  delivery_mode text, delivery_status text, pickup_address text,
  delivery_address text, pickup_latitude double precision,
  pickup_longitude double precision, delivery_latitude double precision,
  delivery_longitude double precision, route_distance_km numeric,
  route_duration_seconds integer, delivery_fee numeric, courier_amount numeric,
  pickup_contact_phone text, recipient_phone text, instructions text,
  requested_latitude double precision, requested_longitude double precision,
  handoff_location text, distance_to_outgoing_km numeric,
  distance_to_client_km numeric
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$
  SELECT r.id, r.delivery_id, r.status, r.reason_code, r.description,
         r.package_picked_up, r.requested_by, r.current_courier_id,
         r.replacement_courier_id, r.created_at, r.decided_at,
         r.confirmed_at, r.completed_at, r.acceptance_expires_at,
         cp.full_name, cp.phone, coalesce(d.delivery_mode, dr.delivery_mode)::text,
         d.status::text, coalesce(d.pickup_address, dr.pickup_address),
         coalesce(d.delivery_address, dr.delivery_address),
         coalesce(d.pickup_latitude, dr.pickup_latitude),
         coalesce(d.pickup_longitude, dr.pickup_longitude),
         coalesce(d.delivery_latitude, dr.delivery_latitude),
         coalesce(d.delivery_longitude, dr.delivery_longitude),
         coalesce(d.route_distance_km, dr.route_distance_km),
         coalesce(d.route_duration_seconds, dr.route_duration_seconds),
         coalesce(d.delivery_fee, dr.delivery_fee), d.courier_amount,
         dr.pickup_contact_phone, dr.recipient_phone, dr.instructions,
         r.requested_latitude, r.requested_longitude,
         CASE WHEN r.requested_latitude IS NOT NULL AND r.requested_longitude IS NOT NULL
              THEN concat(r.requested_latitude, ', ', r.requested_longitude) ELSE NULL END,
         (SELECT (e.details ->> 'distance_to_outgoing_km')::numeric
          FROM public.delivery_transfer_events e WHERE e.transfer_id = r.id
            AND e.event_type = 'replacement_offered'
            AND e.details ->> 'candidate_id' = r.replacement_courier_id::text
          ORDER BY e.created_at DESC LIMIT 1),
         (SELECT (e.details ->> 'distance_to_client_km')::numeric
          FROM public.delivery_transfer_events e WHERE e.transfer_id = r.id
            AND e.event_type = 'replacement_offered'
            AND e.details ->> 'candidate_id' = r.replacement_courier_id::text
          ORDER BY e.created_at DESC LIMIT 1)
  FROM public.delivery_transfer_requests r
  JOIN public.deliveries d ON d.id = r.delivery_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  JOIN public.profiles cp ON cp.id = r.current_courier_id
  WHERE auth.uid() IS NOT NULL
    AND (r.current_courier_id = auth.uid() OR r.replacement_courier_id = auth.uid())
  ORDER BY r.created_at DESC
  LIMIT 100;
$function$;

CREATE OR REPLACE FUNCTION public.process_due_delivery_transfer_acceptances()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v record;
  n integer := 0;
BEGIN
  FOR v IN
    SELECT id, delivery_id, replacement_courier_id
    FROM public.delivery_transfer_requests
    WHERE status = 'awaiting_acceptance'
      AND acceptance_expires_at IS NOT NULL
      AND acceptance_expires_at <= clock_timestamp()
    ORDER BY acceptance_expires_at
    LIMIT 100
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.delivery_transfer_requests SET replacement_courier_id = NULL,
      status = 'approved_searching', acceptance_expires_at = NULL
      WHERE id = v.id AND status = 'awaiting_acceptance';
    IF FOUND THEN
      PERFORM public.delivery_transfer_event_append(v.id, v.delivery_id,
        'replacement_acceptance_expired', NULL, 'system', jsonb_build_object('candidate_id', v.replacement_courier_id));
      PERFORM public.dispatch_next_delivery_transfer_courier(v.id);
      n := n + 1;
    END IF;
  END LOOP;

  -- Retry requests that had no eligible courier/GPS, and resume after an expired
  -- or declined offer. A missing position does not erase the transfer request.
  FOR v IN
    SELECT id FROM public.delivery_transfer_requests
    WHERE status = 'approved_searching' AND replacement_courier_id IS NULL
    ORDER BY created_at
    LIMIT 100
    FOR UPDATE SKIP LOCKED
  LOOP
    IF public.dispatch_next_delivery_transfer_courier(v.id) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END;
$function$;

-- A replacement who accepted a transfer with a picked-up package is reserved
-- until the existing two-party QR handoff completes. Do not let the heartbeat
-- path advertise that courier as available during this interval.
CREATE OR REPLACE FUNCTION public.courier_update_presence(
  p_is_online boolean,
  p_is_available boolean DEFAULT false,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL,
  p_delivery_id uuid DEFAULT NULL
)
RETURNS public.courier_presence
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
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
  v_effective_available := p_is_online AND p_is_available
    AND NOT EXISTS (
      SELECT 1 FROM public.deliveries d
      WHERE d.courier_id = v_user_id
        AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_transfer_requests r
      WHERE r.replacement_courier_id = v_user_id
        AND r.status = 'designated_waiting_handoff'
    );
  INSERT INTO public.courier_presence (
    courier_id, is_online, is_available, latitude, longitude, accuracy_m,
    last_seen_at, updated_at
  ) VALUES (
    v_user_id, p_is_online, v_effective_available,
    CASE WHEN p_is_online THEN p_latitude ELSE NULL END,
    CASE WHEN p_is_online THEN p_longitude ELSE NULL END,
    CASE WHEN p_is_online THEN p_accuracy_m ELSE NULL END, now(), now()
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
  IF v_effective_available THEN PERFORM public.auto_dispatch_waiting_deliveries(); END IF;
  RETURN v_presence;
END;
$function$;

REVOKE ALL ON FUNCTION public.courier_list_dispatch_and_transfer_offers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_list_dispatch_and_transfer_offers() TO authenticated;
REVOKE ALL ON FUNCTION public.dispatch_next_delivery_transfer_courier(uuid), public.process_due_delivery_transfer_acceptances() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_next_delivery_transfer_courier(uuid), public.process_due_delivery_transfer_acceptances() TO service_role;
REVOKE ALL ON FUNCTION public.courier_request_delivery_transfer(uuid,text,text,double precision,double precision,double precision), public.courier_accept_delivery_transfer(uuid), public.courier_decline_delivery_transfer(uuid,text), public.courier_list_delivery_transfers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_request_delivery_transfer(uuid,text,text,double precision,double precision,double precision), public.courier_accept_delivery_transfer(uuid), public.courier_decline_delivery_transfer(uuid,text), public.courier_list_delivery_transfers() TO authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('delivery_transfer_acceptance_rotation');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule('delivery_transfer_acceptance_rotation', '* * * * *', 'SELECT public.process_due_delivery_transfer_acceptances();');

COMMIT;
