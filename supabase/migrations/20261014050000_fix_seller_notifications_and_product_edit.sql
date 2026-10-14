-- Alliance Colis V1: seller order notifications and controlled product edits.
-- This migration is prepared for review; it is not applied automatically.

BEGIN;

CREATE OR REPLACE FUNCTION public.notify_sellers_on_paid_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  seller_user_id uuid;
BEGIN
  IF NEW.status = 'paid'::public.order_status
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    FOR seller_user_id IN
      SELECT DISTINCT s.owner_id
      FROM public.order_items oi
      JOIN public.shops s ON s.id = oi.shop_id
      WHERE oi.order_id = NEW.id
        AND s.owner_id IS NOT NULL
    LOOP
      INSERT INTO public.notifications
        (user_id, title, message, type, reference_type, reference_id)
      SELECT
        seller_user_id,
        'Nouvelle commande reçue',
        'Une commande payée contient un ou plusieurs produits de votre boutique. Préparez-la depuis votre espace vendeur.',
        'order'::public.notification_type,
        'order',
        NEW.id
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.user_id = seller_user_id
          AND n.type = 'order'::public.notification_type
          AND n.reference_type = 'order'
          AND n.reference_id = NEW.id
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS seller_order_paid_notification ON public.orders;
CREATE TRIGGER seller_order_paid_notification
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.notify_sellers_on_paid_order();

REVOKE ALL ON FUNCTION public.notify_sellers_on_paid_order() FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS seller_update_own_draft_products ON public.products;
CREATE POLICY seller_update_own_draft_products
ON public.products
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.shops s
    WHERE s.id = products.shop_id
      AND s.owner_id = auth.uid()
      AND products.status IN (
        'draft'::public.product_status,
        'pending'::public.product_status,
        'approved'::public.product_status,
        'rejected'::public.product_status
      )
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.shops s
    JOIN public.profiles p ON p.id = s.owner_id
    WHERE s.id = products.shop_id
      AND s.owner_id = auth.uid()
      AND 'seller'::public.user_role = ANY (p.roles)
      AND (
        (products.status = 'draft'::public.product_status
         AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status))
        OR
        (products.status IN (
          'pending'::public.product_status,
          'rejected'::public.product_status
        ) AND s.status = 'approved'::public.shop_status)
      )
  )
);

COMMIT;
