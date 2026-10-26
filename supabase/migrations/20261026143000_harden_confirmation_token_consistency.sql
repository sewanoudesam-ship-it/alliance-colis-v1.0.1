BEGIN;

CREATE OR REPLACE FUNCTION public.customer_confirm_delivery(
  p_delivery_id uuid,
  p_token text DEFAULT NULL,
  p_method text DEFAULT 'manual'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v_customer_id uuid;
  v_order_id uuid;
  v_request_id uuid;
  v_status public.delivery_status;
  v_token text := NULLIF(btrim(regexp_replace(COALESCE(p_token, ''), '^Bearer[[:space:]]+', '', 'i')), '');
  v_token_hash text;
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_method NOT IN ('qr', 'manual') THEN RAISE EXCEPTION 'invalid_confirmation_method'; END IF;

  SELECT d.order_id, d.delivery_request_id, d.status, COALESCE(o.customer_id, dr.customer_id)
    INTO v_order_id, v_request_id, v_status, v_customer_id
  FROM public.deliveries d
  LEFT JOIN public.orders o ON o.id = d.order_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  WHERE d.id = p_delivery_id
  FOR UPDATE OF d;

  IF NOT FOUND OR v_customer_id IS NULL OR v_customer_id <> auth.uid() THEN
    RAISE EXCEPTION 'delivery_not_accessible';
  END IF;
  IF v_status = 'delivered'::public.delivery_status THEN RETURN true; END IF;
  IF v_status NOT IN ('accepted'::public.delivery_status, 'picked_up'::public.delivery_status, 'in_progress'::public.delivery_status) THEN
    RAISE EXCEPTION 'delivery_not_confirmable';
  END IF;

  IF p_method = 'qr' THEN
    IF v_token IS NULL OR length(v_token) < 32 THEN RAISE EXCEPTION 'confirmation_token_required'; END IF;
    v_token_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
    IF NOT EXISTS (
      SELECT 1 FROM public.delivery_confirmation_tokens t
      WHERE t.delivery_id = p_delivery_id
        AND t.used_at IS NULL
        AND (t.token_hash = v_token_hash OR t.token_value = v_token)
    ) THEN RAISE EXCEPTION 'invalid_confirmation_token'; END IF;
  END IF;

  UPDATE public.deliveries d
  SET status = 'delivered'::public.delivery_status,
      delivered_at = COALESCE(d.delivered_at, pg_catalog.now()),
      confirmed_by = auth.uid(), confirmed_at = pg_catalog.now(),
      confirmation_method = p_method, updated_at = pg_catalog.now()
  WHERE d.id = p_delivery_id
    AND d.status IN ('accepted'::public.delivery_status, 'picked_up'::public.delivery_status, 'in_progress'::public.delivery_status);
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN RAISE EXCEPTION 'delivery_not_confirmable'; END IF;

  UPDATE public.delivery_confirmation_tokens SET used_at = pg_catalog.now()
  WHERE delivery_id = p_delivery_id AND used_at IS NULL;
  IF v_request_id IS NOT NULL THEN UPDATE public.delivery_requests SET status = 'delivered', updated_at = pg_catalog.now() WHERE id = v_request_id; END IF;
  IF v_order_id IS NOT NULL THEN UPDATE public.orders SET status = 'delivered'::public.order_status, updated_at = pg_catalog.now() WHERE id = v_order_id; END IF;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.customer_confirm_delivery(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.customer_confirm_delivery(uuid, text, text) TO authenticated;

COMMIT;
