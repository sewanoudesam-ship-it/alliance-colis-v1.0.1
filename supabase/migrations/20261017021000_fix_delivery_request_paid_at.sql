BEGIN;

CREATE OR REPLACE FUNCTION public.fulfill_paid_delivery_request(
  p_request_id uuid,
  p_payment_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_request public.delivery_requests%rowtype;
  v_payment public.payments%rowtype;
  v_delivery_id uuid;
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id AND delivery_request_id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_payment_not_found'; END IF;
  IF v_payment.status <> 'paid' THEN RAISE EXCEPTION 'delivery_payment_not_paid'; END IF;

  SELECT * INTO v_request FROM public.delivery_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_request_not_found'; END IF;
  IF v_request.delivery_fee IS NULL OR v_request.route_distance_km IS NULL THEN RAISE EXCEPTION 'delivery_request_quote_required'; END IF;

  IF v_request.delivery_id IS NOT NULL THEN
    UPDATE public.delivery_requests
    SET paid_at = COALESCE(paid_at, v_payment.paid_at, pg_catalog.now()),
        updated_at = pg_catalog.now()
    WHERE id = v_request.id;
    RETURN v_request.delivery_id;
  END IF;

  IF v_request.status NOT IN ('quoted', 'paid') THEN RAISE EXCEPTION 'delivery_request_not_payable'; END IF;

  UPDATE public.delivery_requests
  SET status = 'paid',
      paid_at = COALESCE(paid_at, v_payment.paid_at, pg_catalog.now()),
      updated_at = pg_catalog.now()
  WHERE id = v_request.id;

  INSERT INTO public.deliveries (
    order_id, delivery_request_id, pickup_address, delivery_address, delivery_fee,
    delivery_mode, origin_shop_id, pickup_latitude, pickup_longitude, status
  ) VALUES (
    v_request.order_id, v_request.id, v_request.pickup_address, v_request.delivery_address,
    v_request.delivery_fee, v_request.delivery_mode, v_request.origin_shop_id,
    v_request.pickup_latitude, v_request.pickup_longitude, 'waiting'::public.delivery_status
  ) RETURNING id INTO v_delivery_id;

  UPDATE public.delivery_requests
  SET delivery_id = v_delivery_id, status = 'waiting', updated_at = pg_catalog.now()
  WHERE id = v_request.id;

  RETURN v_delivery_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fulfill_paid_delivery_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfill_paid_delivery_request(uuid, uuid) TO service_role;

UPDATE public.delivery_requests dr
SET paid_at = COALESCE(dr.paid_at, p.paid_at, p.created_at),
    updated_at = pg_catalog.now()
FROM public.payments p
WHERE p.delivery_request_id = dr.id
  AND p.status = 'paid'
  AND dr.paid_at IS NULL;

COMMIT;
