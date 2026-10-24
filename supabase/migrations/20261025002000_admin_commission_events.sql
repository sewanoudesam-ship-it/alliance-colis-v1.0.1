-- Alliance Colis V1 — exposer les commissions boutique dans le grand livre admin.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_financial_events(
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  event_time timestamptz,
  event_type text,
  reference_type text,
  reference_id uuid,
  amount numeric,
  status text,
  description text,
  network text,
  provider_reference text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_from timestamptz := COALESCE(p_from, now() - interval '30 days');
  v_to timestamptz := COALESCE(p_to, now());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;

  RETURN QUERY
  SELECT * FROM (
    SELECT wt.created_at,
           'wallet_transaction'::text,
           wt.reference_type,
           wt.reference_id,
           wt.amount,
           wt.type,
           wt.description,
           NULL::text,
           NULL::text
    FROM public.wallet_transactions wt
    WHERE wt.created_at >= v_from AND wt.created_at <= v_to

    UNION ALL

    SELECT p.created_at,
           'payment'::text,
           CASE WHEN p.order_id IS NULL THEN 'delivery_request' ELSE 'order' END,
           COALESCE(p.order_id, p.delivery_request_id),
           p.amount,
           p.status::text,
           'Paiement FeexPay',
           NULL::text,
           p.transaction_reference
    FROM public.payments p
    WHERE p.created_at >= v_from AND p.created_at <= v_to

    UNION ALL

    SELECT c.created_at,
           'shop_commission'::text,
           'order_shop_commission'::text,
           c.order_id,
           c.commission_amount,
           'recorded'::text,
           pg_catalog.format(
             'Commission vente boutique %s — taux %s%% sur %s FCFA',
             COALESCE(s.name, c.shop_id::text),
             c.commission_rate,
             c.sale_amount
           ),
           NULL::text,
           c.shop_id::text
    FROM public.commissions c
    LEFT JOIN public.shops s ON s.id = c.shop_id
    WHERE c.created_at >= v_from AND c.created_at <= v_to

    UNION ALL

    SELECT wr.created_at,
           'withdrawal'::text,
           'wallet_withdrawal',
           wr.id,
           wr.amount,
           wr.status,
           'Retrait wallet',
           wr.network,
           wr.provider_reference
    FROM public.wallet_withdrawal_requests wr
    WHERE wr.created_at >= v_from AND wr.created_at <= v_to

    UNION ALL

    SELECT d.created_at,
           'delivery_split'::text,
           'delivery',
           d.id,
           d.delivery_fee,
           d.status::text,
           'Répartition frais de livraison',
           d.delivery_mode,
           NULL::text
    FROM public.deliveries d
    WHERE d.created_at >= v_from AND d.created_at <= v_to
  ) events
  ORDER BY event_time DESC
  LIMIT v_limit OFFSET v_offset;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_financial_events(timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_financial_events(timestamptz, timestamptz, integer, integer) TO authenticated;

COMMIT;
