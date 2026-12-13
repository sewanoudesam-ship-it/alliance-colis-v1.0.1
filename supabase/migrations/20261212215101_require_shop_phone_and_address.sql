BEGIN;

CREATE OR REPLACE FUNCTION public.require_shop_phone_and_address()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NULLIF(pg_catalog.btrim(NEW.phone), '') IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'shops_phone_required',
      MESSAGE = 'shop_phone_required';
  END IF;
  IF NULLIF(pg_catalog.btrim(NEW.address), '') IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'shops_address_required',
      MESSAGE = 'shop_address_required';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS shops_require_contact_before_insert ON public.shops;
CREATE TRIGGER shops_require_contact_before_insert
BEFORE INSERT ON public.shops
FOR EACH ROW
EXECUTE FUNCTION public.require_shop_phone_and_address();

-- Les lignes historiques incomplètes restent éditables tant que le vendeur ne
-- touche pas à ces champs; toute création ou modification des coordonnées est gardée.
DROP TRIGGER IF EXISTS shops_require_contact_before_contact_update ON public.shops;
CREATE TRIGGER shops_require_contact_before_contact_update
BEFORE UPDATE OF phone, address ON public.shops
FOR EACH ROW
EXECUTE FUNCTION public.require_shop_phone_and_address();

COMMIT;
