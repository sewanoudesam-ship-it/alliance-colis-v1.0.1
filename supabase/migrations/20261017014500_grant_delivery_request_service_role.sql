BEGIN;

-- Les Edge Functions utilisent SUPABASE_SERVICE_ROLE_KEY via PostgREST.
-- Le service_role ne doit pas être bloqué par le REVOKE initial de delivery_requests.
GRANT SELECT, UPDATE ON TABLE public.delivery_requests TO service_role;

COMMIT;
