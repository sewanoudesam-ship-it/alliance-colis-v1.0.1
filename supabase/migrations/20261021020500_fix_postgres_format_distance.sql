-- PostgreSQL format() ne supporte que %s, %I et %L.
-- Les anciens %.2f provoquaient l'échec de la création de l'offre de course.
-- Cette migration conserve les fonctions live et remplace uniquement le rendu
-- de la distance par to_char(..., 'FM999990.00').

DO $$
DECLARE
  v_sql text;
BEGIN
  SELECT replace(
    pg_get_functiondef(p.oid),
    $old$format('Une course vous est proposée à %.2f km du point de collecte. Vous avez 3 minutes pour répondre.', v_distance)$old$,
    $new$format('Une course vous est proposée à %s km du point de collecte. Vous avez 3 minutes pour répondre.', to_char(v_distance, 'FM999990.00'))$new$
  )
  INTO v_sql
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'dispatch_next_courier'
    AND pg_get_function_identity_arguments(p.oid) = 'p_delivery_id uuid, p_offer_seconds integer';
  IF v_sql IS NULL THEN RAISE EXCEPTION 'dispatch_next_courier_not_found'; END IF;
  EXECUTE v_sql;

  SELECT replace(
    pg_get_functiondef(p.oid),
    $old$format('Une course vous a été assignée par l’administration à %.2f km du point de collecte. Consultez votre espace coursier.', v_distance)$old$,
    $new$format('Une course vous a été assignée par l’administration à %s km du point de collecte. Consultez votre espace coursier.', to_char(v_distance, 'FM999990.00'))$new$
  )
  INTO v_sql
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'admin_assign_nearest_courier'
    AND pg_get_function_identity_arguments(p.oid) = 'p_delivery_id uuid, p_max_distance_km numeric';
  IF v_sql IS NULL THEN RAISE EXCEPTION 'admin_assign_nearest_courier_not_found'; END IF;
  EXECUTE v_sql;
END;
$$;
