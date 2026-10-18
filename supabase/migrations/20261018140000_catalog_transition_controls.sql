-- Lot 5 — les données calculées et les décisions de statut ne sont pas
-- modifiables par PATCH direct depuis le navigateur.
-- Les opérations catalogues passent par des RPC compare-and-set auditées.
BEGIN;

CREATE TABLE IF NOT EXISTS public.product_status_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  actor_id uuid REFERENCES public.profiles(id),
  previous_status public.product_status NOT NULL,
  new_status public.product_status NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE public.product_status_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.product_status_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.product_status_audit TO authenticated;
DROP POLICY IF EXISTS product_status_audit_select_admin ON public.product_status_audit;
CREATE POLICY product_status_audit_select_admin
  ON public.product_status_audit FOR SELECT TO authenticated
  USING (public.is_admin_user());

CREATE TABLE IF NOT EXISTS public.shop_status_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.profiles(id),
  previous_status public.shop_status NOT NULL,
  new_status public.shop_status NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE public.shop_status_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shop_status_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.shop_status_audit TO authenticated;
DROP POLICY IF EXISTS shop_status_audit_select_admin ON public.shop_status_audit;
CREATE POLICY shop_status_audit_select_admin
  ON public.shop_status_audit FOR SELECT TO authenticated
  USING (public.is_admin_user());

-- Précondition contrôlée : aucune donnée existante ne doit être « réparée »
-- implicitement. Si les agrégats sont incohérents au déploiement, la migration
-- s’arrête et demande une décision de rapprochement explicite.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.products AS p
    WHERE COALESCE(p.stock_quantity, 0) < 0
       OR COALESCE(p.reserved_quantity, 0) < 0
       OR COALESCE(p.reserved_quantity, 0) > COALESCE(p.stock_quantity, 0)
  ) THEN
    RAISE EXCEPTION 'catalog_stock_precondition_failed';
  END IF;
END;
$$;
ALTER TABLE public.products
  ADD CONSTRAINT products_stock_reservation_nonnegative
  CHECK (COALESCE(stock_quantity, 0) >= 0
     AND COALESCE(reserved_quantity, 0) >= 0
     AND COALESCE(reserved_quantity, 0) <= COALESCE(stock_quantity, 0));

DROP POLICY IF EXISTS seller_insert_product_draft ON public.products;
CREATE POLICY seller_insert_product_draft
  ON public.products FOR INSERT TO authenticated
  WITH CHECK (
    status = 'draft'::public.product_status
    AND EXISTS (
      SELECT 1 FROM public.shops AS s
      JOIN public.profiles AS p ON p.id = s.owner_id
      WHERE s.id = products.shop_id
        AND s.owner_id = auth.uid()
        AND p.is_active IS TRUE
        AND 'seller'::public.user_role = ANY(p.roles)
        AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status)
    )
  );
DROP POLICY IF EXISTS shops_insert_owner ON public.shops;
CREATE POLICY shops_insert_owner
  ON public.shops FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = auth.uid()
    AND status = 'pending'::public.shop_status
    AND EXISTS (
      SELECT 1 FROM public.profiles AS p
      WHERE p.id = auth.uid()
        AND p.is_active IS TRUE
        AND 'seller'::public.user_role = ANY(p.roles)
    )
  );

-- Les vendeurs créent uniquement les champs de catalogue. L’état initial est
-- soumis à la policy RLS existante (draft) ; les agrégats ne sont pas insérables.
REVOKE INSERT ON TABLE public.products FROM PUBLIC, anon, authenticated;
GRANT INSERT (shop_id, name, description, image_url, price, stock_quantity,
              category, category_id, attributes, status)
  ON TABLE public.products TO authenticated;
REVOKE UPDATE ON TABLE public.products FROM PUBLIC, anon, authenticated;

-- La création boutique s’appuie sur les défauts SQL pour status, commissions
-- et compteurs. La localisation reste modifiable via son RPC existant.
REVOKE INSERT ON TABLE public.shops FROM PUBLIC, anon, authenticated;
GRANT INSERT (owner_id, name, description, logo_url, shop_lat, shop_lng)
  ON TABLE public.shops TO authenticated;
REVOKE UPDATE ON TABLE public.shops FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.seller_update_product(
  p_product_id uuid,
  p_expected_status public.product_status,
  p_name text,
  p_description text,
  p_price numeric,
  p_image_url text
)
RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_product public.products;
  result public.products;
  shop_owner uuid;
  seller_active boolean;
  next_status public.product_status;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'product_auth_required'; END IF;
  IF p_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_name)) < 2
     OR pg_catalog.length(pg_catalog.btrim(p_name)) > 200
     OR p_price IS NULL OR p_price <= 0 THEN
    RAISE EXCEPTION 'product_invalid_fields';
  END IF;
  IF p_description IS NOT NULL AND pg_catalog.length(p_description) > 10000 THEN
    RAISE EXCEPTION 'product_description_too_long';
  END IF;
  IF p_image_url IS NOT NULL AND pg_catalog.length(p_image_url) > 2048 THEN
    RAISE EXCEPTION 'product_image_url_too_long';
  END IF;

  SELECT p.* INTO current_product
  FROM public.products AS p
  WHERE p.id = p_product_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
  IF current_product.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'product_status_conflict'; END IF;
  IF current_product.status NOT IN ('draft'::public.product_status, 'rejected'::public.product_status,
                                    'approved'::public.product_status, 'hidden'::public.product_status) THEN
    RAISE EXCEPTION 'product_not_editable';
  END IF;

  SELECT s.owner_id, (pr.is_active IS TRUE AND 'seller'::public.user_role = ANY(pr.roles))
  INTO shop_owner, seller_active
  FROM public.shops AS s
  JOIN public.profiles AS pr ON pr.id = s.owner_id
  WHERE s.id = current_product.shop_id AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status);
  IF NOT FOUND OR shop_owner <> (SELECT auth.uid()) OR seller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'product_seller_not_authorized';
  END IF;

  next_status := CASE WHEN current_product.status = 'approved'::public.product_status
                      THEN 'pending'::public.product_status ELSE current_product.status END;
  UPDATE public.products AS p
  SET name = pg_catalog.btrim(p_name), description = COALESCE(p_description, p.description),
      price = p_price, image_url = COALESCE(p_image_url, p.image_url),
      status = next_status, updated_at = pg_catalog.now()
  WHERE p.id = p_product_id
  RETURNING p.* INTO result;

  IF next_status IS DISTINCT FROM current_product.status THEN
    INSERT INTO public.product_status_audit(product_id, actor_id, previous_status, new_status, reason)
    VALUES (p_product_id, (SELECT auth.uid()), current_product.status, next_status,
            'Seller edit resubmitted previously approved product for review');
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.seller_update_product(uuid, public.product_status, text, text, numeric, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.seller_update_product(uuid, public.product_status, text, text, numeric, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.seller_transition_product_status(
  p_product_id uuid,
  p_expected_status public.product_status,
  p_new_status public.product_status
)
RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_product public.products;
  result public.products;
  shop_owner uuid;
  shop_current_status public.shop_status;
  seller_active boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'product_auth_required'; END IF;
  IF p_expected_status IS NULL OR p_new_status IS NULL THEN RAISE EXCEPTION 'product_transition_not_allowed'; END IF;
  SELECT p.* INTO current_product FROM public.products AS p WHERE p.id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
  IF current_product.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'product_status_conflict'; END IF;
  SELECT s.owner_id, s.status, (pr.is_active IS TRUE AND 'seller'::public.user_role = ANY(pr.roles))
  INTO shop_owner, shop_current_status, seller_active
  FROM public.shops AS s JOIN public.profiles AS pr ON pr.id = s.owner_id
  WHERE s.id = current_product.shop_id;
  IF NOT FOUND OR shop_owner <> (SELECT auth.uid()) OR seller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'product_seller_not_authorized';
  END IF;
  IF NOT (
    (current_product.status IN ('draft'::public.product_status, 'rejected'::public.product_status)
       AND p_new_status = 'pending'::public.product_status)
    OR (current_product.status = 'approved'::public.product_status AND p_new_status = 'hidden'::public.product_status)
    OR (current_product.status = 'hidden'::public.product_status AND p_new_status = 'approved'::public.product_status)
    OR (current_product.status <> 'deleted'::public.product_status AND p_new_status = 'deleted'::public.product_status)
  ) THEN RAISE EXCEPTION 'product_transition_not_allowed'; END IF;
  IF p_new_status <> 'deleted'::public.product_status
     AND shop_current_status <> 'approved'::public.shop_status THEN
    RAISE EXCEPTION 'shop_not_approved_for_product_transition';
  END IF;

  UPDATE public.products AS p
  SET status = p_new_status,
      rejection_reason = CASE WHEN p_new_status = 'pending'::public.product_status THEN NULL ELSE p.rejection_reason END,
      updated_at = pg_catalog.now()
  WHERE p.id = p_product_id
  RETURNING p.* INTO result;

  INSERT INTO public.product_status_audit(product_id, actor_id, previous_status, new_status, reason)
  VALUES (p_product_id, (SELECT auth.uid()), current_product.status, p_new_status, NULL);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.seller_transition_product_status(uuid, public.product_status, public.product_status)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.seller_transition_product_status(uuid, public.product_status, public.product_status)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_transition_product_status(
  p_product_id uuid,
  p_expected_status public.product_status,
  p_new_status public.product_status,
  p_reason text DEFAULT NULL
)
RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_product public.products;
  result public.products;
  normalized_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_new_status IS NULL OR p_expected_status IS NULL
     OR p_new_status NOT IN ('approved'::public.product_status, 'rejected'::public.product_status)
     OR p_expected_status <> 'pending'::public.product_status THEN
    RAISE EXCEPTION 'product_transition_not_allowed';
  END IF;
  IF p_new_status = 'rejected'::public.product_status AND normalized_reason IS NULL THEN
    RAISE EXCEPTION 'product_rejection_reason_required';
  END IF;
  IF normalized_reason IS NOT NULL AND pg_catalog.length(normalized_reason) > 2000 THEN
    RAISE EXCEPTION 'product_reason_too_long';
  END IF;

  SELECT p.* INTO current_product FROM public.products AS p WHERE p.id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
  IF current_product.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'product_status_conflict'; END IF;
  UPDATE public.products AS p
  SET status = p_new_status,
      rejection_reason = CASE WHEN p_new_status = 'rejected'::public.product_status THEN normalized_reason ELSE NULL END,
      updated_at = pg_catalog.now()
  WHERE p.id = p_product_id
  RETURNING p.* INTO result;

  INSERT INTO public.product_status_audit(product_id, actor_id, previous_status, new_status, reason)
  VALUES (p_product_id, (SELECT auth.uid()), current_product.status, p_new_status, normalized_reason);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_transition_product_status(uuid, public.product_status, public.product_status, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_transition_product_status(uuid, public.product_status, public.product_status, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_transition_shop_status(
  p_shop_id uuid,
  p_expected_status public.shop_status,
  p_new_status public.shop_status,
  p_reason text DEFAULT NULL
)
RETURNS public.shops
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_shop public.shops;
  result public.shops;
  normalized_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_expected_status IS NULL OR p_new_status IS NULL OR p_expected_status = p_new_status THEN
    RAISE EXCEPTION 'shop_transition_not_allowed';
  END IF;
  IF NOT (
    (p_expected_status = 'pending'::public.shop_status AND p_new_status IN ('approved'::public.shop_status, 'rejected'::public.shop_status))
    OR (p_expected_status = 'approved'::public.shop_status AND p_new_status = 'suspended'::public.shop_status)
    OR (p_expected_status = 'suspended'::public.shop_status AND p_new_status = 'approved'::public.shop_status)
  ) THEN RAISE EXCEPTION 'shop_transition_not_allowed'; END IF;
  IF p_new_status IN ('rejected'::public.shop_status, 'suspended'::public.shop_status) AND normalized_reason IS NULL THEN
    RAISE EXCEPTION 'shop_transition_reason_required';
  END IF;
  IF normalized_reason IS NOT NULL AND pg_catalog.length(normalized_reason) > 2000 THEN
    RAISE EXCEPTION 'shop_reason_too_long';
  END IF;

  SELECT s.* INTO current_shop FROM public.shops AS s WHERE s.id = p_shop_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'shop_not_found'; END IF;
  IF current_shop.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'shop_status_conflict'; END IF;

  UPDATE public.shops AS s SET status = p_new_status, updated_at = pg_catalog.now()
  WHERE s.id = p_shop_id
  RETURNING s.* INTO result;
  INSERT INTO public.shop_status_audit(shop_id, actor_id, previous_status, new_status, reason)
  VALUES (p_shop_id, (SELECT auth.uid()), current_shop.status, p_new_status, normalized_reason);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_transition_shop_status(uuid, public.shop_status, public.shop_status, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_transition_shop_status(uuid, public.shop_status, public.shop_status, text)
  TO authenticated;

-- Le GPS vendeur est la seule mutation de boutique hors statut; il reste
-- atomique, limité au propriétaire actif et exclut le point par défaut 0,0.
CREATE OR REPLACE FUNCTION public.seller_update_shop_location(
  p_shop_id uuid,
  p_shop_lat double precision,
  p_shop_lng double precision
)
RETURNS public.shops
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  result public.shops;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_shop_lat IS NULL OR p_shop_lng IS NULL
     OR p_shop_lat NOT BETWEEN -90 AND 90
     OR p_shop_lng NOT BETWEEN -180 AND 180
     OR (p_shop_lat = 0 AND p_shop_lng = 0) THEN
    RAISE EXCEPTION 'invalid_shop_coordinates';
  END IF;
  UPDATE public.shops AS s
  SET shop_lat = p_shop_lat, shop_lng = p_shop_lng, updated_at = pg_catalog.now()
  WHERE s.id = p_shop_id
    AND s.owner_id = (SELECT auth.uid())
    AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status)
    AND EXISTS (
      SELECT 1 FROM public.profiles AS p
      WHERE p.id = s.owner_id AND p.is_active IS TRUE
        AND 'seller'::public.user_role = ANY(p.roles)
    )
  RETURNING s.* INTO result;
  IF result.id IS NULL THEN RAISE EXCEPTION 'shop_update_not_allowed'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.seller_update_shop_location(uuid, double precision, double precision)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.seller_update_shop_location(uuid, double precision, double precision)
  TO authenticated;

COMMIT;
