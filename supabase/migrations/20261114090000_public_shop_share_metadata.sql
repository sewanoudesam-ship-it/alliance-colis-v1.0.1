-- Métadonnées publiques strictement nécessaires aux aperçus de partage des boutiques.
BEGIN;

CREATE OR REPLACE FUNCTION public.get_public_shop_share_metadata()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'slug', links.slug,
    'name', shops.name,
    'description', shops.description,
    'logo_url', shops.logo_url,
    'banner_url', shops.banner_url
  ) ORDER BY shops.name ASC), '[]'::jsonb)
  FROM public.shop_public_slugs links
  JOIN public.shops shops ON shops.id = links.shop_id
  WHERE links.is_current IS TRUE
    AND shops.status = 'approved';
$$;

REVOKE ALL ON FUNCTION public.get_public_shop_share_metadata() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_shop_share_metadata() TO anon, authenticated;

COMMIT;
