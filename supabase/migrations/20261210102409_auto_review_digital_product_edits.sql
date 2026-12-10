-- Alliance Colis V1 — renvoi automatique en revue après modification vendeur.
-- Une fiche complète repasse en pending_review; une fiche incomplète reste draft.

BEGIN;

CREATE OR REPLACE FUNCTION public.seller_update_digital_product(
  p_product_id uuid,
  p_expected_status text,
  p_name text,
  p_description text,
  p_price numeric,
  p_promotional_price numeric,
  p_is_free boolean,
  p_download_limit integer,
  p_post_purchase_instructions text,
  p_category_id uuid,
  p_cover_image_url text
)
RETURNS public.digital_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_product public.digital_products;
  v_result public.digital_products;
  v_next_status text;
  v_price numeric;
  v_promotional_price numeric;
  v_has_current_file boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'digital_product_auth_required';
  END IF;
  IF p_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_name)) < 2
     OR pg_catalog.length(pg_catalog.btrim(p_name)) > 180
     OR p_is_free IS NULL
     OR p_download_limit IS NULL OR p_download_limit < 1
     OR p_description IS NOT NULL AND pg_catalog.length(p_description) > 4000
     OR p_post_purchase_instructions IS NOT NULL AND pg_catalog.length(p_post_purchase_instructions) > 2000
     OR p_cover_image_url IS NOT NULL AND pg_catalog.length(p_cover_image_url) > 2048 THEN
    RAISE EXCEPTION 'digital_product_invalid_fields';
  END IF;

  IF p_is_free THEN
    v_price := 0;
    v_promotional_price := NULL;
  ELSE
    v_price := p_price;
    v_promotional_price := p_promotional_price;
    IF v_price IS NULL OR v_price <= 0 OR v_price <> pg_catalog.trunc(v_price)
       OR v_promotional_price IS NOT NULL AND (
         v_promotional_price <= 0 OR v_promotional_price > v_price
         OR v_promotional_price <> pg_catalog.trunc(v_promotional_price)
       ) THEN
      RAISE EXCEPTION 'digital_product_invalid_price';
    END IF;
  END IF;

  IF p_category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.id = p_category_id AND c.active IS TRUE
  ) THEN
    RAISE EXCEPTION 'digital_product_category_inactive';
  END IF;

  SELECT product.* INTO v_product
  FROM public.digital_products product
  WHERE product.id = p_product_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'digital_product_not_found'; END IF;
  IF v_product.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'digital_product_status_conflict';
  END IF;
  IF v_product.status = 'pending_review' THEN
    RAISE EXCEPTION 'digital_product_review_in_progress';
  END IF;
  IF v_product.status NOT IN ('draft','rejected','published','hidden') THEN
    RAISE EXCEPTION 'digital_product_not_editable';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.shops s
    JOIN public.profiles profile ON profile.id = s.owner_id
    WHERE s.id = v_product.shop_id
      AND s.owner_id = (SELECT auth.uid())
      AND v_product.owner_id = (SELECT auth.uid())
      AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status)
      AND profile.is_active IS TRUE
      AND 'seller'::public.user_role = ANY(profile.roles)
  ) THEN
    RAISE EXCEPTION 'digital_product_seller_not_authorized';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.digital_product_files file_row
    WHERE file_row.product_id = p_product_id AND file_row.is_current IS TRUE
  ) INTO v_has_current_file;

  -- Une fiche complète est automatiquement renvoyée à l’administration.
  -- Une fiche sans fichier reste en brouillon afin que le vendeur puisse
  -- terminer son contenu avant la revue.
  v_next_status := CASE
    WHEN v_has_current_file THEN 'pending_review'
    ELSE 'draft'
  END;

  UPDATE public.digital_products product
  SET name = pg_catalog.btrim(p_name),
      description = NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), ''),
      price = v_price,
      promotional_price = v_promotional_price,
      is_free = p_is_free,
      download_limit = p_download_limit,
      post_purchase_instructions = NULLIF(pg_catalog.btrim(COALESCE(p_post_purchase_instructions, '')), ''),
      category_id = p_category_id,
      cover_image_url = NULLIF(pg_catalog.btrim(COALESCE(p_cover_image_url, '')), ''),
      status = v_next_status,
      updated_at = pg_catalog.now()
  WHERE product.id = p_product_id
  RETURNING product.* INTO v_result;

  IF v_next_status IS DISTINCT FROM v_product.status THEN
    INSERT INTO public.digital_product_status_audit(
      product_id, actor_id, previous_status, new_status, reason
    ) VALUES (
      p_product_id, (SELECT auth.uid()), v_product.status, v_next_status,
      CASE WHEN v_next_status = 'pending_review'
        THEN 'Modification vendeur enregistrée; fiche complète renvoyée automatiquement à la validation administrative.'
        ELSE 'Modification vendeur enregistrée; fichier livrable encore requis avant validation administrative.'
      END
    );
  END IF;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.seller_update_digital_product(uuid,text,text,text,numeric,numeric,boolean,integer,text,uuid,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_update_digital_product(uuid,text,text,text,numeric,numeric,boolean,integer,text,uuid,text)
  TO authenticated;

COMMIT;
