BEGIN;

-- Identifiant public opaque pour les URL de partage. Il ne confère aucun accès
-- privilégié et n’expose pas l’UUID interne du produit.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS public_share_id text
  DEFAULT encode(extensions.gen_random_bytes(12), 'hex');

UPDATE public.products
SET public_share_id = encode(extensions.gen_random_bytes(12), 'hex')
WHERE public_share_id IS NULL OR btrim(public_share_id) = '';

ALTER TABLE public.products
  ALTER COLUMN public_share_id SET DEFAULT encode(extensions.gen_random_bytes(12), 'hex'),
  ALTER COLUMN public_share_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS products_public_share_id_uidx
  ON public.products (public_share_id);

CREATE OR REPLACE FUNCTION public.get_public_product_by_share_id(p_share_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN p.id IS NULL OR p.status::text <> 'approved' OR s.status::text <> 'approved'
      THEN jsonb_build_object('found', false)
    ELSE jsonb_build_object(
      'found', true,
      'product', jsonb_build_object(
        'id', p.id,
        'public_share_id', p.public_share_id,
        'name', p.name,
        'description', p.description,
        'price', p.price,
        'image_url', p.image_url,
        'stock_quantity', p.stock_quantity,
        'reserved_quantity', p.reserved_quantity,
        'shop_id', p.shop_id,
        'shop_name', s.name
      )
    )
  END
  FROM (SELECT 1) AS seed
  LEFT JOIN public.products AS p
    ON p.public_share_id = lower(btrim(COALESCE(p_share_id, '')))
  LEFT JOIN public.shops AS s ON s.id = p.shop_id;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_product_share_metadata()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'public_share_id', p.public_share_id,
        'name', p.name,
        'description', left(COALESCE(p.description, ''), 300),
        'price', p.price,
        'image_url', p.image_url,
        'shop_name', s.name,
        'available', GREATEST(0, COALESCE(p.stock_quantity, 0) - COALESCE(p.reserved_quantity, 0)) > 0
      ) ORDER BY p.created_at DESC, p.id
    ),
    '[]'::jsonb
  )
  FROM public.products AS p
  JOIN public.shops AS s ON s.id = p.shop_id
  WHERE p.status::text = 'approved'
    AND s.status::text = 'approved';
$function$;

REVOKE ALL ON FUNCTION public.get_public_product_by_share_id(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_product_by_share_id(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.get_public_product_share_metadata() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_product_share_metadata() TO anon, authenticated;

COMMENT ON COLUMN public.products.public_share_id IS
  'Opaque, non-authorizing public identifier used by canonical product-share URLs.';

COMMIT;
