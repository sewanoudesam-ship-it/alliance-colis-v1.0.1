-- Le schéma production stocke la position dans courier_presence.
-- Ne jamais écrire dans deliveries.courier_lat/courier_lng : ces colonnes
-- n'existent pas dans le contrat actuel.

DO $$
DECLARE
  v_original text;
  v_sql text;
BEGIN
  SELECT replace(
    pg_get_functiondef(p.oid),
    $old$  IF p_delivery_id IS NOT NULL AND p_is_online THEN
    UPDATE public.deliveries
    SET courier_lat = p_latitude,
        courier_lng = p_longitude,
        courier_position_updated_at = now()
    WHERE id = p_delivery_id
      AND courier_id = v_user_id
      AND status::text IN ('accepted', 'picked_up', 'in_progress');
  END IF;

$old$,
    ''
  )
  INTO v_original
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'courier_update_presence'
    AND pg_get_function_identity_arguments(p.oid) = 'p_is_online boolean, p_is_available boolean, p_latitude double precision, p_longitude double precision, p_accuracy_m double precision, p_delivery_id uuid';
  IF v_original IS NULL THEN RAISE EXCEPTION 'courier_update_presence_not_found'; END IF;
  v_sql := replace(v_original,
    $old$  IF p_delivery_id IS NOT NULL AND p_is_online THEN
    UPDATE public.deliveries
    SET courier_lat = p_latitude,
        courier_lng = p_longitude,
        courier_position_updated_at = now()
    WHERE id = p_delivery_id
      AND courier_id = v_user_id
      AND status::text IN ('accepted', 'picked_up', 'in_progress');
  END IF;

$old$,
    ''
  );
  IF v_sql <> v_original THEN EXECUTE v_sql; END IF;
END;
$$;
