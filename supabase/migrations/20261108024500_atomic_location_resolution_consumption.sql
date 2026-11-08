BEGIN;

-- Consomme un ou plusieurs points confirmés en une seule instruction atomique.
-- La fonction est appelée uniquement par les Edge Functions avec service_role.
CREATE OR REPLACE FUNCTION public.consume_location_resolutions(
  p_resolution_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_requested_count integer;
  v_consumed_count integer;
BEGIN
  IF p_resolution_ids IS NULL OR cardinality(p_resolution_ids) = 0 THEN
    RAISE EXCEPTION 'location_resolution_ids_required';
  END IF;

  SELECT count(DISTINCT resolution_id)::integer
  INTO v_requested_count
  FROM unnest(p_resolution_ids) AS input(resolution_id)
  WHERE resolution_id IS NOT NULL;

  IF v_requested_count <> cardinality(p_resolution_ids) THEN
    RAISE EXCEPTION 'location_resolution_ids_invalid';
  END IF;

  UPDATE public.location_resolutions AS lr
  SET consumed_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  WHERE lr.id = ANY(p_resolution_ids)
    AND lr.confirmed_at IS NOT NULL
    AND lr.consumed_at IS NULL
    AND lr.expires_at > pg_catalog.now();

  GET DIAGNOSTICS v_consumed_count = ROW_COUNT;
  RETURN v_consumed_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_location_resolutions(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_location_resolutions(uuid[]) TO service_role;

COMMENT ON FUNCTION public.consume_location_resolutions(uuid[]) IS
  'Consomme atomiquement les résolutions confirmées et non expirées utilisées par un devis serveur.';

CREATE OR REPLACE FUNCTION public.finalize_delivery_request_quote(
  p_request_id uuid,
  p_resolution_ids uuid[],
  p_pickup_location_source text,
  p_pickup_accuracy_m double precision,
  p_pickup_geocode_metadata jsonb,
  p_delivery_location_source text,
  p_delivery_accuracy_m double precision,
  p_delivery_geocode_metadata jsonb,
  p_route_distance_km numeric,
  p_route_duration_seconds integer,
  p_route_geometry jsonb,
  p_route_provider text,
  p_delivery_fee numeric,
  p_quoted_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_consumed_count integer;
  v_expected_count integer;
BEGIN
  IF p_request_id IS NULL OR p_resolution_ids IS NULL OR cardinality(p_resolution_ids) = 0 THEN
    RAISE EXCEPTION 'delivery_quote_inputs_required';
  END IF;

  SELECT count(DISTINCT resolution_id)::integer
  INTO v_expected_count
  FROM unnest(p_resolution_ids) AS input(resolution_id)
  WHERE resolution_id IS NOT NULL;
  IF v_expected_count <> cardinality(p_resolution_ids) THEN
    RAISE EXCEPTION 'location_resolution_ids_invalid';
  END IF;

  UPDATE public.location_resolutions AS lr
  SET consumed_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  WHERE lr.id = ANY(p_resolution_ids)
    AND lr.confirmed_at IS NOT NULL
    AND lr.consumed_at IS NULL
    AND lr.expires_at > pg_catalog.now();
  GET DIAGNOSTICS v_consumed_count = ROW_COUNT;
  IF v_consumed_count <> v_expected_count THEN
    RAISE EXCEPTION 'delivery_location_resolution_not_consumable';
  END IF;

  UPDATE public.delivery_requests
  SET pickup_location_source = p_pickup_location_source,
      pickup_accuracy_m = p_pickup_accuracy_m,
      pickup_geocode_metadata = p_pickup_geocode_metadata,
      delivery_location_source = p_delivery_location_source,
      delivery_accuracy_m = p_delivery_accuracy_m,
      delivery_geocode_metadata = p_delivery_geocode_metadata,
      route_distance_km = p_route_distance_km,
      route_duration_seconds = p_route_duration_seconds,
      route_geometry = p_route_geometry,
      route_provider = p_route_provider,
      route_calculated_at = p_quoted_at,
      delivery_fee = p_delivery_fee,
      quoted_at = p_quoted_at,
      status = 'quoted',
      updated_at = p_quoted_at
  WHERE id = p_request_id
    AND status IN ('draft', 'quoted');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery_request_state_changed';
  END IF;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.finalize_delivery_request_quote(uuid, uuid[], text, double precision, jsonb, text, double precision, jsonb, numeric, integer, jsonb, text, numeric, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_delivery_request_quote(uuid, uuid[], text, double precision, jsonb, text, double precision, jsonb, numeric, integer, jsonb, text, numeric, timestamptz) TO service_role;

COMMENT ON FUNCTION public.finalize_delivery_request_quote(uuid, uuid[], text, double precision, jsonb, text, double precision, jsonb, numeric, integer, jsonb, text, numeric, timestamptz) IS
  'Met à jour atomiquement un devis L2/L3 et consomme ses résolutions confirmées.';

COMMIT;
