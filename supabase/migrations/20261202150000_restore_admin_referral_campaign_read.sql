-- Alliance Colis — lecture admin des campagnes de parrainage
-- Correctif minimal : l’interface admin utilise la RPC contrôlée, sans accès direct à la table.
-- Aucune campagne n’est créée ou activée par cette migration.

BEGIN;

REVOKE ALL ON FUNCTION public.admin_list_referral_campaigns() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_campaigns() TO authenticated;

COMMIT;
