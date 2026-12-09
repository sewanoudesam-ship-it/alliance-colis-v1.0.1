BEGIN;

-- Alliance Colis V1: contacts opérationnels obligatoires et fenêtre de réclamation.
-- Migration additive : les commandes et dossiers historiques restent inchangés.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS pickup_contact_phone text,
  ADD COLUMN IF NOT EXISTS recipient_phone text;

COMMENT ON COLUMN public.orders.pickup_contact_phone IS
  'Contact opérationnel du lieu de collecte, distinct du payeur Mobile Money.';
COMMENT ON COLUMN public.orders.recipient_phone IS
  'Contact opérationnel du lieu de livraison, distinct du payeur Mobile Money.';

-- L’ancien contrat ne reçoit pas les deux contacts et ne doit pas pouvoir contourner
-- la nouvelle règle par un appel direct.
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
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  RAISE EXCEPTION 'checkout_contact_fields_required';
END;
$function$;

REVOKE ALL ON FUNCTION public.checkout_cart_with_quote(text, text, text, double precision, double precision, double precision, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.checkout_cart_with_quote(
  p_delivery_address text,
  p_customer_phone text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_delivery_latitude double precision DEFAULT NULL,
  p_delivery_longitude double precision DEFAULT NULL,
  p_delivery_accuracy_m double precision DEFAULT NULL,
  p_delivery_location_source text DEFAULT 'gps',
  p_delivery_quote_id uuid DEFAULT NULL,
  p_pickup_contact_phone text DEFAULT NULL,
  p_recipient_phone text DEFAULT NULL
)
RETURNS TABLE(order_id uuid, status public.order_status, subtotal numeric, delivery_fee numeric, total_amount numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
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
  v_pickup_phone text := NULLIF(pg_catalog.btrim(p_pickup_contact_phone), '');
  v_recipient_phone text := NULLIF(pg_catalog.btrim(p_recipient_phone), '');
  v_normalized_phone text;
BEGIN
  IF v_customer_id IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NULLIF(pg_catalog.btrim(p_delivery_address), '') IS NULL THEN RAISE EXCEPTION 'delivery address is required'; END IF;

  v_normalized_phone := pg_catalog.regexp_replace(COALESCE(v_pickup_phone, ''), '[^0-9]', '', 'g');
  IF v_normalized_phone LIKE '225%' THEN v_normalized_phone := substring(v_normalized_phone FROM 4); END IF;
  IF v_pickup_phone IS NULL OR v_normalized_phone !~ '^0[157][0-9]{8}$' THEN
    RAISE EXCEPTION 'pickup_contact_phone_required_or_invalid';
  END IF;

  v_normalized_phone := pg_catalog.regexp_replace(COALESCE(v_recipient_phone, ''), '[^0-9]', '', 'g');
  IF v_normalized_phone LIKE '225%' THEN v_normalized_phone := substring(v_normalized_phone FROM 4); END IF;
  IF v_recipient_phone IS NULL OR v_normalized_phone !~ '^0[157][0-9]{8}$' THEN
    RAISE EXCEPTION 'recipient_phone_required_or_invalid';
  END IF;

  IF p_delivery_latitude IS NULL OR p_delivery_longitude IS NULL THEN RAISE EXCEPTION 'delivery location confirmation required'; END IF;
  IF p_delivery_latitude NOT BETWEEN -90 AND 90 OR p_delivery_longitude NOT BETWEEN -180 AND 180 OR (p_delivery_latitude = 0 AND p_delivery_longitude = 0) THEN RAISE EXCEPTION 'invalid delivery coordinates'; END IF;
  IF p_delivery_accuracy_m IS NOT NULL AND (p_delivery_accuracy_m < 0 OR p_delivery_accuracy_m > 10000) THEN RAISE EXCEPTION 'invalid delivery accuracy'; END IF;
  IF p_delivery_location_source NOT IN ('gps', 'manual_confirmation', 'geocoded_address') THEN RAISE EXCEPTION 'invalid delivery location source'; END IF;
  IF p_delivery_location_source = 'gps' AND (p_delivery_accuracy_m IS NULL OR p_delivery_accuracy_m > 1000) THEN RAISE EXCEPTION 'delivery_gps_accuracy_insufficient'; END IF;
  IF p_delivery_quote_id IS NULL THEN RAISE EXCEPTION 'delivery route quote required'; END IF;

  SELECT * INTO v_quote FROM public.delivery_quotes WHERE id = p_delivery_quote_id AND user_id = v_customer_id FOR UPDATE;
  IF NOT FOUND OR v_quote.consumed_at IS NOT NULL OR v_quote.expires_at <= pg_catalog.now() THEN RAISE EXCEPTION 'delivery route quote expired'; END IF;
  IF abs(v_quote.delivery_latitude - p_delivery_latitude) > 0.00001 OR abs(v_quote.delivery_longitude - p_delivery_longitude) > 0.00001 THEN RAISE EXCEPTION 'delivery route quote coordinates mismatch'; END IF;
  IF v_quote.delivery_location_source IS NOT NULL AND v_quote.delivery_location_source <> p_delivery_location_source THEN RAISE EXCEPTION 'delivery location source mismatch'; END IF;
  IF v_quote.delivery_accuracy_m IS NOT NULL AND p_delivery_accuracy_m IS NOT NULL AND abs(v_quote.delivery_accuracy_m - p_delivery_accuracy_m) > 0.5 THEN RAISE EXCEPTION 'delivery accuracy mismatch'; END IF;
  IF p_delivery_location_source = 'geocoded_address' AND COALESCE(v_quote.delivery_geocode_metadata ->> 'match_confidence', '') IN ('low', 'medium') THEN RAISE EXCEPTION 'delivery_location_manual_confirmation_required'; END IF;

  v_delivery_fee := v_quote.delivery_fee;
  v_route_distance := v_quote.route_distance_km;
  SELECT c.id INTO v_cart_id FROM public.carts AS c WHERE c.user_id = v_customer_id FOR UPDATE;
  IF v_cart_id IS NULL THEN RAISE EXCEPTION 'cart does not exist'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cart_items AS ci WHERE ci.cart_id = v_cart_id) THEN RAISE EXCEPTION 'cart is empty'; END IF;

  INSERT INTO public.orders (
    customer_id, status, subtotal, delivery_fee, total_amount, delivery_address,
    delivery_distance_km, delivery_latitude, delivery_longitude, delivery_accuracy_m,
    delivery_location_source, delivery_location_confirmed_at, delivery_geocode_metadata,
    customer_phone, pickup_contact_phone, recipient_phone, notes
  ) VALUES (
    v_customer_id, 'payment_pending'::public.order_status, 0, v_delivery_fee, v_delivery_fee,
    pg_catalog.btrim(p_delivery_address), v_route_distance, p_delivery_latitude, p_delivery_longitude,
    p_delivery_accuracy_m, p_delivery_location_source, pg_catalog.now(), v_quote.delivery_geocode_metadata,
    NULLIF(pg_catalog.btrim(p_customer_phone), ''), v_pickup_phone, v_recipient_phone, NULLIF(pg_catalog.btrim(p_notes), '')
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
  UPDATE public.orders SET subtotal = v_subtotal, total_amount = v_subtotal + v_delivery_fee, updated_at = pg_catalog.now() WHERE id = v_order_id;
  DELETE FROM public.cart_items WHERE cart_id = v_cart_id;
  UPDATE public.delivery_quotes SET consumed_at = pg_catalog.now() WHERE id = p_delivery_quote_id;
  RETURN QUERY SELECT o.id, o.status, o.subtotal, o.delivery_fee, o.total_amount FROM public.orders AS o WHERE o.id = v_order_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.checkout_cart_with_quote(text, text, text, double precision, double precision, double precision, text, uuid, text, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.checkout_cart_with_quote(text, text, text, double precision, double precision, double precision, text, uuid, text, text)
  TO authenticated;

-- Course : l’ancien overload reste présent uniquement pour produire une erreur fermée.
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
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  RAISE EXCEPTION 'delivery_contact_fields_required';
END;
$function$;

REVOKE ALL ON FUNCTION public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_delivery_request_draft(
  p_delivery_mode text,
  p_pickup_address text,
  p_pickup_latitude double precision,
  p_pickup_longitude double precision,
  p_delivery_address text,
  p_delivery_latitude double precision,
  p_delivery_longitude double precision,
  p_pickup_contact_phone text,
  p_recipient_phone text DEFAULT NULL,
  p_instructions text DEFAULT NULL,
  p_origin_shop_id uuid DEFAULT NULL,
  p_order_id uuid DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_customer_id uuid := auth.uid();
  v_request_id uuid;
  v_pickup_contact_phone text := NULLIF(pg_catalog.btrim(p_pickup_contact_phone), '');
  v_recipient_phone text := NULLIF(pg_catalog.btrim(p_recipient_phone), '');
  v_pickup_address text;
  v_pickup_latitude double precision;
  v_pickup_longitude double precision;
  v_shop public.shops%ROWTYPE;
  v_normalized_phone text;
BEGIN
  IF v_customer_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_delivery_mode IS NULL OR p_delivery_mode NOT IN ('L2', 'L3') THEN RAISE EXCEPTION 'invalid_delivery_mode'; END IF;

  v_normalized_phone := pg_catalog.regexp_replace(COALESCE(v_pickup_contact_phone, ''), '[^0-9]', '', 'g');
  IF v_normalized_phone LIKE '225%' THEN v_normalized_phone := substring(v_normalized_phone FROM 4); END IF;
  IF v_pickup_contact_phone IS NULL OR v_normalized_phone !~ '^0[157][0-9]{8}$' THEN RAISE EXCEPTION 'pickup_contact_phone_required_or_invalid'; END IF;
  v_normalized_phone := pg_catalog.regexp_replace(COALESCE(v_recipient_phone, ''), '[^0-9]', '', 'g');
  IF v_normalized_phone LIKE '225%' THEN v_normalized_phone := substring(v_normalized_phone FROM 4); END IF;
  IF v_recipient_phone IS NULL OR v_normalized_phone !~ '^0[157][0-9]{8}$' THEN RAISE EXCEPTION 'recipient_phone_required_or_invalid'; END IF;

  IF NULLIF(pg_catalog.btrim(p_delivery_address), '') IS NULL THEN RAISE EXCEPTION 'delivery_address_required'; END IF;
  IF p_delivery_latitude IS NULL OR p_delivery_longitude IS NULL OR p_delivery_latitude NOT BETWEEN -90 AND 90 OR p_delivery_longitude NOT BETWEEN -180 AND 180 OR (p_delivery_latitude = 0 AND p_delivery_longitude = 0) THEN RAISE EXCEPTION 'invalid_delivery_coordinates'; END IF;

  IF p_delivery_mode = 'L2' THEN
    v_pickup_address := NULLIF(pg_catalog.btrim(p_pickup_address), '');
    v_pickup_latitude := p_pickup_latitude;
    v_pickup_longitude := p_pickup_longitude;
    IF v_pickup_address IS NULL THEN RAISE EXCEPTION 'pickup_address_required'; END IF;
    IF v_pickup_latitude IS NULL OR v_pickup_longitude IS NULL OR v_pickup_latitude NOT BETWEEN -90 AND 90 OR v_pickup_longitude NOT BETWEEN -180 AND 180 OR (v_pickup_latitude = 0 AND v_pickup_longitude = 0) THEN RAISE EXCEPTION 'invalid_pickup_coordinates'; END IF;
    IF p_origin_shop_id IS NOT NULL OR p_order_id IS NOT NULL THEN RAISE EXCEPTION 'l2_marketplace_reference_forbidden'; END IF;
  ELSE
    IF p_order_id IS NOT NULL THEN RAISE EXCEPTION 'l3_order_link_not_supported'; END IF;
    IF p_origin_shop_id IS NULL THEN RAISE EXCEPTION 'l3_origin_shop_required'; END IF;
    SELECT s.* INTO v_shop FROM public.shops AS s WHERE s.id = p_origin_shop_id FOR SHARE;
    IF NOT FOUND OR v_shop.status IS DISTINCT FROM 'approved'::public.shop_status THEN RAISE EXCEPTION 'l3_origin_shop_unavailable'; END IF;
    IF v_shop.shop_lat IS NULL OR v_shop.shop_lng IS NULL OR v_shop.shop_lat NOT BETWEEN -90 AND 90 OR v_shop.shop_lng NOT BETWEEN -180 AND 180 OR (v_shop.shop_lat = 0 AND v_shop.shop_lng = 0) THEN RAISE EXCEPTION 'l3_origin_shop_coordinates_invalid'; END IF;
    v_pickup_address := COALESCE(NULLIF(pg_catalog.btrim(v_shop.address), ''), NULLIF(pg_catalog.btrim(v_shop.name), ''));
    IF v_pickup_address IS NULL THEN RAISE EXCEPTION 'l3_origin_shop_address_invalid'; END IF;
    v_pickup_latitude := v_shop.shop_lat;
    v_pickup_longitude := v_shop.shop_lng;
  END IF;

  INSERT INTO public.delivery_requests (
    customer_id, delivery_mode, order_id, origin_shop_id, pickup_address, pickup_latitude, pickup_longitude,
    delivery_address, delivery_latitude, delivery_longitude, pickup_contact_phone, recipient_phone, instructions
  ) VALUES (
    v_customer_id, p_delivery_mode, p_order_id, p_origin_shop_id, v_pickup_address, v_pickup_latitude, v_pickup_longitude,
    pg_catalog.btrim(p_delivery_address), p_delivery_latitude, p_delivery_longitude, v_pickup_contact_phone, v_recipient_phone,
    NULLIF(pg_catalog.btrim(p_instructions), '')
  ) RETURNING id INTO v_request_id;
  RETURN v_request_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, text, uuid, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, text, uuid, uuid)
  TO authenticated;

-- Réclamation : seuls les dossiers liés à une livraison remise sont soumis à la
-- fenêtre. La source est delivered_at, puis confirmed_at pour les historiques.
CREATE OR REPLACE FUNCTION public.create_support_ticket(
  p_category text,
  p_priority text,
  p_subject text,
  p_description text,
  p_order_id uuid DEFAULT NULL,
  p_delivery_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $function$
DECLARE
  v_id uuid;
  v_customer_id uuid := auth.uid();
  v_delivery_id uuid := p_delivery_id;
  v_order_id uuid := p_order_id;
  v_delivered_at timestamptz;
BEGIN
  IF v_customer_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF length(trim(coalesce(p_subject, ''))) < 5 THEN RAISE EXCEPTION 'subject_too_short'; END IF;
  IF length(trim(coalesce(p_description, ''))) < 10 THEN RAISE EXCEPTION 'description_too_short'; END IF;

  IF p_category = 'refund_request' THEN
    IF v_delivery_id IS NOT NULL THEN
      SELECT d.order_id, COALESCE(d.delivered_at, CASE WHEN d.status::text = 'delivered' OR d.completed IS TRUE THEN d.confirmed_at END)
        INTO v_order_id, v_delivered_at
      FROM public.deliveries d
      WHERE d.id = v_delivery_id
        AND (d.order_id IN (SELECT o.id FROM public.orders o WHERE o.customer_id = v_customer_id)
          OR EXISTS (SELECT 1 FROM public.delivery_requests dr WHERE dr.delivery_id = d.id AND dr.customer_id = v_customer_id))
      LIMIT 1;
    ELSIF v_order_id IS NOT NULL THEN
      SELECT d.id, COALESCE(d.delivered_at, CASE WHEN d.status::text = 'delivered' OR d.completed IS TRUE THEN d.confirmed_at END)
        INTO v_delivery_id, v_delivered_at
      FROM public.deliveries d
      JOIN public.orders o ON o.id = d.order_id
      WHERE d.order_id = v_order_id AND o.customer_id = v_customer_id
      ORDER BY d.delivered_at DESC NULLS LAST, d.confirmed_at DESC NULLS LAST, d.created_at DESC
      LIMIT 1;
    END IF;
    IF v_delivery_id IS NULL OR v_delivered_at IS NULL THEN RAISE EXCEPTION 'claim_delivery_timestamp_unavailable'; END IF;
    IF pg_catalog.now() > v_delivered_at + interval '24 hours' THEN RAISE EXCEPTION 'claim_window_expired'; END IF;
  END IF;

  IF p_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.customer_id = v_customer_id) THEN RAISE EXCEPTION 'order_not_accessible'; END IF;
  IF p_delivery_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.deliveries d
    WHERE d.id = p_delivery_id
      AND (d.order_id IN (SELECT o.id FROM public.orders o WHERE o.customer_id = v_customer_id)
        OR EXISTS (SELECT 1 FROM public.delivery_requests dr WHERE dr.delivery_id = d.id AND dr.customer_id = v_customer_id))
  ) THEN RAISE EXCEPTION 'delivery_not_accessible'; END IF;

  INSERT INTO public.support_tickets(user_id, order_id, delivery_id, category, priority, status, subject, description)
  VALUES (v_customer_id, p_order_id, p_delivery_id, p_category, coalesce(p_priority, 'normal'), 'open', trim(p_subject), trim(p_description))
  RETURNING id INTO v_id;
  INSERT INTO public.support_history(ticket_id, actor_id, new_status, note)
  VALUES (v_id, v_customer_id, 'open', 'Réclamation créée par le client.');
  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_support_ticket(text, text, text, text, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_support_ticket(text, text, text, text, uuid, uuid) TO authenticated;

COMMIT;
