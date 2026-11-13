-- Alliance Colis — P0 seller mutation lock
-- Un vendeur ne peut jamais réécrire une préparation servie, expédiée ou livrée.
-- Les ventes finalisées restent auditables et immuables côté vendeur.

BEGIN;

CREATE OR REPLACE FUNCTION public.seller_update_order_item_fulfillment(
  p_fulfillment_id uuid,
  p_status text,
  p_quantity_served integer DEFAULT 0,
  p_unavailable_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.order_item_fulfillment%rowtype;
  v_order_status public.order_status;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_status NOT IN ('preparing', 'served', 'unavailable', 'cancelled') THEN
    RAISE EXCEPTION 'item_status_not_allowed';
  END IF;

  SELECT f.* INTO v_item
  FROM public.order_item_fulfillment f
  JOIN public.shops s ON s.id = f.shop_id
  WHERE f.id = p_fulfillment_id AND s.owner_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_fulfillment_not_accessible'; END IF;

  -- served est une transition terminale pour le vendeur. Toute correction
  -- postérieure doit passer par un workflow admin audité, jamais par le vendeur.
  IF v_item.status = 'served' THEN
    RAISE EXCEPTION 'fulfillment_already_served';
  END IF;

  SELECT o.status INTO v_order_status
  FROM public.orders o
  WHERE o.id = v_item.order_id
  FOR UPDATE;
  IF v_order_status IS NULL THEN RAISE EXCEPTION 'order_not_found'; END IF;

  -- Dès que le colis quitte la préparation, aucune réécriture vendeur n'est
  -- autorisée, même si l'interface ou un appel réseau rejoue une ancienne action.
  IF v_order_status IN ('in_delivery', 'delivered', 'completed', 'refunded', 'cancelled') THEN
    RAISE EXCEPTION 'fulfillment_locked_after_dispatch';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.deliveries d
    WHERE d.order_id = v_item.order_id
      AND (d.status IN ('picked_up'::public.delivery_status, 'in_progress'::public.delivery_status, 'delivered'::public.delivery_status)
           OR d.completed IS TRUE)
  ) THEN
    RAISE EXCEPTION 'fulfillment_locked_after_dispatch';
  END IF;

  IF p_status = 'served' AND p_quantity_served <> v_item.quantity_ordered THEN
    RAISE EXCEPTION 'served_quantity_must_match_ordered';
  END IF;
  IF p_status IN ('preparing', 'unavailable', 'cancelled') AND p_quantity_served <> 0 THEN
    RAISE EXCEPTION 'invalid_served_quantity';
  END IF;
  IF p_status = 'unavailable' AND length(trim(coalesce(p_unavailable_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'unavailable_reason_required';
  END IF;

  UPDATE public.order_item_fulfillment
  SET status = p_status,
      quantity_served = p_quantity_served,
      unavailable_reason = CASE WHEN p_status = 'unavailable' THEN trim(p_unavailable_reason) ELSE NULL END
  WHERE id = p_fulfillment_id;

  PERFORM public.sync_order_fulfillment_state(v_item.order_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.seller_update_product_with_category(
  p_product_id uuid,
  p_expected_status public.product_status,
  p_name text,
  p_description text,
  p_price numeric,
  p_image_url text,
  p_category_id uuid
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
  next_status public.product_status;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'product_auth_required'; END IF;
  IF p_name IS NULL OR pg_catalog.length(pg_catalog.btrim(p_name)) < 2 OR pg_catalog.length(pg_catalog.btrim(p_name)) > 200 OR p_price IS NULL OR p_price <= 0 THEN
    RAISE EXCEPTION 'product_invalid_fields';
  END IF;
  IF p_category_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = p_category_id AND c.active IS TRUE) THEN
    RAISE EXCEPTION 'product_category_required_or_inactive';
  END IF;
  IF p_description IS NOT NULL AND pg_catalog.length(p_description) > 10000 THEN RAISE EXCEPTION 'product_description_too_long'; END IF;
  IF p_image_url IS NOT NULL AND pg_catalog.length(p_image_url) > 2048 THEN RAISE EXCEPTION 'product_image_url_too_long'; END IF;
  SELECT p.* INTO current_product FROM public.products p WHERE p.id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
  IF current_product.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'product_status_conflict'; END IF;
  IF current_product.status NOT IN ('draft'::public.product_status, 'rejected'::public.product_status, 'approved'::public.product_status, 'hidden'::public.product_status) THEN RAISE EXCEPTION 'product_not_editable'; END IF;
  IF EXISTS (
    SELECT 1
    FROM public.order_item_fulfillment f
    JOIN public.order_items oi ON oi.id = f.order_item_id
    JOIN public.orders o ON o.id = f.order_id
    WHERE oi.product_id = current_product.id
      AND f.status = 'served'
      AND (
        o.status IN ('in_delivery'::public.order_status, 'delivered'::public.order_status, 'completed'::public.order_status, 'refunded'::public.order_status)
        OR EXISTS (
          SELECT 1 FROM public.deliveries d
          WHERE d.order_id = o.id
            AND (d.status IN ('picked_up'::public.delivery_status, 'in_progress'::public.delivery_status, 'delivered'::public.delivery_status) OR d.completed IS TRUE)
        )
      )
  ) THEN RAISE EXCEPTION 'product_has_finalized_sales'; END IF;
  SELECT s.owner_id, (pr.is_active IS TRUE AND 'seller'::public.user_role = ANY(pr.roles)) INTO shop_owner, seller_active
  FROM public.shops s JOIN public.profiles pr ON pr.id = s.owner_id
  WHERE s.id = current_product.shop_id AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status);
  IF NOT FOUND OR shop_owner <> (SELECT auth.uid()) OR seller_active IS NOT TRUE THEN RAISE EXCEPTION 'product_seller_not_authorized'; END IF;
  next_status := CASE WHEN current_product.status = 'approved'::public.product_status THEN 'pending'::public.product_status ELSE current_product.status END;
  UPDATE public.products p SET name=pg_catalog.btrim(p_name), description=COALESCE(p_description,p.description), price=p_price, image_url=COALESCE(p_image_url,p.image_url), category_id=p_category_id, status=next_status, updated_at=pg_catalog.now() WHERE p.id=p_product_id RETURNING p.* INTO result;
  IF next_status IS DISTINCT FROM current_product.status THEN
    INSERT INTO public.product_status_audit(product_id,actor_id,previous_status,new_status,reason) VALUES (p_product_id,(SELECT auth.uid()),current_product.status,next_status,'Seller edit resubmitted previously approved product for review');
  END IF;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.seller_transition_product_status(
  p_product_id uuid,
  p_expected_status public.product_status,
  p_new_status public.product_status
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
  shop_current_status public.shop_status;
  seller_active boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'product_auth_required'; END IF;
  SELECT p.* INTO current_product FROM public.products p WHERE p.id=p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_not_found'; END IF;
  IF current_product.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'product_status_conflict'; END IF;
  SELECT s.owner_id,s.status,(pr.is_active IS TRUE AND 'seller'::public.user_role=ANY(pr.roles)) INTO shop_owner,shop_current_status,seller_active FROM public.shops s JOIN public.profiles pr ON pr.id=s.owner_id WHERE s.id=current_product.shop_id;
  IF NOT FOUND OR shop_owner <> (SELECT auth.uid()) OR seller_active IS NOT TRUE THEN RAISE EXCEPTION 'product_seller_not_authorized'; END IF;
  IF EXISTS (
    SELECT 1
    FROM public.order_item_fulfillment f
    JOIN public.order_items oi ON oi.id = f.order_item_id
    JOIN public.orders o ON o.id = f.order_id
    WHERE oi.product_id = current_product.id
      AND f.status = 'served'
      AND (
        o.status IN ('in_delivery'::public.order_status, 'delivered'::public.order_status, 'completed'::public.order_status, 'refunded'::public.order_status)
        OR EXISTS (
          SELECT 1 FROM public.deliveries d
          WHERE d.order_id = o.id
            AND (d.status IN ('picked_up'::public.delivery_status, 'in_progress'::public.delivery_status, 'delivered'::public.delivery_status) OR d.completed IS TRUE)
        )
      )
  ) THEN RAISE EXCEPTION 'product_has_finalized_sales'; END IF;
  IF NOT (((current_product.status IN ('draft'::public.product_status,'rejected'::public.product_status)) AND p_new_status='pending'::public.product_status) OR (current_product.status='approved'::public.product_status AND p_new_status='hidden'::public.product_status) OR (current_product.status='hidden'::public.product_status AND p_new_status='approved'::public.product_status) OR (current_product.status <> 'deleted'::public.product_status AND p_new_status='deleted'::public.product_status)) THEN RAISE EXCEPTION 'product_transition_not_allowed'; END IF;
  IF p_new_status IN ('pending'::public.product_status,'approved'::public.product_status) AND (current_product.category_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id=current_product.category_id AND c.active IS TRUE)) THEN RAISE EXCEPTION 'product_category_required_or_inactive'; END IF;
  IF p_new_status <> 'deleted'::public.product_status AND shop_current_status <> 'approved'::public.shop_status THEN RAISE EXCEPTION 'shop_not_approved_for_product_transition'; END IF;
  UPDATE public.products p SET status=p_new_status,rejection_reason=CASE WHEN p_new_status='pending'::public.product_status THEN NULL ELSE p.rejection_reason END,updated_at=pg_catalog.now() WHERE p.id=p_product_id RETURNING p.* INTO result;
  INSERT INTO public.product_status_audit(product_id,actor_id,previous_status,new_status,reason) VALUES(p_product_id,(SELECT auth.uid()),current_product.status,p_new_status,NULL);
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.seller_update_order_item_fulfillment(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_update_order_item_fulfillment(uuid, text, integer, text) TO authenticated;
REVOKE ALL ON FUNCTION public.seller_update_product_with_category(uuid, public.product_status, text, text, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_update_product_with_category(uuid, public.product_status, text, text, numeric, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.seller_transition_product_status(uuid, public.product_status, public.product_status) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_transition_product_status(uuid, public.product_status, public.product_status) TO authenticated;

COMMIT;
