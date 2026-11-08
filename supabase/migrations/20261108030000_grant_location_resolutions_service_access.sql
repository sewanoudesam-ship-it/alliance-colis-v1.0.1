-- Autorise les Edge Functions serveur à créer, lire et consommer
-- les résolutions de localisation temporaires.
-- Aucun accès n'est accordé à anon ou authenticated.
BEGIN;

GRANT SELECT, INSERT, UPDATE ON TABLE public.location_resolutions TO service_role;

COMMIT;
