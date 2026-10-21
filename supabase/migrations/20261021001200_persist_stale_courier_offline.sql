-- Alliance Colis V1 — matérialiser hors ligne toute présence expirée.
-- La lecture serveur ne doit pas seulement calculer l'état effectif : elle le persiste.

CREATE OR REPLACE FUNCTION public.courier_get_presence_state()
RETURNS TABLE (
  is_online boolean,
  is_available boolean,
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  last_seen_at timestamptz,
  is_stale boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  UPDATE public.courier_presence
  SET is_online = false,
      is_available = false,
      latitude = NULL,
      longitude = NULL,
      accuracy_m = NULL,
      updated_at = now()
  WHERE courier_id = v_user_id
    AND (last_seen_at IS NULL OR last_seen_at < now() - interval '2 minutes');

  RETURN QUERY
  SELECT cp.is_online,
         cp.is_available,
         cp.latitude,
         cp.longitude,
         cp.accuracy_m,
         cp.last_seen_at,
         cp.last_seen_at IS NULL OR cp.last_seen_at < now() - interval '2 minutes'
  FROM public.courier_presence cp
  WHERE cp.courier_id = v_user_id
  LIMIT 1;
END;
$$;
