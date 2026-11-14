-- Alliance Colis V1 — réparation du fulfillment Digital après Payin confirmé.
-- Un paiement paid ne doit jamais rester sans digital_purchases ni snapshot de fichiers.
BEGIN;

CREATE OR REPLACE FUNCTION public.ensure_digital_purchase_fulfillment(p_payment_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_payment public.payments;
  v_order public.digital_orders;
  v_item public.digital_order_items;
  v_shop public.shops;
  v_purchase_id uuid;
  v_rate numeric;
  v_platform_amount numeric;
  v_seller_amount numeric;
  v_entry_id uuid;
  v_wallet_id uuid;
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
    AND provider = 'feexpay'
    AND status = 'paid'::public.payment_status
    AND digital_order_id IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_PAID_PAYMENT_NOT_FOUND'; END IF;

  SELECT * INTO v_order FROM public.digital_orders
  WHERE id = v_payment.digital_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.customer_id <> v_payment.user_id THEN
    RAISE EXCEPTION 'DIGITAL_ORDER_NOT_FOUND';
  END IF;

  SELECT * INTO v_item FROM public.digital_order_items
  WHERE order_id = v_order.id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_ORDER_ITEM_NOT_FOUND'; END IF;

  SELECT * INTO v_shop FROM public.shops WHERE id = v_item.shop_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DIGITAL_SHOP_NOT_FOUND'; END IF;

  UPDATE public.digital_orders
  SET status = 'completed',
      paid_at = COALESCE(paid_at, pg_catalog.now()),
      delivered_at = COALESCE(delivered_at, pg_catalog.now()),
      completed_at = COALESCE(completed_at, pg_catalog.now()),
      payment_id = v_payment.id,
      updated_at = pg_catalog.now()
  WHERE id = v_order.id;

  INSERT INTO public.digital_purchases(order_item_id, customer_id, product_id, payment_id, status)
  VALUES (v_item.id, v_order.customer_id, v_item.product_id, v_payment.id, 'active')
  ON CONFLICT (order_item_id) DO UPDATE
    SET payment_id = EXCLUDED.payment_id, status = 'active', revoked_at = NULL
  RETURNING id INTO v_purchase_id;

  INSERT INTO public.digital_purchase_files(
    purchase_id, file_id, original_file_name, mime_type, file_size_bytes, file_path
  )
  SELECT v_purchase_id, f.id, f.original_file_name, f.mime_type, f.file_size_bytes, f.file_path
  FROM public.digital_product_files f
  WHERE f.product_id = v_item.product_id AND f.is_current IS TRUE
  ON CONFLICT (purchase_id, file_id) DO NOTHING;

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
  ) ON CONFLICT (order_item_id) DO NOTHING
  RETURNING id INTO v_entry_id;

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

  RETURN v_purchase_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.ensure_digital_purchase_fulfillment(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_digital_purchase_fulfillment(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ensure_digital_purchase_after_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.status = 'paid'::public.payment_status AND NEW.digital_order_id IS NOT NULL THEN
    PERFORM public.ensure_digital_purchase_fulfillment(NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS ensure_digital_purchase_after_payment ON public.payments;
CREATE TRIGGER ensure_digital_purchase_after_payment
AFTER INSERT OR UPDATE OF status ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.ensure_digital_purchase_after_payment();

REVOKE ALL ON FUNCTION public.ensure_digital_purchase_after_payment() FROM PUBLIC, anon, authenticated;

-- Réparation idempotente des Payin Digital déjà confirmés avant cette migration.
DO $backfill$
DECLARE v_payment_id uuid;
BEGIN
  FOR v_payment_id IN
    SELECT p.id
    FROM public.payments p
    JOIN public.digital_orders o ON o.id = p.digital_order_id
    JOIN public.digital_order_items i ON i.order_id = o.id
    WHERE p.provider = 'feexpay'
      AND p.status = 'paid'::public.payment_status
      AND p.digital_order_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.digital_purchases dp WHERE dp.order_item_id = i.id AND dp.status = 'active'
      )
    ORDER BY p.created_at
  LOOP
    PERFORM public.ensure_digital_purchase_fulfillment(v_payment_id);
  END LOOP;
END;
$backfill$;

COMMIT;
