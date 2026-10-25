-- Alliance Colis — L2 operational workflow hardening.
-- L2 has no orders row: ownership is established through delivery_requests.customer_id.
-- The delivery remains courier-controlled until pickup, then customer-controlled at completion.

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_delivery_request_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.delivery_request_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.courier_id IS DISTINCT FROM NEW.courier_id) THEN
    UPDATE public.delivery_requests
    SET status = NEW.status::text,
        updated_at = pg_catalog.now()
    WHERE id = NEW.delivery_request_id
      AND status IS DISTINCT FROM NEW.status::text;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_delivery_request_status_on_delivery ON public.deliveries;
CREATE TRIGGER sync_delivery_request_status_on_delivery
AFTER INSERT OR UPDATE OF status, courier_id ON public.deliveries
FOR EACH ROW EXECUTE FUNCTION public.sync_delivery_request_status();

REVOKE ALL ON FUNCTION public.sync_delivery_request_status() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.customer_confirm_delivery(
  p_delivery_id uuid,
  p_token text DEFAULT NULL,
  p_method text DEFAULT 'manual'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_customer_id uuid;
  v_order_id uuid;
  v_request_id uuid;
  v_status public.delivery_status;
  v_token_hash text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_method NOT IN ('qr', 'manual') THEN RAISE EXCEPTION 'invalid_confirmation_method'; END IF;

  SELECT d.order_id, d.delivery_request_id, d.status,
         COALESCE(o.customer_id, dr.customer_id)
    INTO v_order_id, v_request_id, v_status, v_customer_id
  FROM public.deliveries d
  LEFT JOIN public.orders o ON o.id = d.order_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  WHERE d.id = p_delivery_id
  FOR UPDATE;

  IF v_customer_id IS NULL OR v_customer_id <> auth.uid() THEN
    RAISE EXCEPTION 'delivery_not_accessible';
  END IF;
  IF v_status = 'delivered'::public.delivery_status THEN RETURN true; END IF;
  IF v_status NOT IN ('accepted'::public.delivery_status, 'picked_up'::public.delivery_status, 'in_progress'::public.delivery_status) THEN
    RAISE EXCEPTION 'delivery_not_confirmable';
  END IF;

  IF p_method = 'qr' THEN
    IF p_token IS NULL OR length(p_token) < 32 THEN RAISE EXCEPTION 'confirmation_token_required'; END IF;
    v_token_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
    IF NOT EXISTS (
      SELECT 1 FROM public.delivery_confirmation_tokens t
      WHERE t.delivery_id = p_delivery_id AND t.token_hash = v_token_hash AND t.used_at IS NULL
    ) THEN RAISE EXCEPTION 'invalid_confirmation_token'; END IF;
  END IF;

  UPDATE public.deliveries
  SET status = 'delivered'::public.delivery_status,
      delivered_at = pg_catalog.now(), confirmed_by = auth.uid(), confirmed_at = pg_catalog.now(),
      confirmation_method = p_method, updated_at = pg_catalog.now()
  WHERE id = p_delivery_id;

  UPDATE public.delivery_confirmation_tokens
  SET used_at = pg_catalog.now()
  WHERE delivery_id = p_delivery_id AND used_at IS NULL;

  IF v_request_id IS NOT NULL THEN
    UPDATE public.delivery_requests
    SET status = 'delivered', updated_at = pg_catalog.now()
    WHERE id = v_request_id;
  END IF;
  IF v_order_id IS NOT NULL THEN
    UPDATE public.orders
    SET status = 'delivered'::public.order_status, updated_at = pg_catalog.now()
    WHERE id = v_order_id;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.customer_confirm_delivery(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.customer_confirm_delivery(uuid, text, text) TO authenticated;

COMMIT;
