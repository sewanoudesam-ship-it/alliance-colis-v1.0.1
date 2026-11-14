BEGIN;

CREATE OR REPLACE FUNCTION public.notify_digital_payment_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer_id uuid;
  v_title text;
  v_message text;
BEGIN
  IF NEW.digital_order_id IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  SELECT customer_id INTO v_customer_id
  FROM public.digital_orders
  WHERE id = NEW.digital_order_id;

  IF v_customer_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'paid'::public.payment_status THEN
    v_title := 'Paiement Digital confirmé';
    v_message := 'Alliance Colis a confirmé votre paiement. Votre contenu est disponible dans Suivi.';
  ELSIF NEW.status IN ('failed'::public.payment_status, 'cancelled'::public.payment_status) THEN
    v_title := 'Paiement Digital non confirmé';
    v_message := CASE WHEN NEW.status = 'cancelled'::public.payment_status
      THEN 'Votre paiement Digital a été annulé. Aucun téléchargement n’a été débloqué.'
      ELSE 'Votre paiement Digital n’a pas été confirmé par FeexPay. Vous pouvez consulter le détail dans Suivi.'
    END;
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id)
  SELECT v_customer_id, v_title, v_message, 'system'::public.notification_type, 'digital_order', NEW.digital_order_id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = v_customer_id
      AND n.type = 'system'::public.notification_type
      AND n.reference_type = 'digital_order'
      AND n.reference_id = NEW.digital_order_id
      AND n.title = v_title
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS digital_payment_status_notification ON public.payments;
CREATE TRIGGER digital_payment_status_notification
AFTER UPDATE OF status ON public.payments
FOR EACH ROW
WHEN (NEW.digital_order_id IS NOT NULL)
EXECUTE FUNCTION public.notify_digital_payment_status();

CREATE OR REPLACE FUNCTION public.notify_digital_purchase_available()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text;
BEGIN
  SELECT product_name INTO v_name
  FROM public.digital_order_items
  WHERE id = NEW.order_item_id;

  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id)
  SELECT NEW.customer_id,
    'Votre achat Digital est disponible',
    format('Le contenu « %s » est maintenant disponible dans Suivi.', COALESCE(v_name, 'numérique')),
    'system'::public.notification_type,
    'digital_purchase',
    NEW.id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = NEW.customer_id
      AND n.type = 'system'::public.notification_type
      AND n.reference_type = 'digital_purchase'
      AND n.reference_id = NEW.id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS digital_purchase_available_notification ON public.digital_purchases;
CREATE TRIGGER digital_purchase_available_notification
AFTER INSERT ON public.digital_purchases
FOR EACH ROW
EXECUTE FUNCTION public.notify_digital_purchase_available();

REVOKE ALL ON FUNCTION public.notify_digital_payment_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_digital_purchase_available() FROM PUBLIC, anon, authenticated;

COMMIT;
