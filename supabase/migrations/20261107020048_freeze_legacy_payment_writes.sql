-- Freeze the legacy payment write path after the canonical payments cutover.
-- Existing historical data is preserved; no payment or order row is rewritten.

REVOKE ALL ON FUNCTION public.confirm_payment_success(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.payment_transactions
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.payment_transactions DISABLE TRIGGER payment_status_history_trigger;
ALTER TABLE public.payment_transactions DISABLE TRIGGER payment_transactions_updated_at;
