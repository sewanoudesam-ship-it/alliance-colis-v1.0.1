-- Alliance Colis V1: server-authoritative route quote before payment.
-- Additive migration: historical orders remain unchanged.
BEGIN;

CREATE TABLE IF NOT EXISTS public.delivery_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  origin_warehouse_id uuid NOT NULL REFERENCES public.warehouses(id),
  delivery_latitude double precision NOT NULL,
  delivery_longitude double precision NOT NULL,
  route_distance_km numeric(10,3) NOT NULL CHECK (route_distance_km >= 0),
  route_duration_seconds integer NOT NULL CHECK (route_duration_seconds >= 0),
  delivery_fee numeric(12,2) NOT NULL CHECK (delivery_fee >= 0),
  provider text NOT NULL CHECK (provider = 'mapbox'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_quotes_coordinates_not_placeholder CHECK (NOT (delivery_latitude = 0 AND delivery_longitude = 0))
);

CREATE INDEX IF NOT EXISTS delivery_quotes_user_active_idx
  ON public.delivery_quotes (user_id, expires_at DESC)
  WHERE consumed_at IS NULL;

ALTER TABLE public.delivery_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.delivery_quotes FROM anon, authenticated;
GRANT SELECT ON TABLE public.delivery_quotes TO authenticated;
DROP POLICY IF EXISTS delivery_quotes_owner_select ON public.delivery_quotes;
CREATE POLICY delivery_quotes_owner_select ON public.delivery_quotes
FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.checkout_cart_with_quote(
  p_delivery_address text,
  p_customer_phone text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_delivery_latitude double precision DEFAULT NULL,
  p_delivery_longitude double precision DEFAULT NULL,
  p_delivery_accuracy_m double precision DEFAULT NULL,
  p_delivery_location_source text DEFAULT 'gps',
  p_delivery_quote_id uuid DEFAULT NULL
)
RETURNS TABLE(order_id uuid, status public.order_status, subtotal numeric, delivery_fee numeric, total_amount numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid := auth.uid();
  v_cart_id uuid;
  v_order_id uuid;
  v_subtotal numeric := 0;
  v_delivery_fee numeric;
  v_route_distance numeric;
  v_quote public.delivery_quotes%rowtype;
  v_item record;
  v_product record;
  v_item_subtotal numeric;
BEGIN
  IF v_customer_id IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NULLIF(btrim(p_delivery_address), '') IS NULL THEN RAISE EXCEPTION 'delivery address is required'; END IF;
  IF p_delivery_latitude IS NULL OR p_delivery_longitude IS NULL THEN RAISE EXCEPTION 'delivery location confirmation required'; END IF;
  IF p_delivery_latitude NOT BETWEEN -90 AND 90 OR p_delivery_longitude NOT BETWEEN -180 AND 180 OR (p_delivery_latitude = 0 AND p_delivery_longitude = 0) THEN RAISE EXCEPTION 'invalid delivery coordinates'; END IF;
  IF p_delivery_accuracy_m IS NOT NULL AND p_delivery_accuracy_m < 0 THEN RAISE EXCEPTION 'invalid delivery accuracy'; END IF;
  IF p_delivery_location_source NOT IN ('gps', 'manual_confirmation', 'geocoded_address') THEN RAISE EXCEPTION 'invalid delivery location source'; END IF;
  IF p_delivery_quote_id IS NULL THEN RAISE EXCEPTION 'delivery route quote required'; END IF;

  SELECT * INTO v_quote
  FROM public.delivery_quotes
  WHERE id = p_delivery_quote_id AND user_id = v_customer_id
  FOR UPDATE;
  IF NOT FOUND OR v_quote.consumed_at IS NOT NULL OR v_quote.expires_at <= now() THEN RAISE EXCEPTION 'delivery route quote expired'; END IF;
  IF abs(v_quote.delivery_latitude - p_delivery_latitude) > 0.00001 OR abs(v_quote.delivery_longitude - p_delivery_longitude) > 0.00001 THEN RAISE EXCEPTION 'delivery route quote coordinates mismatch'; END IF;

  v_delivery_fee := v_quote.delivery_fee;
  v_route_distance := v_quote.route_distance_km;

  SELECT c.id INTO v_cart_id FROM public.carts AS c WHERE c.user_id = v_customer_id FOR UPDATE;
  IF v_cart_id IS NULL THEN RAISE EXCEPTION 'cart does not exist'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cart_items AS ci WHERE ci.cart_id = v_cart_id) THEN RAISE EXCEPTION 'cart is empty'; END IF;

  INSERT INTO public.orders (
    customer_id, status, subtotal, delivery_fee, total_amount, delivery_address,
    delivery_distance_km, delivery_latitude, delivery_longitude, delivery_accuracy_m,
    delivery_location_source, delivery_location_confirmed_at, customer_phone, notes
  ) VALUES (
    v_customer_id, 'payment_pending'::public.order_status, 0, v_delivery_fee, v_delivery_fee,
    btrim(p_delivery_address), v_route_distance, p_delivery_latitude, p_delivery_longitude,
    p_delivery_accuracy_m, p_delivery_location_source, now(), NULLIF(btrim(p_customer_phone), ''), NULLIF(btrim(p_notes), '')
  ) RETURNING id INTO v_order_id;

  FOR v_item IN SELECT ci.product_id, ci.quantity FROM public.cart_items AS ci WHERE ci.cart_id = v_cart_id ORDER BY ci.id LOOP
    SELECT p.id, p.shop_id, p.name, p.price, p.stock_quantity, p.reserved_quantity,
           p.status AS product_status, s.status AS shop_status
      INTO v_product
      FROM public.products AS p JOIN public.shops AS s ON s.id = p.shop_id
      WHERE p.id = v_item.product_id FOR UPDATE OF p, s;
    IF v_product.id IS NULL THEN RAISE EXCEPTION 'product % does not exist', v_item.product_id; END IF;
    IF v_product.product_status <> 'approved'::public.product_status THEN RAISE EXCEPTION 'product % is not approved', v_item.product_id; END IF;
    IF v_product.shop_status <> 'approved'::public.shop_status THEN RAISE EXCEPTION 'shop for product % is not approved', v_item.product_id; END IF;
    IF v_item.quantity <= 0 THEN RAISE EXCEPTION 'invalid quantity for product %', v_item.product_id; END IF;
    IF COALESCE(v_product.stock_quantity, 0) - COALESCE(v_product.reserved_quantity, 0) < v_item.quantity THEN RAISE EXCEPTION 'insufficient stock for product %', v_item.product_id; END IF;
    v_item_subtotal := v_product.price * v_item.quantity;
    v_subtotal := v_subtotal + v_item_subtotal;
    INSERT INTO public.order_items (order_id, product_id, shop_id, product_name, quantity, unit_price, subtotal)
      VALUES (v_order_id, v_product.id, v_product.shop_id, v_product.name, v_item.quantity, v_product.price, v_item_subtotal);
  END LOOP;
  IF v_subtotal <= 0 THEN RAISE EXCEPTION 'cart total must be positive'; END IF;

  UPDATE public.orders
  SET subtotal = v_subtotal, total_amount = v_subtotal + v_delivery_fee, updated_at = now()
  WHERE id = v_order_id;
  DELETE FROM public.cart_items WHERE cart_id = v_cart_id;
  UPDATE public.delivery_quotes SET consumed_at = now() WHERE id = p_delivery_quote_id;

  RETURN QUERY SELECT o.id, o.status, o.subtotal, o.delivery_fee, o.total_amount
  FROM public.orders AS o WHERE o.id = v_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.checkout_cart_with_quote(text, text, text, double precision, double precision, double precision, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.checkout_cart_with_quote(text, text, text, double precision, double precision, double precision, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.checkout_cart(text, text, text, double precision, double precision, double precision, text) FROM PUBLIC, anon, authenticated;

COMMIT;
