-- Alliance Colis production hardening: logistics access boundaries.
-- This migration mirrors the policies already verified in production.
BEGIN;

ALTER TABLE public.warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_preparations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.warehouses, public.shop_preparations, public.packages FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.warehouses, public.shop_preparations, public.packages FROM authenticated;
GRANT SELECT ON TABLE public.warehouses, public.shop_preparations, public.packages TO authenticated;

DROP POLICY IF EXISTS warehouses_select_active_or_admin ON public.warehouses;
CREATE POLICY warehouses_select_active_or_admin
ON public.warehouses
FOR SELECT
TO authenticated
USING (
  active = true
  OR public.is_admin_user()
);

DROP POLICY IF EXISTS shop_preparations_select_related ON public.shop_preparations;
CREATE POLICY shop_preparations_select_related
ON public.shop_preparations
FOR SELECT
TO authenticated
USING (
  public.is_admin_user()
  OR EXISTS (
    SELECT 1
    FROM public.shops s
    WHERE s.id = shop_preparations.shop_id
      AND s.owner_id = (SELECT auth.uid())
  )
  OR EXISTS (
    SELECT 1
    FROM public.orders o
    WHERE o.id = shop_preparations.order_id
      AND o.customer_id = (SELECT auth.uid())
  )
);

DROP POLICY IF EXISTS packages_select_related ON public.packages;
CREATE POLICY packages_select_related
ON public.packages
FOR SELECT
TO authenticated
USING (
  public.is_admin_user()
  OR EXISTS (
    SELECT 1
    FROM public.orders o
    WHERE o.id = packages.order_id
      AND o.customer_id = (SELECT auth.uid())
  )
  OR EXISTS (
    SELECT 1
    FROM public.deliveries d
    WHERE d.order_id = packages.order_id
      AND d.courier_id = (SELECT auth.uid())
  )
);

COMMIT;
