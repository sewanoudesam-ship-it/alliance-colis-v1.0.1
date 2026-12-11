BEGIN;

-- Édition numérique vendeur : empêcher les PATCH PostgREST libres de modifier
-- propriétaire, boutique ou état de modération. Les mutations passent par RPC.
REVOKE INSERT, UPDATE ON TABLE public.digital_products FROM PUBLIC, anon, authenticated;
GRANT INSERT (
  shop_id, owner_id, name, description, cover_image_url, category_id, price,
  download_limit, promotional_price, is_free, post_purchase_instructions,
  file_kind, status
) ON TABLE public.digital_products TO authenticated;

DROP POLICY IF EXISTS digital_products_owner_update ON public.digital_products;

-- Le formulaire vendeur expose déjà ces formats; la contrainte historique
-- limitait à tort l’enregistrement à sept valeurs.
ALTER TABLE public.digital_products
  DROP CONSTRAINT IF EXISTS digital_products_file_kind_check;
ALTER TABLE public.digital_products
  ADD CONSTRAINT digital_products_file_kind_check
  CHECK (file_kind IN ('pdf','epub','zip','document','image','audio','video','text','archive','other'));

-- Le générateur crée un aperçu de 2 à 5 pages; la contrainte historique
-- n’acceptait que deux pages.
ALTER TABLE public.digital_previews
  DROP CONSTRAINT IF EXISTS digital_previews_page_count_check;
ALTER TABLE public.digital_previews
  ADD CONSTRAINT digital_previews_page_count_check
  CHECK (page_count BETWEEN 2 AND 5);

-- Aligner Storage sur les MIME acceptés par les fonctions d’upload numérique.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'application/pdf',
  'application/epub+zip',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/jpeg', 'image/png', 'image/webp',
  'audio/mpeg', 'audio/wav', 'audio/x-wav',
  'video/mp4', 'text/plain'
]::text[]
WHERE id = 'digital-files';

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

  -- Les produits déjà publiés sont retirés de la vente pendant l’édition;
  -- le vendeur doit corriger le brouillon puis le soumettre à une nouvelle revue.
  v_next_status := CASE
    WHEN v_product.status IN ('published','hidden') THEN 'draft'
    ELSE v_product.status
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
      'Le vendeur a commencé une modification; nouvelle validation requise avant remise en vente.'
    );
  END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.seller_update_digital_product(uuid,text,text,text,numeric,numeric,boolean,integer,text,uuid,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_update_digital_product(uuid,text,text,text,numeric,numeric,boolean,integer,text,uuid,text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.seller_retire_digital_product_file(
  p_product_id uuid,
  p_file_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_product public.digital_products;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'digital_product_auth_required'; END IF;
  SELECT product.* INTO v_product
  FROM public.digital_products product
  WHERE product.id = p_product_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'digital_product_not_found'; END IF;
  IF v_product.owner_id <> (SELECT auth.uid()) OR NOT EXISTS (
    SELECT 1 FROM public.shops s
    JOIN public.profiles profile ON profile.id = s.owner_id
    WHERE s.id = v_product.shop_id
      AND s.owner_id = (SELECT auth.uid())
      AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status)
      AND profile.is_active IS TRUE
      AND 'seller'::public.user_role = ANY(profile.roles)
  ) THEN
    RAISE EXCEPTION 'digital_product_seller_not_authorized';
  END IF;
  IF v_product.status NOT IN ('draft','rejected') THEN
    RAISE EXCEPTION 'digital_product_not_editable';
  END IF;

  UPDATE public.digital_product_files file_row
  SET is_current = false, retired_at = pg_catalog.now()
  WHERE file_row.id = p_file_id
    AND file_row.product_id = p_product_id
    AND file_row.is_current IS TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'digital_file_not_current'; END IF;

  UPDATE public.digital_previews preview
  SET is_current = false, retired_at = pg_catalog.now()
  WHERE preview.product_id = p_product_id
    AND preview.source_file_id = p_file_id
    AND preview.is_current IS TRUE;

  UPDATE public.digital_products
  SET updated_at = pg_catalog.now()
  WHERE id = p_product_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.seller_retire_digital_product_file(uuid,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_retire_digital_product_file(uuid,uuid)
  TO authenticated;

-- Activation atomique du nouvel aperçu: un seul aperçu courant par produit,
-- sans laisser un ancien fichier présenté comme la version examinée.
CREATE OR REPLACE FUNCTION public.activate_digital_preview(
  p_product_id uuid,
  p_source_file_id uuid,
  p_file_path text,
  p_page_count smallint
)
RETURNS public.digital_previews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_preview public.digital_previews;
BEGIN
  IF p_product_id IS NULL OR p_source_file_id IS NULL
     OR p_page_count NOT BETWEEN 2 AND 5
     OR p_file_path IS NULL
     OR p_file_path !~ ('^' || p_product_id::text || '/[0-9a-f-]+/preview-pages-1-[2-5]\.pdf$') THEN
    RAISE EXCEPTION 'digital_preview_invalid';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.digital_product_files file_row
    WHERE file_row.id = p_source_file_id
      AND file_row.product_id = p_product_id
      AND file_row.is_current IS TRUE
      AND file_row.mime_type = 'application/pdf'
  ) THEN
    RAISE EXCEPTION 'digital_preview_source_unavailable';
  END IF;

  UPDATE public.digital_previews
  SET is_current = false, retired_at = pg_catalog.now()
  WHERE product_id = p_product_id AND is_current IS TRUE;

  INSERT INTO public.digital_previews(
    product_id, source_file_id, storage_bucket, file_path, page_count,
    mime_type, is_current
  ) VALUES (
    p_product_id, p_source_file_id, 'digital-previews', p_file_path,
    p_page_count, 'application/pdf', true
  ) RETURNING * INTO v_preview;
  RETURN v_preview;
END;
$$;
REVOKE ALL ON FUNCTION public.activate_digital_preview(uuid,uuid,text,smallint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_digital_preview(uuid,uuid,text,smallint)
  TO service_role;

-- Soumission humaine uniquement depuis un brouillon corrigé, avec vendeur actif,
-- boutique approuvée et contenu courant présent.
CREATE OR REPLACE FUNCTION public.submit_digital_product_for_review(p_product_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_product public.digital_products;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN false; END IF;
  SELECT product.* INTO v_product
  FROM public.digital_products product
  WHERE product.id = p_product_id
  FOR UPDATE;
  IF NOT FOUND OR v_product.owner_id <> (SELECT auth.uid())
     OR v_product.status NOT IN ('draft','rejected') THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.shops s
    JOIN public.profiles profile ON profile.id = s.owner_id
    WHERE s.id = v_product.shop_id
      AND s.owner_id = (SELECT auth.uid())
      AND s.status = 'approved'::public.shop_status
      AND profile.is_active IS TRUE
      AND 'seller'::public.user_role = ANY(profile.roles)
  ) THEN
    RETURN false;
  END IF;
  IF v_product.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.id = v_product.category_id AND c.active IS TRUE
  ) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.digital_product_files file_row
    WHERE file_row.product_id = p_product_id AND file_row.is_current IS TRUE
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.digital_products
  SET status = 'pending_review', updated_at = pg_catalog.now()
  WHERE id = p_product_id;
  INSERT INTO public.digital_product_status_audit(
    product_id, actor_id, previous_status, new_status, reason
  ) VALUES (
    p_product_id, (SELECT auth.uid()), v_product.status, 'pending_review',
    'Produit soumis par le vendeur pour validation humaine.'
  );
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_digital_product_for_review(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_digital_product_for_review(uuid)
  TO authenticated;

COMMIT;
