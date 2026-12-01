-- Le moteur de campagnes legacy a été retiré/archivé en production.
-- Ne pas réactiver ses opérations d'écriture; les règles referral V2 restent la source de vérité.
REVOKE ALL ON FUNCTION public.admin_upsert_referral_campaign(uuid, text, text, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_activate_referral_campaign(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_referral_campaign(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_referral_overview() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_or_create_referral_invite_code(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_referral_invite_code(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.register_referral_by_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.register_referral_relationship(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_current_referral_campaigns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_referral_campaign_window() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_referral_campaign_window() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_referral_campaigns() FROM PUBLIC, anon, authenticated;

-- Seul le RPC admin à lecture seule des règles courantes est exposé à authenticated.
GRANT EXECUTE ON FUNCTION public.admin_list_referral_rate_rules() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_list_referral_rate_rules() FROM PUBLIC, anon;
