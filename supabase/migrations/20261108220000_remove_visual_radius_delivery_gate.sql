-- The 3 km circle is a visual search/reference aid, not a delivery limit.
-- Remove the previously introduced server gate so every delivery mode can
-- route and price a valid, confirmed coordinate independently.
BEGIN;
DROP TRIGGER IF EXISTS delivery_quotes_precision_radius_trigger ON public.delivery_quotes;
DROP FUNCTION IF EXISTS public.enforce_delivery_quote_precision_radius();
COMMIT;
