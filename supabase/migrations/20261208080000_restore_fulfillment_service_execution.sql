-- Restore the execution contract used by the automatic-order-fulfillment Edge Function.
-- Keep these internal helpers inaccessible to authenticated clients.
BEGIN;

REVOKE ALL ON FUNCTION public.consolidate_order_package(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consolidate_order_package(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.create_delivery_for_package(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_delivery_for_package(uuid) TO service_role;

COMMIT;
