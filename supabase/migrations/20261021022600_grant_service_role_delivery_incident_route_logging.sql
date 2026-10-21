-- L'Edge Function de routage journalise les erreurs contrôlées dans delivery_incidents.
GRANT SELECT, INSERT, UPDATE ON TABLE public.delivery_incidents TO service_role;
