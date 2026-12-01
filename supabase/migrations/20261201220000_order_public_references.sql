BEGIN;

-- Les UUID restent les identifiants techniques internes. Cette référence courte
-- est l'identifiant public stable affiché aux clients et aux partenaires.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS public_reference text;

CREATE OR REPLACE FUNCTION public.generate_order_public_reference()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $function$
DECLARE
  v_reference text;
BEGIN
  LOOP
    v_reference := 'AC-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.md5(pg_catalog.gen_random_uuid()::text || pg_catalog.clock_timestamp()::text), 1, 5));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.orders WHERE public_reference = v_reference
    );
  END LOOP;
  RETURN v_reference;
END;
$function$;

-- Backfill déterministe par génération contrôlée : une référence ne change
-- jamais après attribution, même si la migration est rejouée.
DO $backfill$
DECLARE
  v_order record;
  v_reference text;
BEGIN
  FOR v_order IN
    SELECT id
    FROM public.orders
    WHERE public_reference IS NULL OR pg_catalog.btrim(public_reference) = ''
    ORDER BY created_at, id
  LOOP
    v_reference := public.generate_order_public_reference();
    UPDATE public.orders
    SET public_reference = v_reference
    WHERE id = v_order.id
      AND (public_reference IS NULL OR pg_catalog.btrim(public_reference) = '');
  END LOOP;
END;
$backfill$;

ALTER TABLE public.orders
  ALTER COLUMN public_reference SET DEFAULT public.generate_order_public_reference();

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_public_reference_format_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_public_reference_format_check
  CHECK (public_reference ~ '^AC-[0-9A-F]{5}$');

CREATE UNIQUE INDEX IF NOT EXISTS orders_public_reference_uidx
  ON public.orders (public_reference);

ALTER TABLE public.orders
  ALTER COLUMN public_reference SET NOT NULL;

CREATE OR REPLACE FUNCTION public.set_order_public_reference()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.public_reference IS NULL OR pg_catalog.btrim(NEW.public_reference) = '' THEN
    NEW.public_reference := public.generate_order_public_reference();
  ELSE
    NEW.public_reference := pg_catalog.upper(pg_catalog.btrim(NEW.public_reference));
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS orders_set_public_reference ON public.orders;
CREATE TRIGGER orders_set_public_reference
BEFORE INSERT ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.set_order_public_reference();

CREATE OR REPLACE FUNCTION public.prevent_order_public_reference_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF OLD.public_reference IS DISTINCT FROM NEW.public_reference THEN
    RAISE EXCEPTION 'order_public_reference_immutable';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS orders_public_reference_immutable ON public.orders;
CREATE TRIGGER orders_public_reference_immutable
BEFORE UPDATE OF public_reference ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.prevent_order_public_reference_change();

CREATE OR REPLACE FUNCTION public.find_my_order_ids_by_reference(p_reference text)
RETURNS TABLE(order_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_reference text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_reference, '')));
  v_is_public_reference boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  v_reference := pg_catalog.regexp_replace(v_reference, '[[:space:]]', '', 'g');
  v_is_public_reference := v_reference ~ '^AC-[0-9A-Z]{5}$';
  IF NOT v_is_public_reference THEN
    v_reference := pg_catalog.regexp_replace(v_reference, '^#', '');
    v_reference := pg_catalog.regexp_replace(v_reference, '[-[:space:]]', '', 'g');
    IF v_reference !~ '^(?:[0-9A-F]{8}|[0-9A-F]{32})$' THEN
      RAISE EXCEPTION 'invalid_order_reference';
    END IF;
  END IF;

  RETURN QUERY
  SELECT order_row.id
  FROM public.orders AS order_row
  WHERE order_row.customer_id = (SELECT auth.uid())
    AND (
      (v_is_public_reference AND order_row.public_reference = v_reference)
      OR (NOT v_is_public_reference AND pg_catalog.replace(order_row.id::text, '-', '') LIKE pg_catalog.lower(v_reference) || '%')
    )
  ORDER BY order_row.created_at DESC, order_row.id DESC
  LIMIT 2;
END;
$function$;

REVOKE ALL ON FUNCTION public.generate_order_public_reference() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_order_public_reference() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_order_public_reference_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.find_my_order_ids_by_reference(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_my_order_ids_by_reference(text) TO authenticated;

COMMIT;
