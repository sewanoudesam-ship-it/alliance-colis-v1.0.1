-- Correction P0 : la transition vendeur doit contrôler la catégorie du produit,
-- et non comparer l'identifiant de catégorie à celui du produit.

BEGIN;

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

REVOKE ALL ON FUNCTION public.seller_transition_product_status(uuid, public.product_status, public.product_status) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_transition_product_status(uuid, public.product_status, public.product_status) TO authenticated;

COMMIT;
