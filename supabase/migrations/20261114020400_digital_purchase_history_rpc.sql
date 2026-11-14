BEGIN;

CREATE OR REPLACE FUNCTION public.list_my_digital_purchase_history()
RETURNS TABLE(
  order_id uuid,
  order_status text,
  order_amount numeric,
  order_created_at timestamptz,
  paid_at timestamptz,
  purchase_id uuid,
  purchase_status text,
  product_id uuid,
  product_name text,
  payment_id uuid,
  payment_status public.payment_status,
  transaction_reference text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    o.id,
    o.status,
    o.total_amount,
    o.created_at,
    o.paid_at,
    dp.id,
    dp.status,
    i.product_id,
    i.product_name,
    p.id,
    p.status,
    p.transaction_reference
  FROM public.digital_orders o
  JOIN public.digital_order_items i ON i.order_id = o.id
  LEFT JOIN LATERAL (
    SELECT p0.*
    FROM public.payments p0
    WHERE p0.digital_order_id = o.id
    ORDER BY p0.created_at DESC, p0.id DESC
    LIMIT 1
  ) p ON true
  LEFT JOIN public.digital_purchases dp ON dp.order_item_id = i.id
  WHERE o.customer_id = auth.uid()
  ORDER BY o.created_at DESC
  LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.list_my_digital_purchase_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_digital_purchase_history() TO authenticated;

COMMIT;
