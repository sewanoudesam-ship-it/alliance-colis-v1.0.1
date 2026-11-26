CREATE OR REPLACE FUNCTION public.admin_courier_gps_locations()
RETURNS TABLE(
  courier_id uuid,
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  last_seen_at timestamptz,
  gps_fresh boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    cp.courier_id,
    cp.latitude,
    cp.longitude,
    cp.accuracy_m,
    cp.last_seen_at,
    (
      cp.is_online IS TRUE
      AND cp.latitude IS NOT NULL
      AND cp.longitude IS NOT NULL
      AND cp.last_seen_at IS NOT NULL
      AND cp.last_seen_at >= now() - interval '2 minutes'
    ) AS gps_fresh
  FROM public.courier_presence AS cp
  JOIN public.profiles AS p ON p.id = cp.courier_id
  WHERE public.is_admin_user()
    AND p.is_active IS TRUE
    AND 'courier'::public.user_role = ANY (p.roles)
  ORDER BY cp.last_seen_at DESC NULLS LAST
$function$;

REVOKE ALL ON FUNCTION public.admin_courier_gps_locations() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_courier_gps_locations() FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_courier_gps_locations() TO authenticated;
