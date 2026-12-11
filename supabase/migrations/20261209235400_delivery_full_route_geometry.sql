BEGIN;
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS route_geometry jsonb;
COMMIT;
