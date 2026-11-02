-- Alliance Colis V1: admin withdrawal traceability.
-- Admin-only read model; excludes wallet PIN hashes and raw provider payloads.

CREATE OR REPLACE FUNCTION public.list_admin_wallet_withdrawal_history(p_status text DEFAULT 'all')
RETURNS TABLE(
  request_id uuid,
  wallet_id uuid,
  amount numeric,
  status text,
  network text,
  phone text,
  owner_name text,
  owner_email text,
  owner_phone text,
  created_at timestamptz,
  updated_at timestamptz,
  processed_at timestamptz,
  provider_reference text,
  rejection_reason text,
  payout_attempt_id uuid,
  payout_status text,
  payout_reference text,
  payout_last_error text,
  payout_created_at timestamptz,
  audit_events jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.wallet_id,
    r.amount,
    r.status,
    r.network,
    r.phone,
    p.full_name,
    p.email,
    p.phone,
    r.created_at,
    r.updated_at,
    r.processed_at,
    COALESCE(r.provider_reference, a.provider_reference),
    r.rejection_reason,
    a.id,
    a.status,
    a.provider_reference,
    NULLIF(pg_catalog.left(a.last_error, 500), ''),
    a.created_at,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'from_status', wa.from_status,
            'to_status', wa.to_status,
            'actor_type', wa.actor_type,
            'reason', wa.reason,
            'provider_reference', wa.provider_reference,
            'created_at', wa.created_at
          ) ORDER BY wa.created_at ASC
        )
        FROM public.wallet_withdrawal_audit AS wa
        WHERE wa.request_id = r.id
      ),
      '[]'::jsonb
    )
  FROM public.wallet_withdrawal_requests AS r
  JOIN public.wallets AS w ON w.id = r.wallet_id
  JOIN public.profiles AS p ON p.id = w.user_id
  LEFT JOIN LATERAL (
    SELECT x.*
    FROM public.feexpay_payout_attempts AS x
    WHERE x.withdrawal_request_id = r.id
    ORDER BY x.created_at DESC
    LIMIT 1
  ) AS a ON true
  WHERE COALESCE(NULLIF(pg_catalog.lower(p_status), ''), 'all') = 'all'
     OR r.status = pg_catalog.lower(p_status)
  ORDER BY CASE WHEN r.status = 'pending' THEN 0 WHEN r.status = 'processing' THEN 1 ELSE 2 END,
           r.created_at ASC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.list_admin_wallet_withdrawal_history(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_admin_wallet_withdrawal_history(text) TO authenticated;
