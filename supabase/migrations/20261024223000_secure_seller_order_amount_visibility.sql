-- Alliance Colis V1: séparation stricte des montants par rôle.
-- Les clients conservent leur total pour payer; les admins conservent la vision complète.
-- Les vendeurs ne reçoivent plus les colonnes orders.delivery_fee/total_amount.
BEGIN;

DROP POLICY IF EXISTS seller_orders_select_related ON public.orders;
DROP POLICY IF EXISTS seller_order_items_select_related ON public.order_items;

CREATE OR REPLACE FUNCTION public.seller_list_shop_orders(p_shop_id uuid)
RETURNS TABLE(
  order_id uuid,
  order_status public.order_status,
  order_created_at timestamptz,
  item_id uuid,
  item_shop_id uuid,
  product_name text,
  quantity integer,
  unit_price numeric,
  item_subtotal numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shops s WHERE s.id = p_shop_id AND s.owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'seller_shop_access_denied';
  END IF;
  RETURN QUERY
  SELECT o.id, o.status, o.created_at,
         oi.id, oi.shop_id, oi.product_name, oi.quantity, oi.unit_price, oi.subtotal
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id AND oi.shop_id = p_shop_id
  ORDER BY o.created_at DESC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.seller_list_shop_orders(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seller_list_shop_orders(uuid) TO authenticated;

COMMIT;
