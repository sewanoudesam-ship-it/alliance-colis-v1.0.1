BEGIN;

ALTER TABLE public.digital_orders
  ADD COLUMN IF NOT EXISTS customer_phone text;

CREATE INDEX IF NOT EXISTS digital_orders_payment_idx
  ON public.digital_orders(payment_id);

GRANT ALL PRIVILEGES ON TABLE public.digital_orders, public.digital_order_items,
  public.digital_purchases, public.digital_financial_entries,
  public.digital_payout_schedule TO service_role;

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
  IF p_network NOT IN ('mtn_ci', 'moov_ci', 'orange_ci', 'wave_ci') THEN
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

DROP FUNCTION IF EXISTS public.confirm_digital_feexpay_payment(uuid, text, numeric, text, text);

CREATE OR REPLACE FUNCTION public.confirm_digital_feexpay_payment(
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
  v_order public.digital_orders;
  v_item public.digital_order_items;
  v_shop public.shops;
  v_rate numeric;
  v_platform_amount numeric;
  v_seller_amount numeric;
  v_entry_id uuid;
  v_wallet_id uuid;
BEGIN
  SELECT * INTO v_payment FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.provider <> 'feexpay' OR v_payment.digital_order_id IS NULL THEN
    RAISE EXCEPTION 'DIGITAL_PAYMENT_NOT_FOUND';
  END IF;
  IF p_provider_status NOT IN ('SUCCESSFUL', 'SUCCESS', 'PAID') THEN
    RAISE EXCEPTION 'FEEXPAY_STATUS_NOT_SUCCESSFUL';
  END IF;
  IF p_reference IS NULL OR pg_catalog.btrim(p_reference) = ''
     OR p_amount IS NULL OR p_amount <= 0 OR p_callback_info IS NULL THEN
    RAISE EXCEPTION 'FEEXPAY_PROVIDER_DATA_REQUIRED';
  END IF;
  IF v_payment.transaction_reference IS DISTINCT FROM p_reference
     OR v_payment.amount IS DISTINCT FROM p_amount
     OR v_payment.digital_order_id::text IS DISTINCT FROM p_callback_info THEN
    RAISE EXCEPTION 'FEEXPAY_PROVIDER_DATA_MISMATCH';
  END IF;

  IF v_payment.status = 'paid'::public.payment_status THEN
    RETURN QUERY SELECT 'already_confirmed'::text, v_payment.status;
    RETURN;
  END IF;

  SELECT * INTO v_order FROM public.digital_orders WHERE id = v_payment.digital_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.customer_id <> v_payment.user_id THEN
    RAISE EXCEPTION 'DIGITAL_ORDER_NOT_FOUND';
  END IF;
  IF v_order.status NOT IN ('pending_payment', 'payment_processing') THEN
    RAISE EXCEPTION 'DIGITAL_ORDER_NOT_PAYABLE_FOR_CONFIRMATION';
  END IF;

  SELECT * INTO v_item FROM public.digital_order_items WHERE order_id = v_order.id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_ORDER_ITEM_NOT_FOUND'; END IF;
  SELECT * INTO v_shop FROM public.shops WHERE id = v_item.shop_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_SHOP_NOT_FOUND'; END IF;

  UPDATE public.payments
  SET status = 'paid'::public.payment_status,
      paid_at = pg_catalog.now(),
      provider_response = COALESCE(provider_response, '{}'::jsonb) || pg_catalog.jsonb_build_object(
        'provider', 'feexpay', 'reference', p_reference, 'amount', p_amount,
        'callback_info', p_callback_info, 'status', p_provider_status,
        'provider_status_verified', TRUE, 'reconciled_by', 'feexpay_status_api'
      ),
      updated_at = pg_catalog.now()
  WHERE id = v_payment.id AND status <> 'paid'::public.payment_status;

  UPDATE public.digital_orders
  SET status = 'completed', paid_at = COALESCE(paid_at, pg_catalog.now()),
      delivered_at = COALESCE(delivered_at, pg_catalog.now()),
      completed_at = COALESCE(completed_at, pg_catalog.now()),
      payment_id = v_payment.id, updated_at = pg_catalog.now()
  WHERE id = v_order.id;

  INSERT INTO public.digital_purchases(order_item_id, customer_id, product_id, payment_id, status)
  VALUES (v_item.id, v_order.customer_id, v_item.product_id, v_payment.id, 'active')
  ON CONFLICT (order_item_id) DO UPDATE SET payment_id = EXCLUDED.payment_id, status = 'active', revoked_at = NULL;

  v_rate := COALESCE(v_shop.commission_rate, public.get_seller_commission_rate(COALESCE(v_shop.total_sales, 0)));
  IF v_rate < 0 OR v_rate > 100 THEN RAISE EXCEPTION 'DIGITAL_COMMISSION_RATE_INVALID'; END IF;
  v_platform_amount := pg_catalog.round(v_item.subtotal * v_rate / 100, 2);
  v_seller_amount := v_item.subtotal - v_platform_amount;
  IF v_seller_amount <= 0 OR v_platform_amount + v_seller_amount <> v_item.subtotal THEN
    RAISE EXCEPTION 'DIGITAL_FINANCIAL_SPLIT_INVALID';
  END IF;

  INSERT INTO public.digital_financial_entries(
    order_item_id, seller_id, gross_amount, platform_amount, seller_amount, status, available_at
  ) VALUES (
    v_item.id, v_item.seller_id, v_item.subtotal, v_platform_amount, v_seller_amount,
    'pending', pg_catalog.now() + interval '24 hours'
  )
  ON CONFLICT (order_item_id) DO NOTHING
  RETURNING id INTO v_entry_id;

  IF v_entry_id IS NULL THEN
    SELECT id INTO v_entry_id FROM public.digital_financial_entries WHERE order_item_id = v_item.id;
  END IF;

  SELECT id INTO v_wallet_id FROM public.wallets
  WHERE user_id = v_item.seller_id AND wallet_type = 'seller'
  LIMIT 1 FOR UPDATE;

  IF v_wallet_id IS NOT NULL THEN
    INSERT INTO public.scheduled_wallet_payouts(
      wallet_id, payout_type, amount, available_at, reference_type, reference_id, description
    ) VALUES (
      v_wallet_id, 'seller', v_seller_amount, pg_catalog.now() + interval '24 hours',
      'digital_order', v_order.id,
      pg_catalog.format('Règlement produit digital - montant net après commission de %s%%', v_rate)
    ) ON CONFLICT (wallet_id, payout_type, reference_type, reference_id) DO NOTHING;
  END IF;

  RETURN QUERY SELECT 'confirmed'::text, 'paid'::public.payment_status;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_digital_feexpay_payment(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_digital_feexpay_payment(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.confirm_digital_feexpay_payment(uuid, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_digital_feexpay_payment(uuid, text, numeric, text, text) TO service_role;

COMMIT;
