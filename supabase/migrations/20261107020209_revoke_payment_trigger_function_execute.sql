-- Trigger functions are database-internal entry points, not public RPCs.
REVOKE ALL ON FUNCTION public.confirm_order_after_payment()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.confirm_stock_after_payment()
  FROM PUBLIC, anon, authenticated, service_role;
