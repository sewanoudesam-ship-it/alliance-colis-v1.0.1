BEGIN;

-- L’identifiant court visible dans l’app correspond aux 8 premiers caractères
-- hexadécimaux de l’UUID. La fonction ne renvoie que des IDs appartenant à auth.uid().
CREATE OR REPLACE FUNCTION public.find_my_order_ids_by_reference(p_reference text)
RETURNS TABLE(order_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_reference text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_reference, '')));
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  v_reference := pg_catalog.regexp_replace(v_reference, '^#', '');
  v_reference := pg_catalog.regexp_replace(v_reference, '[-[:space:]]', '', 'g');
  IF v_reference !~ '^(?:[0-9a-f]{8}|[0-9a-f]{32})$' THEN
    RAISE EXCEPTION 'invalid_order_reference';
  END IF;

  RETURN QUERY
  SELECT order_row.id
  FROM public.orders AS order_row
  WHERE order_row.customer_id = (SELECT auth.uid())
    AND pg_catalog.replace(order_row.id::text, '-', '') LIKE v_reference || '%'
  ORDER BY order_row.created_at DESC, order_row.id DESC
  LIMIT 2;
END;
$function$;

REVOKE ALL ON FUNCTION public.find_my_order_ids_by_reference(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_my_order_ids_by_reference(text) TO authenticated;

COMMIT;
