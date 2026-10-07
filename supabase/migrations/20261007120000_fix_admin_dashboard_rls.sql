-- Alliance Colis V1: accès back-office minimal et vérifiable.
-- Cette migration ne donne aucun accès à anon et ne modifie aucune donnée métier.

CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND 'admin'::public.user_role = ANY (roles)
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO authenticated;

GRANT SELECT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.kyc_documents TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.shops TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.products TO authenticated;
GRANT SELECT ON TABLE public.orders, public.order_items, public.deliveries TO authenticated;

DROP POLICY IF EXISTS profiles_select_admin ON public.profiles;
CREATE POLICY profiles_select_admin
ON public.profiles
FOR SELECT
TO authenticated
USING (public.is_admin_user());

DROP POLICY IF EXISTS profiles_update_admin ON public.profiles;
CREATE POLICY profiles_update_admin
ON public.profiles
FOR UPDATE
TO authenticated
USING (public.is_admin_user())
WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS kyc_documents_select_own_or_admin ON public.kyc_documents;
CREATE POLICY kyc_documents_select_own_or_admin
ON public.kyc_documents
FOR SELECT
TO authenticated
USING (user_id = auth.uid() OR public.is_admin_user());

DROP POLICY IF EXISTS kyc_documents_update_admin ON public.kyc_documents;
CREATE POLICY kyc_documents_update_admin
ON public.kyc_documents
FOR UPDATE
TO authenticated
USING (public.is_admin_user())
WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS shops_select_admin ON public.shops;
CREATE POLICY shops_select_admin
ON public.shops
FOR SELECT
TO authenticated
USING (public.is_admin_user());

DROP POLICY IF EXISTS shops_update_admin ON public.shops;
CREATE POLICY shops_update_admin
ON public.shops
FOR UPDATE
TO authenticated
USING (public.is_admin_user())
WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS products_select_admin ON public.products;
CREATE POLICY products_select_admin
ON public.products
FOR SELECT
TO authenticated
USING (public.is_admin_user());

DROP POLICY IF EXISTS products_update_admin ON public.products;
CREATE POLICY products_update_admin
ON public.products
FOR UPDATE
TO authenticated
USING (public.is_admin_user())
WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS orders_select_admin ON public.orders;
CREATE POLICY orders_select_admin
ON public.orders
FOR SELECT
TO authenticated
USING (public.is_admin_user());

DROP POLICY IF EXISTS order_items_select_admin ON public.order_items;
CREATE POLICY order_items_select_admin
ON public.order_items
FOR SELECT
TO authenticated
USING (public.is_admin_user());

DROP POLICY IF EXISTS deliveries_select_admin ON public.deliveries;
CREATE POLICY deliveries_select_admin
ON public.deliveries
FOR SELECT
TO authenticated
USING (public.is_admin_user());
