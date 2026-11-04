-- Alliance Colis: comptabiliser uniquement les paiements effectivement confirmés.
-- Migration source uniquement. Ne pas appliquer à un projet distant sans autorisation explicite.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_confirmed_order_payments(p_order_ids uuid[])
RETURNS TABLE(order_id uuid, paid_amount numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF COALESCE(cardinality(p_order_ids), 0) > 500 THEN RAISE EXCEPTION 'too_many_order_ids'; END IF;

  RETURN QUERY
  SELECT DISTINCT ON (p.order_id) p.order_id, p.amount
  FROM public.payments p
  WHERE p.order_id = ANY(COALESCE(p_order_ids, ARRAY[]::uuid[]))
    AND p.status::text = 'paid'
    AND p.paid_at IS NOT NULL
  ORDER BY p.order_id, p.paid_at DESC, p.created_at DESC, p.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_confirmed_order_payments(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_confirmed_order_payments(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_shop_accounting_analytics(
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_from timestamptz := COALESCE(p_from, now() - interval '30 days');
  v_to timestamptz := COALESCE(p_to, now());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_result jsonb;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF v_from > v_to THEN RAISE EXCEPTION 'invalid_period'; END IF;

  WITH
  shop_sales AS (
    SELECT oi.shop_id,
      COUNT(DISTINCT oi.order_id) FILTER (
        WHERE o.created_at >= v_from AND o.created_at <= v_to
          AND EXISTS (
            SELECT 1 FROM public.payments p
            WHERE p.order_id = o.id AND p.status::text = 'paid' AND p.paid_at IS NOT NULL
          )
      )::bigint AS paid_order_count,
      ROUND(COALESCE(SUM(oi.subtotal) FILTER (
        WHERE o.created_at >= v_from AND o.created_at <= v_to
          AND EXISTS (
            SELECT 1 FROM public.payments p
            WHERE p.order_id = o.id AND p.status::text = 'paid' AND p.paid_at IS NOT NULL
          )
      ), 0), 2) AS gross_sales
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    GROUP BY oi.shop_id
  ),
  shop_commissions AS (
    SELECT c.shop_id,
      ROUND(COALESCE(SUM(c.commission_amount) FILTER (WHERE c.created_at >= v_from AND c.created_at <= v_to), 0), 2) AS commission_amount,
      COUNT(*) FILTER (WHERE c.created_at >= v_from AND c.created_at <= v_to)::bigint AS commission_count
    FROM public.commissions c
    GROUP BY c.shop_id
  ),
  seller_wallets AS (
    SELECT w.user_id, w.id AS wallet_id, ROUND(COALESCE(w.balance, 0), 2) AS wallet_balance
    FROM public.wallets w
    WHERE w.wallet_type = 'seller'
  ),
  seller_pending AS (
    SELECT sw.wallet_id,
      ROUND(COALESCE(SUM(swp.amount) FILTER (WHERE swp.status IN ('pending','processing')), 0), 2) AS pending_balance,
      ROUND(COALESCE(SUM(swp.amount) FILTER (WHERE swp.status = 'failed'), 0), 2) AS failed_payout_amount
    FROM seller_wallets sw
    LEFT JOIN public.scheduled_wallet_payouts swp ON swp.wallet_id = sw.wallet_id
    GROUP BY sw.wallet_id
  ),
  seller_transactions AS (
    SELECT sw.wallet_id,
      ROUND(COALESCE(SUM(wt.amount) FILTER (WHERE wt.type = 'credit' AND wt.created_at >= v_from AND wt.created_at <= v_to), 0), 2) AS credits,
      ROUND(COALESCE(SUM(wt.amount) FILTER (WHERE wt.type = 'debit' AND wt.created_at >= v_from AND wt.created_at <= v_to), 0), 2) AS debits,
      MAX(wt.created_at) AS last_transaction_at
    FROM seller_wallets sw
    LEFT JOIN public.wallet_transactions wt ON wt.wallet_id = sw.wallet_id
    GROUP BY sw.wallet_id
  ),
  seller_withdrawals AS (
    SELECT sw.wallet_id,
      ROUND(COALESCE(SUM(wr.amount) FILTER (WHERE wr.created_at >= v_from AND wr.created_at <= v_to AND wr.status IN ('pending','processing')), 0), 2) AS withdrawals_pending,
      ROUND(COALESCE(SUM(wr.amount) FILTER (WHERE wr.created_at >= v_from AND wr.created_at <= v_to AND wr.status = 'paid'), 0), 2) AS withdrawals_paid,
      COUNT(*) FILTER (WHERE wr.created_at >= v_from AND wr.created_at <= v_to)::bigint AS withdrawal_count
    FROM seller_wallets sw
    LEFT JOIN public.wallet_withdrawal_requests wr ON wr.wallet_id = sw.wallet_id
    GROUP BY sw.wallet_id
  ),
  shop_rows AS (
    SELECT s.id AS shop_id,
      s.name AS shop_name,
      s.status::text AS shop_status,
      s.owner_id,
      COALESCE(owner_profile.full_name, 'Propriétaire non renseigné') AS owner_name,
      COALESCE(s.commission_rate, public.get_seller_commission_rate(COALESCE(s.total_sales, 0))) AS commission_rate,
      COALESCE(ss.paid_order_count, 0) AS paid_order_count,
      COALESCE(ss.gross_sales, 0) AS gross_sales,
      COALESCE(sc.commission_amount, 0) AS commission_amount,
      ROUND(COALESCE(ss.gross_sales, 0) - COALESCE(sc.commission_amount, 0), 2) AS seller_net,
      COALESCE(sw.wallet_balance, 0) AS wallet_available,
      COALESCE(sp.pending_balance, 0) AS wallet_pending,
      COALESCE(sp.failed_payout_amount, 0) AS failed_payout_amount,
      COALESCE(st.credits, 0) AS wallet_credits,
      COALESCE(st.debits, 0) AS wallet_debits,
      COALESCE(swt.withdrawals_pending, 0) AS withdrawals_pending,
      COALESCE(swt.withdrawals_paid, 0) AS withdrawals_paid,
      COALESCE(swt.withdrawal_count, 0) AS withdrawal_count,
      st.last_transaction_at
    FROM public.shops s
    LEFT JOIN public.profiles owner_profile ON owner_profile.id = s.owner_id
    LEFT JOIN shop_sales ss ON ss.shop_id = s.id
    LEFT JOIN shop_commissions sc ON sc.shop_id = s.id
    LEFT JOIN seller_wallets sw ON sw.user_id = s.owner_id
    LEFT JOIN seller_pending sp ON sp.wallet_id = sw.wallet_id
    LEFT JOIN seller_transactions st ON st.wallet_id = sw.wallet_id
    LEFT JOIN seller_withdrawals swt ON swt.wallet_id = sw.wallet_id
  ),
  daily_sales AS (
    SELECT day::date AS day,
      ROUND(COALESCE(SUM(oi.subtotal) FILTER (
        WHERE EXISTS (
          SELECT 1 FROM public.payments p
          WHERE p.order_id = o.id AND p.status::text = 'paid' AND p.paid_at IS NOT NULL
        )
      ), 0), 2) AS gross_sales,
      COUNT(DISTINCT o.id) FILTER (
        WHERE EXISTS (
          SELECT 1 FROM public.payments p
          WHERE p.order_id = o.id AND p.status::text = 'paid' AND p.paid_at IS NOT NULL
        )
      )::bigint AS paid_orders,
      0::numeric AS commissions
    FROM generate_series(date_trunc('day', v_from), date_trunc('day', v_to), interval '1 day') day
    LEFT JOIN public.orders o ON o.created_at >= day AND o.created_at < day + interval '1 day'
    LEFT JOIN public.order_items oi ON oi.order_id = o.id
    GROUP BY day
  ),
  daily_commissions AS (
    SELECT date_trunc('day', c.created_at)::date AS day,
      ROUND(COALESCE(SUM(c.commission_amount), 0), 2) AS commissions
    FROM public.commissions c
    WHERE c.created_at >= v_from AND c.created_at <= v_to
    GROUP BY date_trunc('day', c.created_at)::date
  ),
  daily_rows AS (
    SELECT ds.day, ds.gross_sales, ds.paid_orders, COALESCE(dc.commissions, 0) AS commissions
    FROM daily_sales ds
    LEFT JOIN daily_commissions dc ON dc.day = ds.day
    ORDER BY day
  ),
  totals AS (
    SELECT COUNT(*)::bigint AS shop_count,
      COUNT(*) FILTER (WHERE shop_status = 'approved')::bigint AS approved_shop_count,
      ROUND(COALESCE(SUM(gross_sales), 0), 2) AS gross_sales,
      ROUND(COALESCE(SUM(commission_amount), 0), 2) AS commission_amount,
      ROUND(COALESCE(SUM(seller_net), 0), 2) AS seller_net,
      ROUND(COALESCE(SUM(wallet_available), 0), 2) AS wallet_available,
      ROUND(COALESCE(SUM(wallet_pending), 0), 2) AS wallet_pending,
      ROUND(COALESCE(SUM(withdrawals_pending), 0), 2) AS withdrawals_pending,
      ROUND(COALESCE(SUM(withdrawals_paid), 0), 2) AS withdrawals_paid,
      ROUND(COALESCE(SUM(failed_payout_amount), 0), 2) AS failed_payout_amount
    FROM shop_rows
  )
  SELECT jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'totals', (SELECT to_jsonb(t) FROM totals t),
    'shops', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.gross_sales DESC, x.shop_name) FROM (SELECT * FROM shop_rows ORDER BY gross_sales DESC, shop_name LIMIT v_limit OFFSET v_offset) x), '[]'::jsonb),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day) FROM daily_rows d), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_shop_accounting_analytics(timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_shop_accounting_analytics(timestamptz, timestamptz, integer, integer) TO authenticated;

COMMIT;
