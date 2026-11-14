BEGIN;

CREATE OR REPLACE FUNCTION public.seller_update_product_stock(
  p_product_id uuid,
  p_expected_stock integer,
  p_new_stock integer
)
RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  current_product public.products;
  result public.products;
  shop_owner uuid;
  seller_active boolean;
  delta integer;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'product_auth_required';
  END IF;
  IF p_new_stock IS NULL OR p_new_stock < 0 THEN
    RAISE EXCEPTION 'stock_must_be_non_negative';
  END IF;

  SELECT p.* INTO current_product
  FROM public.products p
  WHERE p.id = p_product_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;

  IF COALESCE(current_product.stock_quantity, current_product.stock, 0) IS DISTINCT FROM p_expected_stock THEN
    RAISE EXCEPTION 'stock_conflict';
  END IF;
  IF p_new_stock < COALESCE(current_product.reserved_quantity, 0) THEN
    RAISE EXCEPTION 'stock_below_reserved';
  END IF;
  IF current_product.status = 'deleted'::public.product_status THEN
    RAISE EXCEPTION 'product_deleted';
  END IF;

  SELECT s.owner_id,
         (pr.is_active IS TRUE AND 'seller'::public.user_role = ANY(pr.roles))
  INTO shop_owner, seller_active
  FROM public.shops s
  JOIN public.profiles pr ON pr.id = s.owner_id
  WHERE s.id = current_product.shop_id;
  IF NOT FOUND OR shop_owner <> (SELECT auth.uid()) OR seller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'product_seller_not_authorized';
  END IF;

  delta := p_new_stock - COALESCE(current_product.stock_quantity, current_product.stock, 0);
  UPDATE public.products p
  SET stock_quantity = p_new_stock,
      stock = p_new_stock,
      updated_at = pg_catalog.now()
  WHERE p.id = p_product_id
  RETURNING p.* INTO result;

  IF delta <> 0 THEN
    INSERT INTO public.stock_movements(product_id, movement_type, quantity, reference_type, created_by)
    VALUES (p_product_id, CASE WHEN delta > 0 THEN 'restock' ELSE 'seller_adjustment' END, delta, 'seller_settings', (SELECT auth.uid()));
  END IF;

  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.seller_update_product_stock(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_update_product_stock(uuid, integer, integer) TO authenticated;

COMMIT;
