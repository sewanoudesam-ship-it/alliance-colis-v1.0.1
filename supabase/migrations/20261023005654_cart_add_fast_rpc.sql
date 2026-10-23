-- Atomic, single-round-trip cart add; caller identity always comes from the verified JWT.
BEGIN;

CREATE OR REPLACE FUNCTION public.cart_add_product_fast(p_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_cart_id uuid;
  v_product_price numeric;
  v_product_status text;
  v_available integer;
  v_cart_item_id uuid;
  v_cart_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED');
  END IF;

  SELECT p.price, p.status::text,
         greatest(coalesce(p.stock_quantity, 0) - coalesce(p.reserved_quantity, 0), 0)
    INTO v_product_price, v_product_status, v_available
    FROM public.products AS p
   WHERE p.id = p_product_id
   FOR SHARE;

  IF NOT FOUND OR v_product_status <> 'approved' THEN
    RETURN jsonb_build_object('success', false, 'code', 'PRODUCT_UNAVAILABLE');
  END IF;

  IF v_available < 1 THEN
    RETURN jsonb_build_object('success', false, 'code', 'OUT_OF_STOCK');
  END IF;

  INSERT INTO public.carts (user_id)
  VALUES (v_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT c.id
    INTO v_cart_id
    FROM public.carts AS c
   WHERE c.user_id = v_user_id;

  INSERT INTO public.cart_items (cart_id, product_id, quantity, unit_price)
  VALUES (v_cart_id, p_product_id, 1, v_product_price)
  ON CONFLICT ON CONSTRAINT cart_items_cart_id_product_id_key
  DO UPDATE SET
    quantity = public.cart_items.quantity + 1,
    unit_price = EXCLUDED.unit_price,
    updated_at = now()
  WHERE public.cart_items.quantity < v_available
  RETURNING id INTO v_cart_item_id;

  IF v_cart_item_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'STOCK_LIMIT');
  END IF;

  SELECT count(*)::integer
    INTO v_cart_count
    FROM public.cart_items AS ci
   WHERE ci.cart_id = v_cart_id;

  RETURN jsonb_build_object('success', true, 'cart_count', v_cart_count);
END;
$function$;

REVOKE ALL ON FUNCTION public.cart_add_product_fast(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cart_add_product_fast(uuid) TO authenticated;

DO $assertions$
BEGIN
  IF has_function_privilege('anon', 'public.cart_add_product_fast(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.cart_add_product_fast(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'cart_add_product_fast ACL assertion failed';
  END IF;
END;
$assertions$;

COMMIT;
