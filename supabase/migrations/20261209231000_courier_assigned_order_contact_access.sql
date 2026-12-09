-- Autorise le coursier assigné à lire la commande liée à sa livraison.
-- L'accès reste strictement limité à ses propres livraisons et ne donne aucun
-- accès général aux commandes des autres clients ou coursiers.
BEGIN;

DROP POLICY IF EXISTS courier_orders_select_assigned_delivery ON public.orders;

CREATE POLICY courier_orders_select_assigned_delivery
ON public.orders
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.deliveries d
    WHERE d.order_id = orders.id
      AND d.courier_id = auth.uid()
  )
);

COMMIT;
