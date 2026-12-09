-- Corrige la dépendance circulaire entre les politiques RLS de orders et deliveries.
-- La fonction propriétaire vérifie uniquement l'affectation de la livraison,
-- sans réévaluer les politiques RLS pendant cette vérification.
BEGIN;

CREATE OR REPLACE FUNCTION public.courier_can_read_order(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.deliveries d
      WHERE d.order_id = p_order_id
        AND d.courier_id = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.courier_can_read_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_can_read_order(uuid) TO authenticated;

DROP POLICY IF EXISTS courier_orders_select_assigned_delivery ON public.orders;

CREATE POLICY courier_orders_select_assigned_delivery
ON public.orders
FOR SELECT
TO authenticated
USING (public.courier_can_read_order(orders.id));

COMMIT;
