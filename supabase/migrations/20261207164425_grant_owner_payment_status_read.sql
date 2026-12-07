BEGIN;

-- RLS already restricts payment rows to their owner. Grant only the columns
-- required by the client status UI; provider_response remains server-only.
GRANT SELECT (
  id,
  order_id,
  delivery_request_id,
  digital_order_id,
  user_id,
  provider,
  transaction_reference,
  amount,
  status,
  paid_at,
  created_at,
  updated_at
) ON TABLE public.payments TO authenticated;

COMMIT;
