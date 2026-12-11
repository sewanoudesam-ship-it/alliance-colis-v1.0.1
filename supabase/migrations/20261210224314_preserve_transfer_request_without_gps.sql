BEGIN;

-- Une absence temporaire de coordonnées ne doit pas annuler toute la demande
-- de transfert. La requête reste en approved_searching pour revue/désignation
-- administrative; le dispatch automatique pourra être relancé dès qu'une
-- position exploitable sera disponible.
CREATE OR REPLACE FUNCTION public.dispatch_next_delivery_transfer_courier(p_transfer_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v public.delivery_transfer_requests%rowtype;
  d public.deliveries%rowtype;
  source_lat double precision;
  source_lng double precision;
  candidate uuid;
  candidate_distance numeric;
  client_distance numeric;
BEGIN
  SELECT * INTO v
  FROM public.delivery_transfer_requests
  WHERE id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND OR v.status NOT IN ('approved_searching', 'pending_review') THEN
    RETURN false;
  END IF;

  SELECT * INTO d
  FROM public.deliveries
  WHERE id = v.delivery_id;

  SELECT cp.latitude, cp.longitude
  INTO source_lat, source_lng
  FROM public.courier_presence cp
  WHERE cp.courier_id = v.current_courier_id;

  source_lat := COALESCE(source_lat, v.requested_latitude);
  source_lng := COALESCE(source_lng, v.requested_longitude);

  -- Ne pas lever d'exception ici : la fonction est appelée dans la transaction
  -- de création de la demande et cela ferait disparaître celle-ci. Sans GPS,
  -- l'administration conserve la demande en file approved_searching.
  IF source_lat IS NULL OR source_lng IS NULL THEN
    RETURN false;
  END IF;

  SELECT cp.courier_id,
         round((6371 * acos(least(1, greatest(-1,
           cos(radians(source_lat)) * cos(radians(cp.latitude)) *
           cos(radians(cp.longitude) - radians(source_lng)) +
           sin(radians(source_lat)) * sin(radians(cp.latitude))
         ))))::numeric, 3),
         round((6371 * acos(least(1, greatest(-1,
           cos(radians(cp.latitude)) * cos(radians(d.delivery_latitude)) *
           cos(radians(d.delivery_longitude) - radians(cp.longitude)) +
           sin(radians(cp.latitude)) * sin(radians(d.delivery_latitude))
         ))))::numeric, 3)
  INTO candidate, candidate_distance, client_distance
  FROM public.courier_presence cp
  JOIN public.profiles p ON p.id = cp.courier_id
  WHERE cp.courier_id <> v.current_courier_id
    AND p.is_active
    AND 'courier'::public.user_role = ANY(p.roles)
    AND cp.is_online IS TRUE
    AND cp.is_available IS TRUE
    AND cp.last_seen_at >= now() - interval '2 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.deliveries busy
      WHERE busy.courier_id = cp.courier_id
        AND busy.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.delivery_transfer_events e
      WHERE e.transfer_id = v.id
        AND e.event_type = 'replacement_declined'
        AND e.actor_id = cp.courier_id
    )
  ORDER BY 2 ASC, cp.last_seen_at DESC
  LIMIT 1;

  IF candidate IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.delivery_transfer_requests
  SET replacement_courier_id = candidate,
      status = 'awaiting_acceptance',
      decided_at = COALESCE(decided_at, now()),
      acceptance_expires_at = now() + make_interval(secs => public.current_dispatch_offer_seconds())
  WHERE id = p_transfer_id
    AND status IN ('approved_searching', 'pending_review');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transfer_concurrency_conflict';
  END IF;

  PERFORM public.delivery_transfer_event_append(
    p_transfer_id,
    v.delivery_id,
    'replacement_offered',
    NULL,
    'system',
    jsonb_build_object(
      'candidate_id', candidate,
      'distance_to_outgoing_km', candidate_distance,
      'distance_to_client_km', client_distance
    )
  );

  INSERT INTO public.notifications(
    user_id, title, message, type, reference_type, reference_id, target_surface
  )
  VALUES (
    candidate,
    'Transfert de course disponible',
    pg_catalog.format(
      'Vous êtes le coursier entrant le plus proche. %s km pour rejoindre le coursier sortant, puis %s km jusqu’au client. Consultez les détails et acceptez ou refusez.',
      candidate_distance,
      client_distance
    ),
    'system'::public.notification_type,
    'delivery_transfer',
    p_transfer_id,
    'professional'
  );

  RETURN true;
END;
$$;

COMMIT;
