-- Alliance Colis — contrôles admin de programmation des campagnes
-- Les RPC vérifient is_admin_user(); aucune campagne n’est créée par cette migration.

BEGIN;

GRANT EXECUTE ON FUNCTION public.admin_upsert_referral_campaign(uuid, text, text, text, timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_activate_referral_campaign(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_referral_campaign(uuid, text) TO authenticated;

COMMIT;
