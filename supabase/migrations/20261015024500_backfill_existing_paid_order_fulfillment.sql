-- Lot 2.1 — Reprise des commandes déjà payées.
-- Idempotent : ne modifie ni montant ni paiement et ne crée aucune livraison.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_initialize_paid_order_fulfillment(p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status public.order_status;
  v_warehouse_id uuid;
  v_owner_id uuid;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT status INTO v_status FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'order_not_found'; END IF;
  IF v_status NOT IN ('paid'::public.order_status, 'preparing'::public.order_status) THEN
    RAISE EXCEPTION 'order_not_eligible_for_fulfillment_initialization';
  END IF;
  SELECT id INTO v_warehouse_id FROM public.warehouses WHERE active = true ORDER BY created_at ASC LIMIT 1;
  IF v_warehouse_id IS NULL THEN RAISE EXCEPTION 'no_active_warehouse'; END IF;

  INSERT INTO public.order_item_fulfillment (order_item_id, order_id, shop_id, status, quantity_ordered)
  SELECT oi.id, oi.order_id, oi.shop_id, 'preparing', oi.quantity
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND oi.shop_id IS NOT NULL
  ON CONFLICT (order_item_id) DO NOTHING;

  PERFORM public.sync_order_fulfillment_state(p_order_id);

  FOR v_owner_id IN
    SELECT DISTINCT s.owner_id FROM public.order_items oi
    JOIN public.shops s ON s.id = oi.shop_id
    WHERE oi.order_id = p_order_id AND s.owner_id IS NOT NULL
  LOOP
    INSERT INTO public.notifications (user_id, title, message, type, reference_type, reference_id)
    SELECT v_owner_id, 'Commande à préparer', 'Une commande déjà payée contient des articles de votre boutique. Validez chaque article depuis votre espace vendeur.', 'order'::public.notification_type, 'order', p_order_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = v_owner_id AND n.type = 'order'::public.notification_type
        AND n.reference_type = 'order' AND n.reference_id = p_order_id
    );
  END LOOP;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_initialize_paid_order_fulfillment(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_initialize_paid_order_fulfillment(uuid) TO authenticated;

-- Reprise immédiate et idempotente des commandes historiques déjà payées.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.orders WHERE status = 'paid'::public.order_status LOOP
    INSERT INTO public.order_item_fulfillment (order_item_id, order_id, shop_id, status, quantity_ordered)
    SELECT oi.id, oi.order_id, oi.shop_id, 'preparing', oi.quantity
    FROM public.order_items oi
    WHERE oi.order_id = r.id AND oi.shop_id IS NOT NULL
    ON CONFLICT (order_item_id) DO NOTHING;
    PERFORM public.sync_order_fulfillment_state(r.id);
    INSERT INTO public.notifications (user_id, title, message, type, reference_type, reference_id)
    SELECT DISTINCT s.owner_id, 'Commande à préparer', 'Une commande déjà payée contient des articles de votre boutique. Validez chaque article depuis votre espace vendeur.', 'order'::public.notification_type, 'order', r.id
    FROM public.order_items oi JOIN public.shops s ON s.id = oi.shop_id
    WHERE oi.order_id = r.id AND s.owner_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = s.owner_id AND n.type = 'order'::public.notification_type AND n.reference_type = 'order' AND n.reference_id = r.id);
  END LOOP;
END;
$$;

COMMIT;
