-- Alliance Colis V1: owner-scoped withdrawal traceability.
-- Exposes only the authenticated user's own withdrawal requests, payout metadata
-- and audit events. PIN hashes and provider payloads are never returned.

CREATE OR REPLACE FUNCTION public.list_my_wallet_withdrawal_history()
RETURNS TABLE(
  request_id uuid,
  amount numeric,
  status text,
  network text,
  phone text,
  provider_reference text,
  rejection_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  processed_at timestamptz,
  payout_attempt_id uuid,
  payout_status text,
  payout_reference text,
  payout_last_error text,
  payout_created_at timestamptz,
  audit_events jsonb
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    r.id,
    r.amount,
    r.status,
    r.network,
    r.phone,
    COALESCE(r.provider_reference, a.provider_reference),
    r.rejection_reason,
    r.created_at,
    r.updated_at,
    r.processed_at,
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
  LEFT JOIN LATERAL (
    SELECT p.*
    FROM public.feexpay_payout_attempts AS p
    WHERE p.withdrawal_request_id = r.id
    ORDER BY p.created_at DESC
    LIMIT 1
  ) AS a ON true
  WHERE w.id = public.wallet_current_user_wallet()
  ORDER BY r.created_at DESC
  LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.list_my_wallet_withdrawal_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_wallet_withdrawal_history() TO authenticated;
