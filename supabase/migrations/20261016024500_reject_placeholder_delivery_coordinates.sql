-- Reject the GPS placeholder (0,0) for all new or updated orders.
-- Existing historical rows are intentionally left untouched for auditability.
BEGIN;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_delivery_coordinates_not_placeholder_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_delivery_coordinates_not_placeholder_check
  CHECK (
    delivery_latitude IS NULL
    OR delivery_longitude IS NULL
    OR NOT (delivery_latitude = 0 AND delivery_longitude = 0)
  ) NOT VALID;

COMMIT;
