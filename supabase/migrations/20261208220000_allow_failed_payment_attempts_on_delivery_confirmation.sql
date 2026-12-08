BEGIN;

-- Une commande peut contenir plusieurs tentatives FeexPay.
-- La confirmation de réception doit exiger exactement un paiement payé,
-- sans considérer les tentatives échouées comme des paiements concurrents.
CREATE OR REPLACE FUNCTION private.process_referral_customer_purchase(p_order_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_delivery_count integer;
  v_payment_count integer;
  v_paid_payment_count integer;
  v_paid_amount numeric(18,2);
  v_refund_count integer;
  v_processed integer := 0;
  v_row record;
BEGIN
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_customer_purchase_order_id';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_purchase_order_not_found';
  END IF;

  IF v_order.status <> 'delivered'::public.order_status
     OR v_order.customer_id IS NULL
     OR v_order.subtotal IS NULL
     OR v_order.subtotal <= 0
     OR v_order.total_amount IS NULL
     OR v_order.total_amount <= 0 THEN
    RAISE EXCEPTION 'customer_purchase_order_not_eligible';
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE d.status = 'delivered'::public.delivery_status
                           AND d.completed IS TRUE
                           AND d.confirmed_at IS NOT NULL
                           AND d.confirmed_by = v_order.customer_id)
  INTO v_delivery_count, v_payment_count
  FROM public.deliveries d
  WHERE d.order_id = p_order_id;

  IF v_delivery_count <> 1 OR v_payment_count <> 1 THEN
    RAISE EXCEPTION 'customer_purchase_delivery_not_confirmed';
  END IF;

  -- Failed/reconciliation attempts are historical attempts, not additional
  -- successful payments. Only one paid payment is accepted for settlement.
  SELECT count(*) FILTER (WHERE p.status = 'paid'::public.payment_status),
         coalesce(sum(p.amount) FILTER (WHERE p.status = 'paid'::public.payment_status), 0),
         count(*) FILTER (WHERE p.status = 'refunded'::public.payment_status)
  INTO v_paid_payment_count, v_paid_amount, v_refund_count
  FROM public.payments p
  WHERE p.order_id = p_order_id
    AND p.digital_order_id IS NULL;

  IF v_paid_payment_count <> 1
     OR v_refund_count > 0
     OR round(v_paid_amount, 2) <> round(v_order.total_amount, 2) THEN
    RAISE EXCEPTION 'customer_purchase_payment_not_validated';
  END IF;

  FOR v_row IN
    SELECT *
    FROM private.calculate_and_record_referral(
      'customer_purchase',
      v_order.id,
      v_order.customer_id,
      'ordinary_customer',
      v_order.subtotal,
      coalesce(
        (SELECT d.confirmed_at FROM public.deliveries d WHERE d.order_id = p_order_id),
        v_order.updated_at
      )
    )
  LOOP
    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$function$;

COMMIT;
