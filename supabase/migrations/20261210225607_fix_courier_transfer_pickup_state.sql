BEGIN;

-- Le schéma deliveries ne contient pas picked_up_at. La récupération est
-- exclusivement déterminée par les états métier picked_up / in_progress.
-- Cette migration versionne la correction déjà appliquée en production tout en
-- conservant les contrôles, l'audit et la notification des administrateurs.
CREATE OR REPLACE FUNCTION public.courier_request_delivery_transfer(
  p_delivery_id uuid,
  p_reason_code text,
  p_description text DEFAULT NULL,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v public.deliveries%rowtype;
  transfer_id uuid;
  package_picked_up boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  SELECT * INTO v
  FROM public.deliveries
  WHERE id = p_delivery_id
  FOR UPDATE;

  IF NOT FOUND OR v.courier_id <> auth.uid() THEN
    RAISE EXCEPTION 'delivery_not_accessible';
  END IF;

  IF v.status::text NOT IN ('assigned', 'accepted', 'picked_up', 'in_progress') THEN
    RAISE EXCEPTION 'delivery_not_transferable';
  END IF;

  IF p_reason_code NOT IN (
    'motorcycle_breakdown', 'car_breakdown', 'accident', 'health_issue',
    'flat_tire', 'mechanical_issue', 'dead_battery', 'out_of_fuel',
    'urgent_unavailability', 'major_delay', 'courier_unreachable',
    'inaccessible_area', 'security_issue', 'unsuitable_vehicle',
    'administrative_intervention', 'other'
  ) THEN
    RAISE EXCEPTION 'invalid_transfer_reason';
  END IF;

  IF p_reason_code = 'other' AND NULLIF(btrim(p_description), '') IS NULL THEN
    RAISE EXCEPTION 'transfer_description_required';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.delivery_transfer_requests r
    WHERE r.delivery_id = p_delivery_id
      AND r.status IN (
        'pending_review', 'approved_searching', 'awaiting_acceptance',
        'designated_waiting_handoff'
      )
  ) THEN
    RAISE EXCEPTION 'transfer_already_open';
  END IF;

  package_picked_up := v.status::text IN ('picked_up', 'in_progress');

  INSERT INTO public.delivery_transfer_requests(
    delivery_id, requested_by, current_courier_id, reason_code, description,
    package_picked_up, requested_latitude, requested_longitude,
    requested_accuracy_m
  )
  VALUES (
    p_delivery_id, auth.uid(), auth.uid(), p_reason_code,
    NULLIF(btrim(p_description), ''), package_picked_up,
    p_latitude, p_longitude, p_accuracy_m
  )
  RETURNING id INTO transfer_id;

  PERFORM public.delivery_transfer_event_append(
    transfer_id, p_delivery_id, 'request_created', auth.uid(), 'courier',
    jsonb_build_object(
      'reason_code', p_reason_code,
      'package_picked_up', package_picked_up
    ),
    p_latitude, p_longitude, p_accuracy_m
  );

  INSERT INTO public.notifications(
    user_id, title, message, type, reference_type, reference_id
  )
  SELECT p.id,
    'Demande de transfert de course',
    'Une demande de transfert attend une décision administrative.',
    'system'::public.notification_type,
    'delivery_transfer',
    transfer_id
  FROM public.profiles p
  WHERE 'admin'::public.user_role = ANY(p.roles)
    AND p.is_active;

  RETURN transfer_id;
END;
$function$;

COMMIT;
