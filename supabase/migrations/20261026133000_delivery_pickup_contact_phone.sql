BEGIN;

ALTER TABLE public.delivery_requests
  ADD COLUMN IF NOT EXISTS pickup_contact_phone text;

COMMENT ON COLUMN public.delivery_requests.pickup_contact_phone IS
  'Contact opérationnel du point de collecte, distinct du destinataire et du payeur.';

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
  v_pickup_contact_phone text;
BEGIN
  IF v_customer_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_delivery_mode NOT IN ('L2', 'L3') THEN RAISE EXCEPTION 'invalid_delivery_mode'; END IF;
  IF NULLIF(btrim(p_pickup_address), '') IS NULL OR NULLIF(btrim(p_delivery_address), '') IS NULL THEN RAISE EXCEPTION 'addresses_required'; END IF;
  IF p_pickup_latitude IS NULL OR p_pickup_longitude IS NULL OR p_delivery_latitude IS NULL OR p_delivery_longitude IS NULL THEN RAISE EXCEPTION 'coordinates_required'; END IF;
  IF p_pickup_latitude NOT BETWEEN -90 AND 90 OR p_pickup_longitude NOT BETWEEN -180 AND 180 OR p_delivery_latitude NOT BETWEEN -90 AND 90 OR p_delivery_longitude NOT BETWEEN -180 AND 180 OR (p_pickup_latitude = 0 AND p_pickup_longitude = 0) OR (p_delivery_latitude = 0 AND p_delivery_longitude = 0) THEN RAISE EXCEPTION 'invalid_coordinates'; END IF;
  IF p_delivery_mode = 'L2' AND (p_origin_shop_id IS NOT NULL OR p_order_id IS NOT NULL) THEN RAISE EXCEPTION 'l2_marketplace_reference_forbidden'; END IF;
  IF p_delivery_mode = 'L3' AND p_origin_shop_id IS NULL THEN RAISE EXCEPTION 'l3_origin_shop_required'; END IF;
  IF p_delivery_mode = 'L3' AND NOT EXISTS (
    SELECT 1 FROM public.shops s
    WHERE s.id = p_origin_shop_id
      AND s.shop_lat IS NOT NULL AND s.shop_lng IS NOT NULL
      AND s.shop_lat BETWEEN -90 AND 90 AND s.shop_lng BETWEEN -180 AND 180
      AND NOT (s.shop_lat = 0 AND s.shop_lng = 0)
  ) THEN RAISE EXCEPTION 'l3_origin_shop_coordinates_invalid'; END IF;
  IF p_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.customer_id = v_customer_id
  ) THEN RAISE EXCEPTION 'order_not_accessible'; END IF;

  IF p_delivery_mode = 'L3' THEN
    SELECT NULLIF(btrim(s.phone), '') INTO v_pickup_contact_phone
    FROM public.shops s WHERE s.id = p_origin_shop_id;
  ELSE
    SELECT COALESCE(NULLIF(btrim(p.phone), ''), NULLIF(btrim(u.phone), ''))
      INTO v_pickup_contact_phone
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE u.id = v_customer_id;
  END IF;

  INSERT INTO public.delivery_requests (
    customer_id, delivery_mode, order_id, origin_shop_id,
    pickup_address, pickup_latitude, pickup_longitude,
    delivery_address, delivery_latitude, delivery_longitude,
    pickup_contact_phone, recipient_phone, instructions
  ) VALUES (
    v_customer_id, p_delivery_mode, p_order_id, p_origin_shop_id,
    btrim(p_pickup_address), p_pickup_latitude, p_pickup_longitude,
    btrim(p_delivery_address), p_delivery_latitude, p_delivery_longitude,
    v_pickup_contact_phone, NULLIF(btrim(p_recipient_phone), ''), NULLIF(btrim(p_instructions), '')
  ) RETURNING id INTO v_request_id;
  RETURN v_request_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, uuid, uuid) TO authenticated;

UPDATE public.delivery_requests r
SET pickup_contact_phone = CASE
  WHEN r.delivery_mode = 'L3' THEN (SELECT NULLIF(btrim(s.phone), '') FROM public.shops s WHERE s.id = r.origin_shop_id)
  ELSE (SELECT COALESCE(NULLIF(btrim(p.phone), ''), NULLIF(btrim(u.phone), '')) FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = r.customer_id)
END
WHERE r.pickup_contact_phone IS NULL;

COMMIT;
