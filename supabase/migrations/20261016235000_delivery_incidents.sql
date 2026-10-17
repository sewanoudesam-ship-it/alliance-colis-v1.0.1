BEGIN;

CREATE TABLE IF NOT EXISTS public.delivery_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE RESTRICT,
  code text NOT NULL,
  severity text NOT NULL DEFAULT 'blocking',
  status text NOT NULL DEFAULT 'open',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id),
  resolution_note text,
  CONSTRAINT delivery_incidents_code_check CHECK (code IN (
    'missing_delivery_mode',
    'missing_origin_coordinates',
    'missing_destination_coordinates',
    'invalid_origin_coordinates',
    'invalid_destination_coordinates',
    'courier_position_invalid',
    'courier_position_stale',
    'route_provider_unavailable'
  )),
  CONSTRAINT delivery_incidents_severity_check CHECK (severity IN ('warning', 'blocking', 'critical')),
  CONSTRAINT delivery_incidents_status_check CHECK (status IN ('open', 'resolved', 'ignored_with_reason')),
  CONSTRAINT delivery_incidents_resolution_check CHECK (
    (status = 'open' AND resolved_at IS NULL AND resolved_by IS NULL)
    OR (status <> 'open' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS delivery_incidents_delivery_code_status_uidx
  ON public.delivery_incidents(delivery_id, code, status);
CREATE INDEX IF NOT EXISTS delivery_incidents_open_idx
  ON public.delivery_incidents(status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS delivery_incidents_delivery_idx
  ON public.delivery_incidents(delivery_id, created_at DESC);

ALTER TABLE public.delivery_incidents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.delivery_incidents FROM anon, authenticated;
GRANT SELECT ON TABLE public.delivery_incidents TO authenticated;

DROP POLICY IF EXISTS delivery_incidents_admin_select ON public.delivery_incidents;
CREATE POLICY delivery_incidents_admin_select ON public.delivery_incidents
  FOR SELECT TO authenticated
  USING (public.is_admin_user());

COMMIT;
