-- Réclamations client : uniquement achat physique Marketplace livré et reçu depuis moins de 24 h.
-- Migration additive : aucune donnée de réclamation ni réserve vendeur n'est modifiée.

CREATE OR REPLACE FUNCTION public.list_my_claim_eligible_orders()
RETURNS TABLE(
  order_id uuid,
  delivery_id uuid,
  public_reference text,
  confirmed_at timestamptz,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  RETURN QUERY
  SELECT DISTINCT ON (o.id)
    o.id,
    d.id,
    o.public_reference,
    d.confirmed_at,
    d.confirmed_at + interval '24 hours'
  FROM public.orders AS o
  JOIN public.order_items AS oi ON oi.order_id = o.id
  JOIN public.products AS p ON p.id = oi.product_id AND p.shop_id = oi.shop_id
  JOIN public.deliveries AS d ON d.order_id = o.id
  WHERE o.customer_id = auth.uid()
    AND o.status::text IN ('delivered', 'completed')
    AND oi.product_id IS NOT NULL
    AND oi.shop_id IS NOT NULL
    AND d.delivery_mode IN ('L1', 'L3')
    AND d.status::text = 'delivered'
    AND d.confirmed_at IS NOT NULL
    AND d.confirmed_at > now() - interval '24 hours'
    AND d.confirmed_at <= now()
  ORDER BY o.id, d.confirmed_at DESC, d.id DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_support_ticket(
  p_category text,
  p_priority text,
  p_subject text,
  p_description text,
  p_order_id uuid DEFAULT NULL,
  p_delivery_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
  v_confirmed_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;
  IF length(btrim(coalesce(p_subject, ''))) < 5 THEN
    RAISE EXCEPTION 'subject_too_short';
  END IF;
  IF length(btrim(coalesce(p_description, ''))) < 10 THEN
    RAISE EXCEPTION 'description_too_short';
  END IF;
  IF p_order_id IS NULL OR p_delivery_id IS NULL THEN
    RAISE EXCEPTION 'physical_order_and_delivery_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.orders AS o
    WHERE o.id = p_order_id
      AND o.customer_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'order_not_accessible';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.order_items AS oi
    JOIN public.products AS p ON p.id = oi.product_id AND p.shop_id = oi.shop_id
    WHERE oi.order_id = p_order_id
      AND oi.product_id IS NOT NULL
      AND oi.shop_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'physical_marketplace_purchase_required';
  END IF;

  SELECT d.confirmed_at
    INTO v_confirmed_at
  FROM public.deliveries AS d
  WHERE d.id = p_delivery_id
    AND d.order_id = p_order_id
    AND d.delivery_mode IN ('L1', 'L3')
    AND d.status::text = 'delivered'
    AND d.confirmed_at IS NOT NULL
    AND d.confirmed_at <= now();

  IF v_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'delivered_marketplace_order_required';
  END IF;
  IF v_confirmed_at <= now() - interval '24 hours' THEN
    RAISE EXCEPTION 'claim_window_expired';
  END IF;

  INSERT INTO public.support_tickets(
    user_id, order_id, delivery_id, category, priority, status, subject, description
  )
  VALUES (
    auth.uid(), p_order_id, p_delivery_id, p_category, coalesce(p_priority, 'normal'),
    'open', btrim(p_subject), btrim(p_description)
  )
  RETURNING id INTO v_id;

  INSERT INTO public.support_history(ticket_id, actor_id, new_status, note)
  VALUES (v_id, auth.uid(), 'open', 'Réclamation créée pour un achat physique Marketplace éligible.');

  RETURN v_id;
END;
$$;

-- Le client ne peut plus insérer directement un ticket en contournant le RPC sécurisé.
REVOKE INSERT, UPDATE, DELETE ON public.support_tickets FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.list_my_claim_eligible_orders() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_support_ticket(text, text, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_claim_eligible_orders() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_support_ticket(text, text, text, text, uuid, uuid) TO authenticated;
