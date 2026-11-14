BEGIN;

CREATE OR REPLACE FUNCTION public.seller_update_shop_profile(
  p_shop_id uuid,
  p_name text,
  p_description text,
  p_phone text,
  p_address text
)
RETURNS public.shops
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  result public.shops;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_name)) < 2 OR pg_catalog.length(pg_catalog.btrim(p_name)) > 160 THEN
    RAISE EXCEPTION 'shop_name_invalid';
  END IF;
  IF p_description IS NOT NULL AND pg_catalog.length(p_description) > 5000 THEN RAISE EXCEPTION 'shop_description_too_long'; END IF;
  IF p_phone IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_phone)) > 40 THEN RAISE EXCEPTION 'shop_phone_too_long'; END IF;
  IF p_address IS NOT NULL AND pg_catalog.length(pg_catalog.btrim(p_address)) > 500 THEN RAISE EXCEPTION 'shop_address_too_long'; END IF;
  UPDATE public.shops s
  SET name = pg_catalog.btrim(p_name),
      description = NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), ''),
      phone = NULLIF(pg_catalog.btrim(COALESCE(p_phone, '')), ''),
      address = NULLIF(pg_catalog.btrim(COALESCE(p_address, '')), ''),
      updated_at = pg_catalog.now()
  WHERE s.id = p_shop_id AND s.owner_id = (SELECT auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'shop_owner_required'; END IF;
  SELECT s.* INTO result FROM public.shops s WHERE s.id = p_shop_id;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.seller_update_shop_profile(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_update_shop_profile(uuid, text, text, text, text) TO authenticated;

COMMIT;
