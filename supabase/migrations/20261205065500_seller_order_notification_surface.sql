BEGIN;

-- The existing paid-order trigger intentionally creates one generic notice per owner.
-- Classify the surface by verifying that this exact user owns a shop on that exact order.
CREATE OR REPLACE FUNCTION public.assign_seller_order_notification_surface()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.type::text = 'order' AND NEW.reference_type = 'order' AND NEW.reference_id IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.order_items oi
       JOIN public.shops s ON s.id = oi.shop_id
       WHERE oi.order_id = NEW.reference_id
         AND oi.shop_id IS NOT NULL
         AND s.owner_id = NEW.user_id
     ) THEN
    NEW.target_surface := 'professional';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS notifications_assign_seller_order_surface ON public.notifications;
CREATE TRIGGER notifications_assign_seller_order_surface
BEFORE INSERT ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.assign_seller_order_notification_surface();

REVOKE ALL ON FUNCTION public.assign_seller_order_notification_surface() FROM PUBLIC, anon, authenticated;
COMMIT;
