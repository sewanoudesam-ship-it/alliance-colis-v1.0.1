BEGIN;

-- L'ancien overload ne reçoit pas p_pickup_contact_phone et peut donc bypasser
-- les validations du contrat courant. Il reste présent pour éviter un DROP
-- destructif, mais son corps échoue fermé et aucun rôle applicatif ne peut l'exécuter.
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
SET search_path = ''
AS $function$
BEGIN
  RAISE EXCEPTION 'delivery_request_rpc_upgrade_required';
END;
$function$;

REVOKE ALL ON FUNCTION public.create_delivery_request_draft(
  text, text, double precision, double precision, text, double precision,
  double precision, text, text, uuid, uuid
) FROM PUBLIC, anon, authenticated, service_role;

-- Le contrat courant garde la signature appelée par le frontend, mais L3
-- utilise exclusivement l'adresse et les coordonnées de la boutique côté serveur.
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
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_customer_id uuid := auth.uid();
  v_request_id uuid;
  v_pickup_contact_phone text := NULLIF(pg_catalog.btrim(p_pickup_contact_phone), '');
  v_pickup_address text;
  v_pickup_latitude double precision;
  v_pickup_longitude double precision;
  v_shop public.shops%ROWTYPE;
BEGIN
  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;
  IF p_delivery_mode IS NULL OR p_delivery_mode NOT IN ('L2', 'L3') THEN
    RAISE EXCEPTION 'invalid_delivery_mode';
  END IF;
  IF NULLIF(pg_catalog.btrim(p_delivery_address), '') IS NULL THEN
    RAISE EXCEPTION 'delivery_address_required';
  END IF;
  IF p_delivery_latitude IS NULL OR p_delivery_longitude IS NULL
    OR p_delivery_latitude NOT BETWEEN -90 AND 90
    OR p_delivery_longitude NOT BETWEEN -180 AND 180
    OR (p_delivery_latitude = 0 AND p_delivery_longitude = 0) THEN
    RAISE EXCEPTION 'invalid_delivery_coordinates';
  END IF;

  IF p_delivery_mode = 'L2' THEN
    v_pickup_address := NULLIF(pg_catalog.btrim(p_pickup_address), '');
    v_pickup_latitude := p_pickup_latitude;
    v_pickup_longitude := p_pickup_longitude;
    IF v_pickup_address IS NULL THEN
      RAISE EXCEPTION 'pickup_address_required';
    END IF;
    IF v_pickup_latitude IS NULL OR v_pickup_longitude IS NULL
      OR v_pickup_latitude NOT BETWEEN -90 AND 90
      OR v_pickup_longitude NOT BETWEEN -180 AND 180
      OR (v_pickup_latitude = 0 AND v_pickup_longitude = 0) THEN
      RAISE EXCEPTION 'invalid_pickup_coordinates';
    END IF;
    IF v_pickup_contact_phone IS NULL THEN
      RAISE EXCEPTION 'l2_pickup_contact_phone_required';
    END IF;
    IF p_origin_shop_id IS NOT NULL OR p_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'l2_marketplace_reference_forbidden';
    END IF;
  ELSE
    -- Le parcours L3 V1 est une course boutique-client autonome. Aucun écran ne
    -- fournit de liaison commande; la refuser tant qu'un fulfillment par boutique
    -- avec paiement et idempotence n'est pas contractuellement implémenté.
    IF p_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'l3_order_link_not_supported';
    END IF;
    IF p_origin_shop_id IS NULL THEN
      RAISE EXCEPTION 'l3_origin_shop_required';
    END IF;

    SELECT s.* INTO v_shop
    FROM public.shops AS s
    WHERE s.id = p_origin_shop_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'l3_origin_shop_unavailable';
    END IF;
    IF v_shop.status IS DISTINCT FROM 'approved'::public.shop_status THEN
      RAISE EXCEPTION 'l3_origin_shop_unavailable';
    END IF;
    IF v_shop.shop_lat IS NULL OR v_shop.shop_lng IS NULL
      OR v_shop.shop_lat NOT BETWEEN -90 AND 90
      OR v_shop.shop_lng NOT BETWEEN -180 AND 180
      OR (v_shop.shop_lat = 0 AND v_shop.shop_lng = 0) THEN
      RAISE EXCEPTION 'l3_origin_shop_coordinates_invalid';
    END IF;

    v_pickup_address := COALESCE(
      NULLIF(pg_catalog.btrim(v_shop.address), ''),
      NULLIF(pg_catalog.btrim(v_shop.name), '')
    );
    IF v_pickup_address IS NULL THEN
      RAISE EXCEPTION 'l3_origin_shop_address_invalid';
    END IF;
    v_pickup_latitude := v_shop.shop_lat;
    v_pickup_longitude := v_shop.shop_lng;
    v_pickup_contact_phone := COALESCE(
      NULLIF(pg_catalog.btrim(v_shop.phone), ''),
      v_pickup_contact_phone
    );
  END IF;

  INSERT INTO public.delivery_requests (
    customer_id, delivery_mode, order_id, origin_shop_id,
    pickup_address, pickup_latitude, pickup_longitude,
    delivery_address, delivery_latitude, delivery_longitude,
    pickup_contact_phone, recipient_phone, instructions
  ) VALUES (
    v_customer_id, p_delivery_mode, p_order_id, p_origin_shop_id,
    v_pickup_address, v_pickup_latitude, v_pickup_longitude,
    pg_catalog.btrim(p_delivery_address), p_delivery_latitude, p_delivery_longitude,
    v_pickup_contact_phone, NULLIF(pg_catalog.btrim(p_recipient_phone), ''),
    NULLIF(pg_catalog.btrim(p_instructions), '')
  )
  RETURNING id INTO v_request_id;

  RETURN v_request_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_delivery_request_draft(
  text, text, double precision, double precision, text, double precision,
  double precision, text, text, text, uuid, uuid
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_delivery_request_draft(
  text, text, double precision, double precision, text, double precision,
  double precision, text, text, text, uuid, uuid
) TO authenticated;

COMMIT;
