-- Lot 2 : résultat routier auditable, séparé de la distance aérienne de dispatch.
BEGIN;

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS route_distance_km numeric(10,3),
  ADD COLUMN IF NOT EXISTS route_duration_seconds integer,
  ADD COLUMN IF NOT EXISTS route_provider text,
  ADD COLUMN IF NOT EXISTS route_calculated_at timestamptz,
  ADD COLUMN IF NOT EXISTS route_status text NOT NULL DEFAULT 'not_calculated';

ALTER TABLE public.deliveries
  DROP CONSTRAINT IF EXISTS deliveries_route_status_check,
  ADD CONSTRAINT deliveries_route_status_check
    CHECK (route_status IN ('not_calculated', 'calculated', 'unavailable', 'stale')),
  DROP CONSTRAINT IF EXISTS deliveries_route_distance_check,
  ADD CONSTRAINT deliveries_route_distance_check
    CHECK (route_distance_km IS NULL OR route_distance_km >= 0),
  DROP CONSTRAINT IF EXISTS deliveries_route_duration_check,
  ADD CONSTRAINT deliveries_route_duration_check
    CHECK (route_duration_seconds IS NULL OR route_duration_seconds >= 0);

CREATE INDEX IF NOT EXISTS idx_deliveries_route_status ON public.deliveries(route_status);

COMMIT;
