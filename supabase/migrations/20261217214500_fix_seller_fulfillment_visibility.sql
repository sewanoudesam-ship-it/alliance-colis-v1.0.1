BEGIN;

CREATE OR REPLACE FUNCTION public.seller_list_shop_item_fulfillments(p_shop_id uuid)
RETURNS SETOF public.order_item_fulfillment
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.shops AS s
    WHERE s.id = p_shop_id
      AND s.owner_id = auth.uid()
      AND s.status = 'approved'::public.shop_status
  ) THEN
    RAISE EXCEPTION 'seller_shop_access_denied';
  END IF;

  RETURN QUERY
  SELECT f.*
  FROM public.order_item_fulfillment AS f
  JOIN public.orders AS o ON o.id = f.order_id
  WHERE f.shop_id = p_shop_id
    AND o.status NOT IN ('pending'::public.order_status, 'payment_pending'::public.order_status, 'cancelled'::public.order_status, 'refunded'::public.order_status)
    AND EXISTS (
      SELECT 1
      FROM public.payments AS p
      WHERE p.order_id = o.id
        AND p.id = (
          SELECT p_latest.id
          FROM public.payments AS p_latest
          WHERE p_latest.order_id = o.id
          ORDER BY p_latest.updated_at DESC, p_latest.created_at DESC, p_latest.id DESC
          LIMIT 1
        )
        AND p.status = 'paid'::public.payment_status
        AND p.paid_at IS NOT NULL
    )
  ORDER BY f.created_at DESC
  LIMIT 500;
END;
$function$;

REVOKE ALL ON FUNCTION public.seller_list_shop_item_fulfillments(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seller_list_shop_item_fulfillments(uuid) TO authenticated;

COMMIT;
