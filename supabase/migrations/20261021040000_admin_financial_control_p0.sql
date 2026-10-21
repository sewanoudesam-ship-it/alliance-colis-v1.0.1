-- Alliance Colis V1 — P0 centre de contrôle admin.
-- Migration additive et non destructive : aucune écriture métier, aucun paiement.
-- Les lectures financières passent par des RPC SECURITY DEFINER réservées aux admins.

BEGIN;

-- Historique systématique des transitions de statut paiement.
CREATE OR REPLACE FUNCTION public.record_payment_transaction_status_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.payment_status_history (payment_id, old_status, new_status, changed_by, created_at)
    VALUES (
      NEW.id,
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status::text END,
      NEW.status::text,
      auth.uid(),
      now()
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_status_history_trigger ON public.payment_transactions;
CREATE TRIGGER payment_status_history_trigger
AFTER INSERT OR UPDATE OF status ON public.payment_transactions
FOR EACH ROW EXECUTE FUNCTION public.record_payment_transaction_status_history();

REVOKE ALL ON FUNCTION public.record_payment_transaction_status_history() FROM PUBLIC, anon, authenticated;

-- Rejoue uniquement l’historique manquant à partir de l’état courant des paiements.
-- Cette opération est additive et idempotente ; elle ne modifie aucun paiement.
INSERT INTO public.payment_status_history (payment_id, old_status, new_status, changed_by, created_at)
SELECT p.id, NULL, p.status::text, NULL, COALESCE(p.created_at, now())
FROM public.payment_transactions p
WHERE NOT EXISTS (
  SELECT 1 FROM public.payment_status_history h WHERE h.payment_id = p.id
);

CREATE OR REPLACE FUNCTION public.admin_financial_overview(
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_from timestamptz := COALESCE(p_from, now() - interval '30 days');
  v_to timestamptz := COALESCE(p_to, now());
  v_result jsonb;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF v_from > v_to THEN RAISE EXCEPTION 'invalid_period'; END IF;

  SELECT jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'wallets', COALESCE((SELECT jsonb_agg(x ORDER BY x.wallet_type) FROM (
      SELECT wallet_type, count(*)::bigint AS wallet_count,
             round(coalesce(sum(balance), 0), 2) AS balance_total
      FROM public.wallets GROUP BY wallet_type
    ) x), '[]'::jsonb),
    'wallet_transactions', jsonb_build_object(
      'credits', COALESCE((SELECT round(sum(amount), 2) FROM public.wallet_transactions WHERE type = 'credit' AND created_at >= v_from AND created_at <= v_to), 0),
      'debits', COALESCE((SELECT round(sum(amount), 2) FROM public.wallet_transactions WHERE type = 'debit' AND created_at >= v_from AND created_at <= v_to), 0),
      'count', (SELECT count(*) FROM public.wallet_transactions WHERE created_at >= v_from AND created_at <= v_to)
    ),
    'payments', COALESCE((SELECT jsonb_agg(x ORDER BY x.status) FROM (
      SELECT status::text AS status, count(*)::bigint AS payment_count, round(sum(amount), 2) AS amount_total
      FROM public.payments WHERE created_at >= v_from AND created_at <= v_to GROUP BY status
    ) x), '[]'::jsonb),
    'commissions', jsonb_build_object(
      'count', (SELECT count(*) FROM public.commissions WHERE created_at >= v_from AND created_at <= v_to),
      'amount', COALESCE((SELECT round(sum(commission_amount), 2) FROM public.commissions WHERE created_at >= v_from AND created_at <= v_to), 0)
    ),
    'delivery_split', jsonb_build_object(
      'delivery_fee', COALESCE((SELECT round(sum(delivery_fee), 2) FROM public.deliveries WHERE created_at >= v_from AND created_at <= v_to), 0),
      'courier_amount', COALESCE((SELECT round(sum(courier_amount), 2) FROM public.deliveries WHERE created_at >= v_from AND created_at <= v_to), 0),
      'alliance_amount', COALESCE((SELECT round(sum(alliance_amount), 2) FROM public.deliveries WHERE created_at >= v_from AND created_at <= v_to), 0)
    ),
    'withdrawals', COALESCE((SELECT jsonb_agg(x ORDER BY x.status) FROM (
      SELECT status, count(*)::bigint AS request_count, round(sum(amount), 2) AS amount_total
      FROM public.wallet_withdrawal_requests WHERE created_at >= v_from AND created_at <= v_to GROUP BY status
    ) x), '[]'::jsonb),
    'scheduled_payouts', COALESCE((SELECT jsonb_agg(x ORDER BY x.status) FROM (
      SELECT status, count(*)::bigint AS payout_count, round(sum(amount), 2) AS amount_total
      FROM public.scheduled_wallet_payouts WHERE created_at >= v_from AND created_at <= v_to GROUP BY status
    ) x), '[]'::jsonb),
    'anomalies', jsonb_build_object(
      'negative_wallets', (SELECT count(*) FROM public.wallets WHERE balance < 0),
      'paid_without_paid_at', (SELECT count(*) FROM public.payments WHERE status = 'paid' AND paid_at IS NULL),
      'pending_over_24h', (SELECT count(*) FROM public.payments WHERE status IN ('pending','processing','reconciliation_pending') AND created_at < now() - interval '24 hours'),
      'paid_without_commission', (SELECT count(*) FROM public.orders o WHERE o.status IN ('paid','preparing','in_delivery','delivered','completed') AND NOT EXISTS (SELECT 1 FROM public.commissions c WHERE c.order_id = o.id)),
      'delivery_split_missing', (SELECT count(*) FROM public.deliveries d WHERE d.status = 'delivered' AND (d.courier_amount IS NULL OR d.alliance_amount IS NULL))
    )
  ) INTO v_result;
  RETURN v_result;
END;
$$;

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
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_from timestamptz := COALESCE(p_from, now() - interval '30 days');
  v_to timestamptz := COALESCE(p_to, now());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT * FROM (
    SELECT wt.created_at, 'wallet_transaction'::text, wt.reference_type, wt.reference_id, wt.amount,
           wt.type, wt.description, NULL::text, NULL::text
    FROM public.wallet_transactions wt
    WHERE wt.created_at >= v_from AND wt.created_at <= v_to
    UNION ALL
    SELECT p.created_at, 'payment'::text,
           CASE WHEN p.order_id IS NULL THEN 'delivery_request' ELSE 'order' END,
           COALESCE(p.order_id, p.delivery_request_id), p.amount, p.status::text,
           'Paiement FeexPay', NULL::text, p.transaction_reference
    FROM public.payments p
    WHERE p.created_at >= v_from AND p.created_at <= v_to
    UNION ALL
    SELECT wr.created_at, 'withdrawal'::text, 'wallet_withdrawal', wr.id, wr.amount,
           wr.status, 'Retrait wallet', wr.network, wr.provider_reference
    FROM public.wallet_withdrawal_requests wr
    WHERE wr.created_at >= v_from AND wr.created_at <= v_to
    UNION ALL
    SELECT d.created_at, 'delivery_split'::text, 'delivery', d.id, d.delivery_fee,
           d.status::text, 'Répartition frais de livraison', d.delivery_mode, NULL::text
    FROM public.deliveries d
    WHERE d.created_at >= v_from AND d.created_at <= v_to
  ) events
  ORDER BY event_time DESC
  LIMIT v_limit OFFSET v_offset;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_courier_presence_overview()
RETURNS TABLE(
  courier_id uuid,
  full_name text,
  is_active boolean,
  is_online boolean,
  is_available boolean,
  last_seen_at timestamptz,
  presence_state text,
  gps_fresh boolean,
  active_delivery_id uuid,
  wallet_balance numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p.id, p.full_name, p.is_active,
         COALESCE(cp.is_online, false),
         COALESCE(cp.is_available, false),
         cp.last_seen_at,
         CASE
           WHEN COALESCE(cp.is_online, false) = false THEN 'offline'
           WHEN cp.last_seen_at IS NULL OR cp.last_seen_at < now() - interval '5 minutes' THEN 'stale'
           WHEN COALESCE(cp.is_available, false) THEN 'available'
           ELSE 'busy'
         END,
         (cp.last_seen_at IS NOT NULL AND cp.last_seen_at >= now() - interval '5 minutes'),
         d.id,
         COALESCE(w.balance, 0)
  FROM public.profiles p
  LEFT JOIN public.courier_presence cp ON cp.courier_id = p.id
  LEFT JOIN LATERAL (
    SELECT d1.id FROM public.deliveries d1
    WHERE d1.courier_id = p.id AND d1.status::text IN ('assigned','accepted','picked_up','in_progress')
    ORDER BY d1.updated_at DESC NULLS LAST LIMIT 1
  ) d ON true
  LEFT JOIN public.wallets w ON w.user_id = p.id AND w.wallet_type = 'courier'
  WHERE 'courier'::public.user_role = ANY(p.roles)
  ORDER BY presence_state, p.full_name;
$$;

-- Les RPC sont la seule surface de lecture admin pour les agrégats financiers.
REVOKE ALL ON FUNCTION public.admin_financial_overview(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_financial_overview(timestamptz, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_financial_events(timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_financial_events(timestamptz, timestamptz, integer, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_courier_presence_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_courier_presence_overview() TO authenticated;

COMMIT;
