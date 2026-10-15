-- Alliance Colis V1.1 — Lot 2
-- Fulfillment par article : paiement -> préparation vendeur -> regroupement admin.
-- Cette migration est d'abord préparée et testée ; son application production est
-- autorisée par le CTO du Lot 2 mais reste exécutée séparément après validation.

BEGIN;

-- Le modèle historique imposait à tort un unique order_id et un unique shop_id.
-- Une commande multi-boutiques doit posséder une préparation par boutique.
ALTER TABLE public.shop_preparations
  DROP CONSTRAINT IF EXISTS shop_preparations_order_shop_unique;
ALTER TABLE public.shop_preparations
  ADD CONSTRAINT shop_preparations_order_shop_unique UNIQUE (order_id, shop_id);

CREATE TABLE IF NOT EXISTS public.order_item_fulfillment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL UNIQUE REFERENCES public.order_items(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing', 'served', 'unavailable', 'cancelled')),
  quantity_ordered integer NOT NULL CHECK (quantity_ordered > 0),
  quantity_served integer NOT NULL DEFAULT 0 CHECK (quantity_served >= 0 AND quantity_served <= quantity_ordered),
  unavailable_reason text,
  served_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_item_fulfillment_order_item_consistency
    CHECK ((status = 'served' AND quantity_served = quantity_ordered) OR status <> 'served'),
  CONSTRAINT order_item_fulfillment_unavailable_reason
    CHECK (status <> 'unavailable' OR length(trim(coalesce(unavailable_reason, ''))) >= 3)
);

CREATE INDEX IF NOT EXISTS order_item_fulfillment_order_idx
  ON public.order_item_fulfillment(order_id);
CREATE INDEX IF NOT EXISTS order_item_fulfillment_shop_status_idx
  ON public.order_item_fulfillment(shop_id, status);

CREATE OR REPLACE FUNCTION public.touch_order_item_fulfillment_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.status = 'served' AND OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.served_at := coalesce(NEW.served_at, now());
  ELSIF NEW.status <> 'served' THEN
    NEW.served_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_item_fulfillment_updated_at ON public.order_item_fulfillment;
CREATE TRIGGER order_item_fulfillment_updated_at
BEFORE UPDATE ON public.order_item_fulfillment
FOR EACH ROW EXECUTE FUNCTION public.touch_order_item_fulfillment_updated_at();

CREATE OR REPLACE FUNCTION public.sync_order_fulfillment_state(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_warehouse_id uuid;
  v_total integer;
  v_served integer;
  v_order_status public.order_status;
BEGIN
  SELECT id INTO v_warehouse_id
  FROM public.warehouses
  WHERE active = true
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_warehouse_id IS NULL THEN
    RAISE EXCEPTION 'no_active_warehouse';
  END IF;

  INSERT INTO public.shop_preparations (order_id, shop_id, warehouse_id, status)
  SELECT DISTINCT oi.order_id, oi.shop_id, v_warehouse_id, 'preparing'::public.preparation_status
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND oi.shop_id IS NOT NULL
  ON CONFLICT (order_id, shop_id) DO UPDATE
    SET warehouse_id = EXCLUDED.warehouse_id,
        updated_at = now();

  UPDATE public.shop_preparations sp
  SET status = CASE
      WHEN EXISTS (
        SELECT 1 FROM public.order_item_fulfillment f
        WHERE f.order_id = sp.order_id AND f.shop_id = sp.shop_id
          AND f.status IN ('unavailable', 'cancelled')
      ) THEN 'preparing'::public.preparation_status
      WHEN NOT EXISTS (
        SELECT 1 FROM public.order_item_fulfillment f
        WHERE f.order_id = sp.order_id AND f.shop_id = sp.shop_id
          AND (f.status <> 'served' OR f.quantity_served <> f.quantity_ordered)
      ) THEN 'ready'::public.preparation_status
      ELSE 'preparing'::public.preparation_status
    END,
    prepared_at = CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM public.order_item_fulfillment f
        WHERE f.order_id = sp.order_id AND f.shop_id = sp.shop_id
          AND (f.status <> 'served' OR f.quantity_served <> f.quantity_ordered)
      ) THEN coalesce(sp.prepared_at, now())
      ELSE NULL
    END,
    updated_at = now()
  WHERE sp.order_id = p_order_id;

  SELECT count(*), count(*) FILTER (WHERE status = 'served' AND quantity_served = quantity_ordered)
    INTO v_total, v_served
  FROM public.order_item_fulfillment
  WHERE order_id = p_order_id;

  SELECT status INTO v_order_status FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF v_order_status IS NULL THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  IF v_order_status IN ('paid'::public.order_status, 'preparing'::public.order_status)
     AND v_total > 0 THEN
    UPDATE public.orders
    SET status = 'preparing'::public.order_status, updated_at = now()
    WHERE id = p_order_id
      AND status IN ('paid'::public.order_status, 'preparing'::public.order_status);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_sellers_on_paid_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  seller_user_id uuid;
  v_warehouse_id uuid;
BEGIN
  IF NEW.status = 'paid'::public.order_status
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    SELECT id INTO v_warehouse_id
    FROM public.warehouses
    WHERE active = true
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_warehouse_id IS NULL THEN
      RAISE EXCEPTION 'no_active_warehouse';
    END IF;

    INSERT INTO public.order_item_fulfillment (order_item_id, order_id, shop_id, status, quantity_ordered)
    SELECT oi.id, oi.order_id, oi.shop_id, 'preparing', oi.quantity
    FROM public.order_items oi
    WHERE oi.order_id = NEW.id AND oi.shop_id IS NOT NULL
    ON CONFLICT (order_item_id) DO NOTHING;

    PERFORM public.sync_order_fulfillment_state(NEW.id);

    FOR seller_user_id IN
      SELECT DISTINCT s.owner_id
      FROM public.order_items oi
      JOIN public.shops s ON s.id = oi.shop_id
      WHERE oi.order_id = NEW.id AND s.owner_id IS NOT NULL
    LOOP
      INSERT INTO public.notifications
        (user_id, title, message, type, reference_type, reference_id)
      SELECT seller_user_id,
        'Nouvelle commande à préparer',
        'Une commande payée contient des articles de votre boutique. Validez chaque article depuis votre espace vendeur.',
        'order'::public.notification_type, 'order', NEW.id
      WHERE NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.user_id = seller_user_id
          AND n.type = 'order'::public.notification_type
          AND n.reference_type = 'order'
          AND n.reference_id = NEW.id
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.admin_validate_order_for_delivery(p_order_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_package_id uuid;
  v_delivery_id uuid;
  v_total integer;
  v_served integer;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT count(*), count(*) FILTER (WHERE status = 'served' AND quantity_served = quantity_ordered)
    INTO v_total, v_served
  FROM public.order_item_fulfillment
  WHERE order_id = p_order_id;
  IF v_total = 0 OR v_total <> v_served THEN
    RAISE EXCEPTION 'all_order_items_must_be_served';
  END IF;

  v_package_id := public.consolidate_order_package(p_order_id);
  v_delivery_id := public.create_delivery_for_package(v_package_id);
  UPDATE public.orders
  SET status = 'in_delivery'::public.order_status, updated_at = now()
  WHERE id = p_order_id;
  RETURN v_delivery_id;
END;
$$;

-- Le regroupement devient une validation explicite de l'administration.
DROP TRIGGER IF EXISTS automatic_order_fulfillment_shop_preparation_ready ON public.shop_preparations;

ALTER TABLE public.order_item_fulfillment ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_item_fulfillment FROM anon;
GRANT SELECT ON public.order_item_fulfillment TO authenticated;
DROP POLICY IF EXISTS order_item_fulfillment_select_related ON public.order_item_fulfillment;
CREATE POLICY order_item_fulfillment_select_related ON public.order_item_fulfillment
FOR SELECT TO authenticated USING (
  public.is_admin_user()
  OR EXISTS (SELECT 1 FROM public.shops s WHERE s.id = order_item_fulfillment.shop_id AND s.owner_id = auth.uid())
  OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_item_fulfillment.order_id AND o.customer_id = auth.uid())
);

REVOKE ALL ON FUNCTION public.seller_update_order_item_fulfillment(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_update_order_item_fulfillment(uuid, text, integer, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_validate_order_for_delivery(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_validate_order_for_delivery(uuid) TO authenticated;

COMMIT;
