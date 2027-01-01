BEGIN;

-- Phase 5: preserve the order -> package -> delivery contract while keeping
-- repeated administrative validation idempotent through create_delivery_for_package.
-- Phase 6: make the SECURITY DEFINER boundary explicit and search_path-safe.
CREATE OR REPLACE FUNCTION public.admin_validate_order_for_delivery(p_order_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_package_id uuid;
  v_delivery_id uuid;
  v_total integer;
  v_served integer;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  SELECT count(*), count(*) FILTER (
    WHERE status = 'served' AND quantity_served = quantity_ordered
  )
  INTO v_total, v_served
  FROM public.order_item_fulfillment
  WHERE order_id = p_order_id;

  IF v_total = 0 OR v_total <> v_served THEN
    RAISE EXCEPTION 'all_order_items_must_be_served';
  END IF;

  v_package_id := public.consolidate_order_package(p_order_id);
  v_delivery_id := public.create_delivery_for_package(v_package_id);

  UPDATE public.orders
  SET status = 'in_delivery'::public.order_status,
      updated_at = pg_catalog.now()
  WHERE id = p_order_id;

  RETURN v_delivery_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_validate_order_for_delivery(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_validate_order_for_delivery(uuid)
  TO authenticated;

COMMIT;
