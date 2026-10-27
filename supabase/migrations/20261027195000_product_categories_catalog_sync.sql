-- Alliance Colis — synchronized product categories.
-- Non-destructive: preserves existing products, including legacy rows without category_id.

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS icon text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_categories_active_order
  ON public.categories (active, sort_order, name);

DROP POLICY IF EXISTS deny_unconfigured_api_access ON public.categories;
DROP POLICY IF EXISTS categories_select_active ON public.categories;
DROP POLICY IF EXISTS categories_admin_manage ON public.categories;

CREATE POLICY categories_select_active
  ON public.categories FOR SELECT TO public
  USING (active IS TRUE);

CREATE POLICY categories_admin_manage
  ON public.categories FOR ALL TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

INSERT INTO public.categories (id, name, slug, icon, active, sort_order)
VALUES
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000001', 'Électroménager', 'electromenager', '🏠', true, 10),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000002', 'Quincaillerie', 'quincaillerie', '🔧', true, 20),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000003', 'Vêtements / Chaussures', 'vetements-chaussures', '👕', true, 30),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000004', 'Restaurants / Fast Food', 'restaurants-fast-food', '🍔', true, 40),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000005', 'Boutiques / Supermarchés', 'boutiques-supermarches', '🛍️', true, 50),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000006', 'Légumes / Fruits', 'legumes-fruits', '🥬', true, 60),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000007', 'Poissonneries', 'poissonneries', '🐟', true, 70),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000008', 'Parfumeries', 'parfumeries', '💄', true, 80),
  ('4f6d0b4a-8b7d-4f8e-9e25-000000000009', 'Informatique / Téléphone / Accessoires', 'informatique-telephone-accessoires', '📱', true, 90)
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    icon = EXCLUDED.icon,
    active = EXCLUDED.active,
    sort_order = EXCLUDED.sort_order,
    updated_at = now();

DROP POLICY IF EXISTS seller_insert_product_draft ON public.products;
CREATE POLICY seller_insert_product_draft
  ON public.products FOR INSERT TO authenticated
  WITH CHECK (
    status = 'draft'::public.product_status
    AND category_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = products.category_id AND c.active IS TRUE
    )
    AND EXISTS (
      SELECT 1
      FROM public.shops s JOIN public.profiles p ON p.id = s.owner_id
      WHERE s.id = products.shop_id
        AND s.owner_id = (SELECT auth.uid())
        AND p.is_active IS TRUE
        AND 'seller'::public.user_role = ANY (p.roles)
        AND s.status = ANY (ARRAY['pending'::public.shop_status, 'approved'::public.shop_status])
    )
  );

CREATE OR REPLACE FUNCTION public.seller_update_product_with_category(
  p_product_id uuid,
  p_expected_status public.product_status,
  p_name text,
  p_description text,
  p_price numeric,
  p_image_url text,
  p_category_id uuid
)
RETURNS public.products
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  current_product public.products;
  result public.products;
  shop_owner uuid;
  seller_active boolean;
  next_status public.product_status;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'product_auth_required'; END IF;
  IF p_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_name)) < 2 OR pg_catalog.length(pg_catalog.btrim(p_name)) > 200 OR p_price IS NULL OR p_price <= 0 THEN
    RAISE EXCEPTION 'product_invalid_fields';
  END IF;
  IF p_category_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = p_category_id AND c.active IS TRUE) THEN
    RAISE EXCEPTION 'product_category_required_or_inactive';
  END IF;
  IF p_description IS NOT NULL AND pg_catalog.length(p_description) > 10000 THEN RAISE EXCEPTION 'product_description_too_long'; END IF;
  IF p_image_url IS NOT NULL AND pg_catalog.length(p_image_url) > 2048 THEN RAISE EXCEPTION 'product_image_url_too_long'; END IF;
  SELECT p.* INTO current_product FROM public.products p WHERE p.id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
  IF current_product.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'product_status_conflict'; END IF;
  IF current_product.status NOT IN ('draft'::public.product_status, 'rejected'::public.product_status, 'approved'::public.product_status, 'hidden'::public.product_status) THEN RAISE EXCEPTION 'product_not_editable'; END IF;
  SELECT s.owner_id, (pr.is_active IS TRUE AND 'seller'::public.user_role = ANY(pr.roles)) INTO shop_owner, seller_active
  FROM public.shops s JOIN public.profiles pr ON pr.id = s.owner_id
  WHERE s.id = current_product.shop_id AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status);
  IF NOT FOUND OR shop_owner <> (SELECT auth.uid()) OR seller_active IS NOT TRUE THEN RAISE EXCEPTION 'product_seller_not_authorized'; END IF;
  next_status := CASE WHEN current_product.status = 'approved'::public.product_status THEN 'pending'::public.product_status ELSE current_product.status END;
  UPDATE public.products p SET name=pg_catalog.btrim(p_name), description=COALESCE(p_description,p.description), price=p_price, image_url=COALESCE(p_image_url,p.image_url), category_id=p_category_id, status=next_status, updated_at=pg_catalog.now() WHERE p.id=p_product_id RETURNING p.* INTO result;
  IF next_status IS DISTINCT FROM current_product.status THEN
    INSERT INTO public.product_status_audit(product_id, actor_id, previous_status, new_status, reason) VALUES (p_product_id,(SELECT auth.uid()),current_product.status,next_status,'Seller edit resubmitted previously approved product for review');
  END IF;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.seller_update_product(uuid, public.product_status, text, text, numeric, text) FROM authenticated;
REVOKE ALL ON FUNCTION public.seller_update_product_with_category(uuid, public.product_status, text, text, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seller_update_product_with_category(uuid, public.product_status, text, text, numeric, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.seller_transition_product_status(p_product_id uuid, p_expected_status public.product_status, p_new_status public.product_status)
RETURNS public.products
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE current_product public.products; result public.products; shop_owner uuid; shop_current_status public.shop_status; seller_active boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'product_auth_required'; END IF;
  SELECT p.* INTO current_product FROM public.products p WHERE p.id=p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
  IF current_product.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'product_status_conflict'; END IF;
  SELECT s.owner_id,s.status,(pr.is_active IS TRUE AND 'seller'::public.user_role=ANY(pr.roles)) INTO shop_owner,shop_current_status,seller_active FROM public.shops s JOIN public.profiles pr ON pr.id=s.owner_id WHERE s.id=current_product.shop_id;
  IF NOT FOUND OR shop_owner <> (SELECT auth.uid()) OR seller_active IS NOT TRUE THEN RAISE EXCEPTION 'product_seller_not_authorized'; END IF;
  IF NOT (((current_product.status IN ('draft'::public.product_status,'rejected'::public.product_status)) AND p_new_status='pending'::public.product_status) OR (current_product.status='approved'::public.product_status AND p_new_status='hidden'::public.product_status) OR (current_product.status='hidden'::public.product_status AND p_new_status='approved'::public.product_status) OR (current_product.status <> 'deleted'::public.product_status AND p_new_status='deleted'::public.product_status)) THEN RAISE EXCEPTION 'product_transition_not_allowed'; END IF;
  IF p_new_status IN ('pending'::public.product_status,'approved'::public.product_status) AND (current_product.category_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id=current_product.category_id AND c.active IS TRUE)) THEN RAISE EXCEPTION 'product_category_required_or_inactive'; END IF;
  IF p_new_status <> 'deleted'::public.product_status AND shop_current_status <> 'approved'::public.shop_status THEN RAISE EXCEPTION 'shop_not_approved_for_product_transition'; END IF;
  UPDATE public.products p SET status=p_new_status,rejection_reason=CASE WHEN p_new_status='pending'::public.product_status THEN NULL ELSE p.rejection_reason END,updated_at=pg_catalog.now() WHERE p.id=p_product_id RETURNING p.* INTO result;
  INSERT INTO public.product_status_audit(product_id,actor_id,previous_status,new_status,reason) VALUES(p_product_id,(SELECT auth.uid()),current_product.status,p_new_status,NULL);
  RETURN result;
END;
$function$;
