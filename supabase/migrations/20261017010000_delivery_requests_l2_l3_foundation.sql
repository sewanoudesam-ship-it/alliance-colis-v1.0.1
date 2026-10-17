BEGIN;

CREATE TABLE IF NOT EXISTS public.delivery_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  delivery_mode text NOT NULL,
  order_id uuid REFERENCES public.orders(id) ON DELETE RESTRICT,
  origin_shop_id uuid REFERENCES public.shops(id) ON DELETE RESTRICT,
  pickup_address text NOT NULL,
  pickup_latitude double precision NOT NULL,
  pickup_longitude double precision NOT NULL,
  delivery_address text NOT NULL,
  delivery_latitude double precision NOT NULL,
  delivery_longitude double precision NOT NULL,
  recipient_phone text,
  instructions text,
  route_distance_km numeric,
  route_duration_seconds integer,
  route_geometry jsonb,
  route_provider text,
  route_calculated_at timestamptz,
  delivery_fee numeric,
  courier_amount numeric,
  alliance_amount numeric,
  status text NOT NULL DEFAULT 'draft',
  delivery_id uuid,
  quoted_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_requests_mode_check CHECK (delivery_mode IN ('L2', 'L3')),
  CONSTRAINT delivery_requests_status_check CHECK (status IN ('draft', 'quoted', 'payment_pending', 'paid', 'waiting', 'assigned', 'accepted', 'picked_up', 'in_progress', 'delivered', 'failed', 'cancelled')),
  CONSTRAINT delivery_requests_coordinates_check CHECK (
    pickup_latitude BETWEEN -90 AND 90 AND pickup_longitude BETWEEN -180 AND 180
    AND delivery_latitude BETWEEN -90 AND 90 AND delivery_longitude BETWEEN -180 AND 180
    AND NOT (pickup_latitude = 0 AND pickup_longitude = 0)
    AND NOT (delivery_latitude = 0 AND delivery_longitude = 0)
  ),
  CONSTRAINT delivery_requests_l2_contract_check CHECK (
    delivery_mode <> 'L2' OR (order_id IS NULL AND origin_shop_id IS NULL)
  ),
  CONSTRAINT delivery_requests_l3_contract_check CHECK (
    delivery_mode <> 'L3' OR origin_shop_id IS NOT NULL
  ),
  CONSTRAINT delivery_requests_fee_check CHECK (delivery_fee IS NULL OR delivery_fee >= 0),
  CONSTRAINT delivery_requests_distance_check CHECK (route_distance_km IS NULL OR route_distance_km >= 0),
  CONSTRAINT delivery_requests_duration_check CHECK (route_duration_seconds IS NULL OR route_duration_seconds >= 0),
  CONSTRAINT delivery_requests_delivery_unique UNIQUE (delivery_id)
);

ALTER TABLE public.deliveries
  ALTER COLUMN order_id DROP NOT NULL;

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS delivery_request_id uuid REFERENCES public.delivery_requests(id) ON DELETE RESTRICT;

ALTER TABLE public.delivery_requests
  ADD CONSTRAINT delivery_requests_delivery_fk FOREIGN KEY (delivery_id) REFERENCES public.deliveries(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS deliveries_delivery_request_uidx
  ON public.deliveries(delivery_request_id)
  WHERE delivery_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS delivery_requests_customer_idx
  ON public.delivery_requests(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS delivery_requests_status_idx
  ON public.delivery_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS delivery_requests_shop_idx
  ON public.delivery_requests(origin_shop_id)
  WHERE origin_shop_id IS NOT NULL;

ALTER TABLE public.delivery_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.delivery_requests FROM anon, authenticated;
GRANT SELECT ON TABLE public.delivery_requests TO authenticated;

DROP POLICY IF EXISTS delivery_requests_participant_select ON public.delivery_requests;
CREATE POLICY delivery_requests_participant_select ON public.delivery_requests
  FOR SELECT TO authenticated
  USING (
    public.is_admin_user()
    OR customer_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.deliveries d
      WHERE d.delivery_request_id = delivery_requests.id
        AND d.courier_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.create_delivery_request_draft(
  p_delivery_mode text,
  p_pickup_address text,
  p_pickup_latitude double precision,
  p_pickup_longitude double precision,
  p_delivery_address text,
  p_delivery_latitude double precision,
  p_delivery_longitude double precision,
  p_recipient_phone text DEFAULT NULL,
  p_instructions text DEFAULT NULL,
  p_origin_shop_id uuid DEFAULT NULL,
  p_order_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_customer_id uuid := auth.uid();
  v_request_id uuid;
BEGIN
  IF v_customer_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_delivery_mode NOT IN ('L2', 'L3') THEN RAISE EXCEPTION 'invalid_delivery_mode'; END IF;
  IF NULLIF(btrim(p_pickup_address), '') IS NULL OR NULLIF(btrim(p_delivery_address), '') IS NULL THEN RAISE EXCEPTION 'addresses_required'; END IF;
  IF p_pickup_latitude IS NULL OR p_pickup_longitude IS NULL OR p_delivery_latitude IS NULL OR p_delivery_longitude IS NULL THEN RAISE EXCEPTION 'coordinates_required'; END IF;
  IF p_pickup_latitude NOT BETWEEN -90 AND 90 OR p_pickup_longitude NOT BETWEEN -180 AND 180 OR p_delivery_latitude NOT BETWEEN -90 AND 90 OR p_delivery_longitude NOT BETWEEN -180 AND 180 OR (p_pickup_latitude = 0 AND p_pickup_longitude = 0) OR (p_delivery_latitude = 0 AND p_delivery_longitude = 0) THEN RAISE EXCEPTION 'invalid_coordinates'; END IF;

  IF p_delivery_mode = 'L2' AND (p_origin_shop_id IS NOT NULL OR p_order_id IS NOT NULL) THEN
    RAISE EXCEPTION 'l2_marketplace_reference_forbidden';
  END IF;
  IF p_delivery_mode = 'L3' AND p_origin_shop_id IS NULL THEN
    RAISE EXCEPTION 'l3_origin_shop_required';
  END IF;
  IF p_delivery_mode = 'L3' AND NOT EXISTS (
    SELECT 1 FROM public.shops s
    WHERE s.id = p_origin_shop_id
      AND s.shop_lat IS NOT NULL AND s.shop_lng IS NOT NULL
      AND s.shop_lat BETWEEN -90 AND 90 AND s.shop_lng BETWEEN -180 AND 180
      AND NOT (s.shop_lat = 0 AND s.shop_lng = 0)
  ) THEN
    RAISE EXCEPTION 'l3_origin_shop_coordinates_invalid';
  END IF;
  IF p_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.customer_id = v_customer_id
  ) THEN
    RAISE EXCEPTION 'order_not_accessible';
  END IF;

  INSERT INTO public.delivery_requests (
    customer_id, delivery_mode, order_id, origin_shop_id,
    pickup_address, pickup_latitude, pickup_longitude,
    delivery_address, delivery_latitude, delivery_longitude,
    recipient_phone, instructions
  ) VALUES (
    v_customer_id, p_delivery_mode, p_order_id, p_origin_shop_id,
    btrim(p_pickup_address), p_pickup_latitude, p_pickup_longitude,
    btrim(p_delivery_address), p_delivery_latitude, p_delivery_longitude,
    NULLIF(btrim(p_recipient_phone), ''), NULLIF(btrim(p_instructions), '')
  ) RETURNING id INTO v_request_id;

  RETURN v_request_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_create_delivery_from_request(p_request_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_request public.delivery_requests%rowtype;
  v_delivery_id uuid;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;

  SELECT * INTO v_request FROM public.delivery_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_request_not_found'; END IF;
  IF v_request.status <> 'paid' THEN RAISE EXCEPTION 'delivery_request_not_paid'; END IF;
  IF v_request.delivery_fee IS NULL OR v_request.route_distance_km IS NULL THEN RAISE EXCEPTION 'delivery_request_quote_required'; END IF;
  IF v_request.delivery_id IS NOT NULL THEN RETURN v_request.delivery_id; END IF;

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

REVOKE ALL ON FUNCTION public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_create_delivery_from_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_delivery_from_request(uuid) TO authenticated;

COMMIT;
