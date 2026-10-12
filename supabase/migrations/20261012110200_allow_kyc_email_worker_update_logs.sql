-- The queue worker updates delivery attempts through PostgREST using the
-- service_role JWT. Keep notification logs private to users while allowing
-- only the server worker to transition queue rows.
BEGIN;

DROP POLICY IF EXISTS notification_logs_service_role_update ON public.notification_logs;
CREATE POLICY notification_logs_service_role_update
  ON public.notification_logs
  FOR UPDATE
  TO service_role
  USING (true)
  WITH CHECK (true);

COMMIT;
