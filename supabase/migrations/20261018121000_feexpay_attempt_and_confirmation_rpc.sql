-- Lot 4 — claims atomiques et confirmation protégée contre les doubles paiements.
-- Seul service_role peut appeler ces fonctions; les Edge Functions authentifient
-- l’utilisateur et transmettent son UUID au claim.

BEGIN;

CREATE OR REPLACE FUNCTION public.claim_feexpay_payment(
  p_order_id uuid,
  p_delivery_request_id uuid,
  p_user_id uuid,
  p_network text
)
RETURNS TABLE(
  payment_id uuid,
  payment_status public.payment_status,
  transaction_reference text,
  amount numeric,
  should_create boolean,
  reconciliation_required boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  subject_id uuid;
  owner_id uuid;
  subject_status text;
  expected_amount numeric;
  existing_payment public.payments;
  callback_value text;
  verified_terminal boolean;
BEGIN
  IF (p_order_id IS NULL) = (p_delivery_request_id IS NULL) THEN
    RAISE EXCEPTION 'PAYMENT_SUBJECT_REQUIRED';
  END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'PAYMENT_USER_REQUIRED'; END IF;
  IF p_network NOT IN ('mtn_ci', 'moov_ci', 'orange_ci', 'wave_ci') THEN
    RAISE EXCEPTION 'PAYMENT_NETWORK_UNSUPPORTED';
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT o.customer_id, o.status::text, o.total_amount
      INTO owner_id, subject_status, expected_amount
    FROM public.orders AS o
    WHERE o.id = p_order_id
    FOR UPDATE;
    subject_id := p_order_id;
  ELSE
    SELECT d.customer_id, d.status::text, d.delivery_fee
      INTO owner_id, subject_status, expected_amount
    FROM public.delivery_requests AS d
    WHERE d.id = p_delivery_request_id
    FOR UPDATE;
    subject_id := p_delivery_request_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_NOT_FOUND'; END IF;
  IF owner_id <> p_user_id THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_FORBIDDEN'; END IF;
  IF expected_amount IS NULL OR expected_amount <= 0 OR expected_amount <> pg_catalog.trunc(expected_amount) THEN
    RAISE EXCEPTION 'PAYMENT_AMOUNT_INVALID';
  END IF;
  callback_value := subject_id::text;

  -- Un paiement payé plus ancien reste une autorité, même si une ligne plus
  -- récente a été créée par un ancien flux ou un incident de reprise.
  IF p_order_id IS NOT NULL THEN
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.order_id = p_order_id AND p.provider = 'feexpay'
      AND p.status = 'paid'::public.payment_status
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.delivery_request_id = p_delivery_request_id AND p.provider = 'feexpay'
      AND p.status = 'paid'::public.payment_status
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  END IF;
  IF FOUND THEN
    IF existing_payment.user_id <> p_user_id THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_FORBIDDEN'; END IF;
    IF existing_payment.amount <> expected_amount THEN RAISE EXCEPTION 'PAYMENT_AMOUNT_MISMATCH'; END IF;
    RETURN QUERY SELECT existing_payment.id, existing_payment.status, existing_payment.transaction_reference, existing_payment.amount, FALSE, FALSE;
    RETURN;
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.order_id = p_order_id AND p.provider = 'feexpay'
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.delivery_request_id = p_delivery_request_id AND p.provider = 'feexpay'
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF FOUND THEN
    IF existing_payment.user_id <> p_user_id THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_FORBIDDEN'; END IF;
    IF existing_payment.amount <> expected_amount THEN RAISE EXCEPTION 'PAYMENT_AMOUNT_MISMATCH'; END IF;
    IF existing_payment.status = 'paid'::public.payment_status THEN
      RETURN QUERY SELECT existing_payment.id, existing_payment.status, existing_payment.transaction_reference, existing_payment.amount, FALSE, FALSE;
      RETURN;
    END IF;

    IF existing_payment.status IN ('pending'::public.payment_status, 'processing'::public.payment_status, 'reconciliation_pending'::public.payment_status) THEN
      RETURN QUERY SELECT
        existing_payment.id,
        CASE WHEN existing_payment.transaction_reference IS NULL THEN 'reconciliation_pending'::public.payment_status ELSE existing_payment.status END,
        existing_payment.transaction_reference,
        existing_payment.amount,
        FALSE,
        existing_payment.transaction_reference IS NULL;
      RETURN;
    END IF;

    IF existing_payment.status IN ('failed'::public.payment_status, 'cancelled'::public.payment_status) THEN
      verified_terminal := existing_payment.transaction_reference IS NOT NULL
        AND existing_payment.provider_response ->> 'provider_status_verified' = 'true'
        AND existing_payment.provider_response ->> 'reference' = existing_payment.transaction_reference
        AND existing_payment.provider_response ->> 'callback_info' = callback_value
        AND existing_payment.provider_response ->> 'status' IN ('FAILED', 'FAILURE', 'CANCELLED', 'CANCELED');
      IF NOT COALESCE(verified_terminal, FALSE) THEN
        RETURN QUERY SELECT existing_payment.id, 'reconciliation_pending'::public.payment_status, existing_payment.transaction_reference, existing_payment.amount, FALSE, TRUE;
        RETURN;
      END IF;
    ELSIF existing_payment.status = 'refunded'::public.payment_status THEN
      RAISE EXCEPTION 'PAYMENT_REFUNDED_NOT_RETRYABLE';
    ELSE
      RETURN QUERY SELECT existing_payment.id, 'reconciliation_pending'::public.payment_status, existing_payment.transaction_reference, existing_payment.amount, FALSE, TRUE;
      RETURN;
    END IF;
  END IF;

  IF p_order_id IS NOT NULL AND subject_status NOT IN ('pending', 'payment_pending') THEN
    RAISE EXCEPTION 'ORDER_NOT_PAYABLE';
  END IF;
  IF p_delivery_request_id IS NOT NULL AND subject_status <> 'quoted' THEN
    RAISE EXCEPTION 'DELIVERY_REQUEST_NOT_PAYABLE';
  END IF;

  INSERT INTO public.payments(
    order_id, delivery_request_id, user_id, provider, amount, status, payment_method, provider_response
  ) VALUES (
    p_order_id,
    p_delivery_request_id,
    p_user_id,
    'feexpay',
    expected_amount,
    'reconciliation_pending'::public.payment_status,
    p_network,
    pg_catalog.jsonb_build_object(
      'provider', 'feexpay',
      'network', p_network,
      'state', 'request_claimed',
      'callback_info', callback_value
    )
  )
  RETURNING * INTO existing_payment;

  RETURN QUERY SELECT existing_payment.id, existing_payment.status, existing_payment.transaction_reference, existing_payment.amount, TRUE, FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_feexpay_payment(
  p_payment_id uuid,
  p_reference text,
  p_amount numeric,
  p_callback_info text,
  p_provider_status text
)
RETURNS TABLE(outcome text, current_status public.payment_status)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payment public.payments;
  v_order_status text;
  v_delivery_status text;
  expected_callback text;
BEGIN
  SELECT p.* INTO v_payment
  FROM public.payments AS p
  WHERE p.id = p_payment_id
  FOR UPDATE;
  IF NOT FOUND OR v_payment.provider <> 'feexpay' THEN RAISE EXCEPTION 'FEEXPAY_PAYMENT_NOT_FOUND'; END IF;

  IF p_provider_status NOT IN ('SUCCESSFUL', 'SUCCESS', 'PAID') THEN
    RAISE EXCEPTION 'FEEXPAY_STATUS_NOT_SUCCESSFUL';
  END IF;
  IF p_reference IS NULL OR pg_catalog.btrim(p_reference) = '' OR p_amount IS NULL OR p_amount <= 0 OR p_callback_info IS NULL THEN
    RAISE EXCEPTION 'FEEXPAY_PROVIDER_DATA_REQUIRED';
  END IF;
  expected_callback := COALESCE(v_payment.order_id, v_payment.delivery_request_id)::text;
  IF v_payment.transaction_reference IS DISTINCT FROM p_reference
     OR v_payment.amount IS DISTINCT FROM p_amount
     OR expected_callback IS DISTINCT FROM p_callback_info THEN
    RAISE EXCEPTION 'FEEXPAY_PROVIDER_DATA_MISMATCH';
  END IF;
  IF v_payment.status = 'paid'::public.payment_status THEN
    IF v_payment.delivery_request_id IS NOT NULL THEN
      PERFORM public.fulfill_paid_delivery_request(v_payment.delivery_request_id, v_payment.id);
    END IF;
    RETURN QUERY SELECT 'already_confirmed'::text, v_payment.status;
    RETURN;
  END IF;

  IF v_payment.order_id IS NOT NULL THEN
    SELECT o.status::text INTO v_order_status
    FROM public.orders AS o WHERE o.id = v_payment.order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_ORDER_NOT_FOUND'; END IF;
    IF v_order_status NOT IN ('pending', 'payment_pending') THEN
      IF EXISTS (
        SELECT 1 FROM public.payments AS p2
        WHERE p2.order_id = v_payment.order_id AND p2.id <> v_payment.id
          AND p2.status = 'paid'::public.payment_status
      ) THEN
        UPDATE public.payments AS p
        SET status = 'reconciliation_pending'::public.payment_status,
            provider_response = COALESCE(p.provider_response, '{}'::jsonb) || pg_catalog.jsonb_build_object(
              'duplicate_payment_conflict', TRUE,
              'provider_status_verified', TRUE,
              'reference', p_reference,
              'amount', p_amount,
              'callback_info', p_callback_info,
              'status', p_provider_status,
              'reconciled_by', 'feexpay_status_api'
            ),
            updated_at = pg_catalog.now()
        WHERE p.id = v_payment.id AND p.status <> 'paid'::public.payment_status;
        RETURN QUERY SELECT 'duplicate_payment_conflict'::text, 'reconciliation_pending'::public.payment_status;
        RETURN;
      END IF;
      RAISE EXCEPTION 'ORDER_NOT_PAYABLE_FOR_PAYMENT_CONFIRMATION';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.payments AS p2
      WHERE p2.order_id = v_payment.order_id AND p2.id <> v_payment.id
        AND p2.status = 'paid'::public.payment_status
    ) THEN
      UPDATE public.payments AS p
      SET status = 'reconciliation_pending'::public.payment_status,
          provider_response = COALESCE(p.provider_response, '{}'::jsonb) || pg_catalog.jsonb_build_object(
            'duplicate_payment_conflict', TRUE,
            'provider_status_verified', TRUE,
            'reference', p_reference,
            'amount', p_amount,
            'callback_info', p_callback_info,
            'status', p_provider_status,
            'reconciled_by', 'feexpay_status_api'
          ),
          updated_at = pg_catalog.now()
      WHERE p.id = v_payment.id AND p.status <> 'paid'::public.payment_status;
      RETURN QUERY SELECT 'duplicate_payment_conflict'::text, 'reconciliation_pending'::public.payment_status;
      RETURN;
    END IF;
  ELSE
    SELECT d.status::text INTO v_delivery_status
    FROM public.delivery_requests AS d WHERE d.id = v_payment.delivery_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_DELIVERY_REQUEST_NOT_FOUND'; END IF;
    IF v_delivery_status <> 'quoted' THEN
      IF EXISTS (
        SELECT 1 FROM public.payments AS p2
        WHERE p2.delivery_request_id = v_payment.delivery_request_id AND p2.id <> v_payment.id
          AND p2.status = 'paid'::public.payment_status
      ) THEN
        UPDATE public.payments AS p
        SET status = 'reconciliation_pending'::public.payment_status,
            provider_response = COALESCE(p.provider_response, '{}'::jsonb) || pg_catalog.jsonb_build_object(
              'duplicate_payment_conflict', TRUE,
              'provider_status_verified', TRUE,
              'reference', p_reference,
              'amount', p_amount,
              'callback_info', p_callback_info,
              'status', p_provider_status,
              'reconciled_by', 'feexpay_status_api'
            ),
            updated_at = pg_catalog.now()
        WHERE p.id = v_payment.id AND p.status <> 'paid'::public.payment_status;
        RETURN QUERY SELECT 'duplicate_payment_conflict'::text, 'reconciliation_pending'::public.payment_status;
        RETURN;
      END IF;
      RAISE EXCEPTION 'DELIVERY_REQUEST_NOT_PAYABLE_FOR_PAYMENT_CONFIRMATION';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.payments AS p2
      WHERE p2.delivery_request_id = v_payment.delivery_request_id AND p2.id <> v_payment.id
        AND p2.status = 'paid'::public.payment_status
    ) THEN
      UPDATE public.payments AS p
      SET status = 'reconciliation_pending'::public.payment_status,
          provider_response = COALESCE(p.provider_response, '{}'::jsonb) || pg_catalog.jsonb_build_object(
            'duplicate_payment_conflict', TRUE,
            'provider_status_verified', TRUE,
            'reference', p_reference,
            'amount', p_amount,
            'callback_info', p_callback_info,
            'status', p_provider_status,
            'reconciled_by', 'feexpay_status_api'
          ),
          updated_at = pg_catalog.now()
      WHERE p.id = v_payment.id AND p.status <> 'paid'::public.payment_status;
      RETURN QUERY SELECT 'duplicate_payment_conflict'::text, 'reconciliation_pending'::public.payment_status;
      RETURN;
    END IF;
  END IF;

  UPDATE public.payments AS p
  SET status = 'paid'::public.payment_status,
      paid_at = pg_catalog.now(),
      provider_response = COALESCE(p.provider_response, '{}'::jsonb) || pg_catalog.jsonb_build_object(
        'provider', 'feexpay',
        'reference', p_reference,
        'amount', p_amount,
        'callback_info', p_callback_info,
        'status', p_provider_status,
        'provider_status_verified', TRUE,
        'reconciled_by', 'feexpay_status_api'
      ),
      updated_at = pg_catalog.now()
  WHERE p.id = v_payment.id AND p.status <> 'paid'::public.payment_status;

  IF v_payment.delivery_request_id IS NOT NULL THEN
    PERFORM public.fulfill_paid_delivery_request(v_payment.delivery_request_id, v_payment.id);
  END IF;

  RETURN QUERY SELECT 'confirmed'::text, 'paid'::public.payment_status;
END;
$$;

-- La fonction appelée pour le fulfillment existait avec un search_path public.
-- La redéfinir ici évite tout shadowing d’objet dans une voie SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.fulfill_paid_delivery_request(
  p_request_id uuid,
  p_payment_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
  IF v_payment.status <> 'paid'::public.payment_status THEN RAISE EXCEPTION 'delivery_payment_not_paid'; END IF;

  SELECT * INTO v_request FROM public.delivery_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_request_not_found'; END IF;
  IF v_request.delivery_fee IS NULL OR v_request.route_distance_km IS NULL THEN
    RAISE EXCEPTION 'delivery_request_quote_required';
  END IF;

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
$$;

REVOKE ALL ON FUNCTION public.claim_feexpay_payment(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_feexpay_payment(uuid, uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.confirm_feexpay_payment(uuid, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_feexpay_payment(uuid, text, numeric, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.fulfill_paid_delivery_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfill_paid_delivery_request(uuid, uuid) TO service_role;

COMMIT;
