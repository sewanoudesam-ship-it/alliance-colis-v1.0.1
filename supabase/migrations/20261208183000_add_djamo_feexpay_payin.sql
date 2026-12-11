BEGIN;

-- Djamo est un moyen Payin FeexPay LIVE en Côte d’Ivoire.
-- Cette migration ne touche ni aux payouts, ni aux wallets, ni aux transactions existantes.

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
  IF p_network NOT IN ('mtn_ci', 'moov_ci', 'orange_ci', 'wave_ci', 'djamo_ci') THEN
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


CREATE OR REPLACE FUNCTION public.claim_digital_feexpay_payment(
  p_digital_order_id uuid,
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
  v_order public.digital_orders;
  v_payment public.payments;
BEGIN
  IF p_digital_order_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'DIGITAL_PAYMENT_SUBJECT_REQUIRED';
  END IF;
  IF p_network NOT IN ('mtn_ci', 'moov_ci', 'orange_ci', 'wave_ci', 'djamo_ci') THEN
    RAISE EXCEPTION 'PAYMENT_NETWORK_UNSUPPORTED';
  END IF;

  SELECT * INTO v_order
  FROM public.digital_orders
  WHERE id = p_digital_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.customer_id <> p_user_id THEN
    RAISE EXCEPTION 'DIGITAL_ORDER_NOT_FOUND';
  END IF;
  IF v_order.total_amount IS NULL OR v_order.total_amount <= 0
     OR v_order.total_amount <> pg_catalog.trunc(v_order.total_amount) THEN
    RAISE EXCEPTION 'PAYMENT_AMOUNT_INVALID';
  END IF;

  SELECT p.* INTO v_payment
  FROM public.payments p
  WHERE p.digital_order_id = p_digital_order_id AND p.provider = 'feexpay'
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_payment.user_id <> p_user_id OR v_payment.amount <> v_order.total_amount THEN
      RAISE EXCEPTION 'PAYMENT_SUBJECT_FORBIDDEN';
    END IF;
    IF v_payment.status = 'paid'::public.payment_status THEN
      RETURN QUERY SELECT v_payment.id, v_payment.status, v_payment.transaction_reference,
        v_payment.amount, FALSE, FALSE;
      RETURN;
    END IF;
    IF v_payment.status IN ('pending'::public.payment_status, 'processing'::public.payment_status,
      'reconciliation_pending'::public.payment_status) THEN
      RETURN QUERY SELECT v_payment.id,
        CASE WHEN v_payment.transaction_reference IS NULL THEN 'reconciliation_pending'::public.payment_status ELSE v_payment.status END,
        v_payment.transaction_reference, v_payment.amount, FALSE,
        v_payment.transaction_reference IS NULL;
      RETURN;
    END IF;
    IF v_payment.status = 'refunded'::public.payment_status THEN
      RAISE EXCEPTION 'PAYMENT_REFUNDED_NOT_RETRYABLE';
    END IF;
  END IF;

  IF v_order.status NOT IN ('pending_payment', 'payment_processing') THEN
    RAISE EXCEPTION 'DIGITAL_ORDER_NOT_PAYABLE';
  END IF;

  INSERT INTO public.payments(
    digital_order_id, user_id, provider, amount, status, payment_method, provider_response
  ) VALUES (
    p_digital_order_id, p_user_id, 'feexpay', v_order.total_amount,
    'reconciliation_pending'::public.payment_status, p_network,
    pg_catalog.jsonb_build_object(
      'provider', 'feexpay', 'network', p_network, 'state', 'request_claimed',
      'callback_info', p_digital_order_id::text
    )
  )
  RETURNING * INTO v_payment;

  UPDATE public.digital_orders
  SET status = 'payment_processing', payment_id = v_payment.id, updated_at = pg_catalog.now()
  WHERE id = p_digital_order_id;

  RETURN QUERY SELECT v_payment.id, v_payment.status, v_payment.transaction_reference,
    v_payment.amount, TRUE, FALSE;
END;
$$;


COMMIT;
