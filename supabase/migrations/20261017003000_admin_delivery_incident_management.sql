BEGIN;

CREATE OR REPLACE FUNCTION public.admin_update_delivery_incident(
  p_incident_id uuid,
  p_status text,
  p_resolution_note text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_updated integer := 0;
  v_note text := NULLIF(btrim(p_resolution_note), '');
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  IF p_status NOT IN ('resolved', 'ignored_with_reason') THEN
    RAISE EXCEPTION 'invalid incident resolution status';
  END IF;

  IF p_status = 'ignored_with_reason' AND v_note IS NULL THEN
    RAISE EXCEPTION 'resolution note required';
  END IF;

  UPDATE public.delivery_incidents
  SET status = p_status,
      resolved_at = pg_catalog.now(),
      resolved_by = auth.uid(),
      resolution_note = v_note
  WHERE id = p_incident_id
    AND status = 'open';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_delivery_incident(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_delivery_incident(uuid, text, text) TO authenticated;

COMMIT;
