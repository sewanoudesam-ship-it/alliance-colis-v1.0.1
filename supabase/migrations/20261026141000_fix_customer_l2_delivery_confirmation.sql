BEGIN;

CREATE OR REPLACE FUNCTION public.get_customer_delivery_by_request(p_request_id uuid)
RETURNS SETOF public.deliveries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.delivery_requests r
    WHERE r.id = p_request_id AND r.customer_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'delivery_request_not_accessible';
  END IF;
  RETURN QUERY
  SELECT d.*
  FROM public.deliveries d
  WHERE d.delivery_request_id = p_request_id
  ORDER BY d.created_at DESC
  LIMIT 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_customer_delivery_by_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_delivery_by_request(uuid) TO authenticated;

COMMIT;
