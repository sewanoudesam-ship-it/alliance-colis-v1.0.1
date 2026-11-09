BEGIN;

CREATE OR REPLACE FUNCTION public.nearest_local_points_of_interest(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_meters double precision DEFAULT 200,
  p_limit integer DEFAULT 1
)
RETURNS TABLE(
  id uuid,
  name text,
  locality text,
  neighborhood text,
  category text,
  latitude double precision,
  longitude double precision,
  source_provider text,
  source_id text,
  source_url text,
  distance_meters double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  WITH input AS (
    SELECT p_latitude AS latitude, p_longitude AS longitude,
      GREATEST(1, LEAST(COALESCE(p_radius_meters, 200), 1000)) AS radius_meters,
      GREATEST(1, LEAST(COALESCE(p_limit, 1), 5)) AS result_limit
  ), candidates AS (
    SELECT poi.*,
      6371000 * 2 * asin(sqrt(
        power(sin(radians(poi.latitude - input.latitude) / 2), 2)
        + cos(radians(input.latitude)) * cos(radians(poi.latitude))
        * power(sin(radians(poi.longitude - input.longitude) / 2), 2)
      )) AS distance_meters
    FROM public.points_of_interest AS poi
    CROSS JOIN input
    WHERE poi.active
      AND input.latitude BETWEEN -90 AND 90
      AND input.longitude BETWEEN -180 AND 180
      AND NOT (input.latitude = 0 AND input.longitude = 0)
  )
  SELECT candidates.id, candidates.name, candidates.locality, candidates.neighborhood,
    candidates.category, candidates.latitude, candidates.longitude,
    candidates.source_provider, candidates.source_id, candidates.source_url,
    candidates.distance_meters
  FROM candidates, input
  WHERE candidates.distance_meters <= input.radius_meters
  ORDER BY candidates.distance_meters ASC, candidates.name ASC
  LIMIT (SELECT result_limit FROM input);
$function$;

REVOKE ALL ON FUNCTION public.nearest_local_points_of_interest(double precision, double precision, double precision, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nearest_local_points_of_interest(double precision, double precision, double precision, integer) TO service_role;

COMMIT;
