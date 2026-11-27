-- Permet au client authentifié de recevoir le Realtime uniquement pour
-- le coursier affecté à une livraison active appartenant à son compte.
-- Les écritures GPS restent exclusivement via la RPC sécurisée.
CREATE POLICY courier_presence_select_active_customer_delivery
ON public.courier_presence
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.deliveries AS d
    JOIN public.orders AS o ON o.id = d.order_id
    WHERE d.courier_id = courier_presence.courier_id
      AND o.customer_id = (SELECT auth.uid())
      AND d.status::text IN ('accepted', 'picked_up', 'in_progress')
  )
);
