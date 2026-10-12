-- KYC email worker: the deployed Edge Function uses service_role and must be
-- able to read the queue payload and update delivery attempts. Keep public and
-- authenticated access unchanged; grant only the worker role what it needs.
BEGIN;

GRANT SELECT ON TABLE public.profiles, public.notifications, public.kyc_cases TO service_role;
GRANT UPDATE ON TABLE public.notification_logs TO service_role;

COMMIT;
