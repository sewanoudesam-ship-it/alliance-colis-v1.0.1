-- Alliance Colis: tarif serveur unique et snapshot de route restante Mapbox.
-- Additif: ne modifie ni les commandes historiques ni les paiements.
BEGIN;

CREATE OR REPLACE FUNCTION public.calculate_delivery_fee(distance numeric)
RETURNS numeric
LANGUAGE plpgsql
SET search_path = 'pg_catalog', 'public'
AS $$
BEGIN
  IF distance IS NULL OR distance < 0 THEN
    RAISE EXCEPTION 'invalid delivery distance';
  END IF;

  -- Méthode A validée: tout kilomètre entamé au-delà de 5 km est facturé.
  RETURN 1000 + GREATEST(0, CEIL(distance - 5)) * 100;
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_delivery_fee(numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_delivery_fee(numeric) TO service_role;

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS remaining_route_distance_m integer,
  ADD COLUMN IF NOT EXISTS remaining_route_duration_seconds integer,
  ADD COLUMN IF NOT EXISTS remaining_route_geometry jsonb,
  ADD COLUMN IF NOT EXISTS remaining_route_calculated_at timestamptz,
  ADD COLUMN IF NOT EXISTS remaining_route_status text NOT NULL DEFAULT 'not_calculated';

ALTER TABLE public.deliveries
  DROP CONSTRAINT IF EXISTS deliveries_remaining_route_status_check,
  ADD CONSTRAINT deliveries_remaining_route_status_check
    CHECK (remaining_route_status IN ('not_calculated', 'calculated', 'unavailable', 'stale')),
  DROP CONSTRAINT IF EXISTS deliveries_remaining_route_distance_check,
  ADD CONSTRAINT deliveries_remaining_route_distance_check
    CHECK (remaining_route_distance_m IS NULL OR remaining_route_distance_m >= 0),
  DROP CONSTRAINT IF EXISTS deliveries_remaining_route_duration_check,
  ADD CONSTRAINT deliveries_remaining_route_duration_check
    CHECK (remaining_route_duration_seconds IS NULL OR remaining_route_duration_seconds >= 0);

CREATE INDEX IF NOT EXISTS idx_deliveries_remaining_route_status
  ON public.deliveries (remaining_route_status, remaining_route_calculated_at DESC);

COMMIT;
