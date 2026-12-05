BEGIN;

-- Preserve existing installations: only newly built APKs opt into data-only native alerts.
ALTER TABLE public.mobile_update_push_devices
  ADD COLUMN IF NOT EXISTS native_alerts_version smallint NOT NULL DEFAULT 0;
ALTER TABLE public.mobile_update_push_devices
  DROP CONSTRAINT IF EXISTS mobile_update_push_devices_native_alerts_version_check;
ALTER TABLE public.mobile_update_push_devices
  ADD CONSTRAINT mobile_update_push_devices_native_alerts_version_check
  CHECK (native_alerts_version BETWEEN 0 AND 2);

CREATE OR REPLACE FUNCTION public.register_mobile_native_alerts(
  p_fcm_token text,
  p_app_id text,
  p_protocol_version smallint DEFAULT 2
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000'; END IF;
  IF p_app_id NOT IN ('com.alliancecolis.client', 'com.alliancecolis.pro') OR p_protocol_version <> 2 THEN
    RAISE EXCEPTION 'invalid_native_alert_capability' USING ERRCODE = '22023';
  END IF;
  UPDATE public.mobile_update_push_devices
  SET native_alerts_version = p_protocol_version, updated_at = now()
  WHERE user_id = v_user_id AND app_id = p_app_id AND fcm_token = btrim(p_fcm_token);
  RETURN FOUND;
END;
$function$;

CREATE TABLE IF NOT EXISTS public.mobile_alert_stop_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL UNIQUE REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_surface text NOT NULL CHECK (target_surface IN ('customer', 'professional')),
  reference_type text,
  reference_id uuid,
  reason text NOT NULL CHECK (reason IN ('read', 'offer_closed', 'seller_started', 'order_obsolete')),
  delivery_status text NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'sent', 'failed')),
  device_count integer NOT NULL DEFAULT 0,
  failure_count integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS mobile_alert_stop_outbox_pending_idx
  ON public.mobile_alert_stop_outbox (created_at) WHERE delivery_status = 'pending';
ALTER TABLE public.mobile_alert_stop_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_alert_stop_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mobile_alert_stop_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mobile_alert_stop_outbox TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_mobile_alert_stop(p_notification_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_reason NOT IN ('read', 'offer_closed', 'seller_started', 'order_obsolete') THEN RETURN; END IF;
  INSERT INTO public.mobile_alert_stop_outbox
    (notification_id, user_id, target_surface, reference_type, reference_id, reason)
  SELECT n.id, n.user_id, n.target_surface, n.reference_type, n.reference_id, p_reason
  FROM public.notifications n
  WHERE n.id = p_notification_id
    AND n.target_surface IN ('customer', 'professional')
    AND ((n.type::text = 'delivery' AND n.reference_type = 'dispatch_offer')
      OR (n.type::text = 'order' AND n.reference_type = 'order'))
  ON CONFLICT (notification_id) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_notification_read_stop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.is_read IS TRUE AND OLD.is_read IS DISTINCT FROM NEW.is_read THEN
    PERFORM public.enqueue_mobile_alert_stop(NEW.id, 'read');
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS notification_read_stops_native_alert ON public.notifications;
CREATE TRIGGER notification_read_stops_native_alert
AFTER UPDATE OF is_read ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.enqueue_notification_read_stop();

CREATE OR REPLACE FUNCTION public.enqueue_dispatch_offer_closed_stop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_notification_id uuid;
BEGIN
  IF OLD.status = 'pending' AND NEW.status <> 'pending' THEN
    SELECT n.id INTO v_notification_id FROM public.notifications n
    WHERE n.reference_type = 'dispatch_offer' AND n.reference_id = NEW.id
      AND n.type::text = 'delivery' AND n.user_id = NEW.courier_id
    ORDER BY n.created_at DESC LIMIT 1;
    IF v_notification_id IS NOT NULL THEN
      PERFORM public.enqueue_mobile_alert_stop(v_notification_id, 'offer_closed');
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS dispatch_offer_stops_native_alert ON public.delivery_dispatch_offers;
CREATE TRIGGER dispatch_offer_stops_native_alert
AFTER UPDATE OF status ON public.delivery_dispatch_offers
FOR EACH ROW EXECUTE FUNCTION public.enqueue_dispatch_offer_closed_stop();

CREATE OR REPLACE FUNCTION public.enqueue_seller_order_started_stop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_notification_id uuid;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status
     AND NEW.status::text IN ('served', 'unavailable', 'cancelled') THEN
    SELECT n.id INTO v_notification_id
    FROM public.notifications n
    JOIN public.shops s ON s.owner_id = n.user_id AND s.id = NEW.shop_id
    WHERE n.type::text = 'order' AND n.reference_type = 'order'
      AND n.reference_id = NEW.order_id
    ORDER BY n.created_at DESC LIMIT 1;
    IF v_notification_id IS NOT NULL THEN
      PERFORM public.enqueue_mobile_alert_stop(v_notification_id, 'seller_started');
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS item_fulfillment_stops_native_order_alert ON public.order_item_fulfillment;
CREATE TRIGGER item_fulfillment_stops_native_order_alert
AFTER UPDATE OF status ON public.order_item_fulfillment
FOR EACH ROW EXECUTE FUNCTION public.enqueue_seller_order_started_stop();

CREATE OR REPLACE FUNCTION public.enqueue_obsolete_order_alerts_stop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_notification_id uuid;
BEGIN
  IF OLD.status::text IS DISTINCT FROM NEW.status::text
     AND NEW.status::text IN ('cancelled', 'refunded', 'delivered', 'completed') THEN
    FOR v_notification_id IN
      SELECT n.id FROM public.notifications n
      WHERE n.type::text = 'order' AND n.reference_type = 'order' AND n.reference_id = NEW.id
    LOOP
      PERFORM public.enqueue_mobile_alert_stop(v_notification_id, 'order_obsolete');
    END LOOP;
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS orders_stop_native_shop_alerts ON public.orders;
CREATE TRIGGER orders_stop_native_shop_alerts
AFTER UPDATE OF status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.enqueue_obsolete_order_alerts_stop();

-- Reuse the existing Vault secret and endpoint. Stop events contain identifiers only,
-- never order item details or device tokens.
CREATE OR REPLACE FUNCTION public.trigger_send_mobile_alert_stop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, net, pg_temp
AS $function$
DECLARE trigger_token text;
BEGIN
  SELECT decrypted_secret INTO trigger_token FROM vault.decrypted_secrets
  WHERE name = 'alliance_web_push_trigger_token' LIMIT 1;
  IF trigger_token IS NULL OR length(trim(trigger_token)) = 0 THEN
    RAISE WARNING 'native alert stop trigger secret is not configured';
    RETURN NEW;
  END IF;
  PERFORM net.http_post(
    url := 'https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/send-web-push',
    body := jsonb_build_object('schema', 'public', 'table', 'mobile_alert_stop_outbox',
      'type', 'INSERT', 'record', to_jsonb(NEW), 'old_record', NULL),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-trigger-token', trigger_token),
    timeout_milliseconds := 5000
  );
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS mobile_alert_stop_outbox_send ON public.mobile_alert_stop_outbox;
CREATE TRIGGER mobile_alert_stop_outbox_send
AFTER INSERT ON public.mobile_alert_stop_outbox
FOR EACH ROW EXECUTE FUNCTION public.trigger_send_mobile_alert_stop();

CREATE OR REPLACE FUNCTION public.admin_list_notification_alerts(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS TABLE (
  notification_id uuid, recipient_id uuid, recipient_name text, target_surface text,
  notification_type text, reference_type text, reference_id uuid, is_read boolean,
  created_at timestamptz, delivery_status text, device_count integer,
  failure_count integer, last_error text, last_event_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT n.id, n.user_id, p.full_name, n.target_surface, n.type::text,
    n.reference_type, n.reference_id, n.is_read, n.created_at,
    coalesce(o.delivery_status, CASE WHEN n.is_read THEN 'read' ELSE 'queued' END),
    coalesce(o.device_count, 0), coalesce(o.failure_count, 0), o.last_error,
    coalesce(o.sent_at, o.created_at)
  FROM public.notifications n
  LEFT JOIN public.profiles p ON p.id = n.user_id
  LEFT JOIN public.mobile_alert_stop_outbox o ON o.notification_id = n.id
  WHERE (n.type::text = 'delivery' AND n.reference_type = 'dispatch_offer')
     OR (n.type::text = 'order' AND n.reference_type = 'order')
  ORDER BY n.created_at DESC, n.id DESC
  LIMIT greatest(1, least(coalesce(p_limit, 100), 500))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.register_mobile_native_alerts(text, text, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_mobile_native_alerts(text, text, smallint) TO authenticated;
REVOKE ALL ON FUNCTION public.enqueue_mobile_alert_stop(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_notification_read_stop() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_dispatch_offer_closed_stop() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_seller_order_started_stop() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_obsolete_order_alerts_stop() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trigger_send_mobile_alert_stop() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_notification_alerts(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_notification_alerts(integer, integer) TO authenticated;

COMMIT;
