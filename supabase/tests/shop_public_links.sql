-- Contrat de permissions post-migrations. À exécuter sur une base de test migrée.
-- Aucune donnée métier n’est lue ni modifiée.
DO $$
BEGIN
  IF NOT has_function_privilege('anon', 'public.check_shop_public_slug(text)', 'EXECUTE') THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'security test failed: anon must not check owner slug availability';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.check_shop_public_slug(text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.set_shop_public_slug(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_shop_public_link(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: authenticated owner RPC contract is incomplete';
  END IF;

  IF NOT has_function_privilege('anon', 'public.get_public_shop_by_slug(text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_public_shop_by_slug(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: public storefront RPC must be readable by anon and authenticated';
  END IF;

  IF has_function_privilege('anon', 'public.set_shop_public_slug(uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_shop_public_link(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: anon must not manage owner links';
  END IF;

  IF has_table_privilege('anon', 'public.shop_public_slugs', 'SELECT')
     OR has_table_privilege('authenticated', 'public.shop_public_slugs', 'SELECT')
     OR has_table_privilege('anon', 'public.shop_reserved_slugs', 'SELECT')
     OR has_table_privilege('authenticated', 'public.shop_reserved_slugs', 'SELECT') THEN
    RAISE EXCEPTION 'security test failed: internal slug tables must not be directly readable';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid = 'public.shop_public_slugs'::regclass AND c.relrowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid = 'public.shop_reserved_slugs'::regclass AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'security test failed: slug tables require RLS';
  END IF;
END;
$$;
