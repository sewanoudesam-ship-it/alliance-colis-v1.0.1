-- Edge Function quote-delivery : droits minimaux du rôle serveur.
-- Aucun accès n'est accordé à anon ou authenticated.
BEGIN;

GRANT SELECT ON TABLE public.delivery_rates TO service_role;
GRANT INSERT, SELECT ON TABLE public.delivery_quotes TO service_role;

COMMIT;
