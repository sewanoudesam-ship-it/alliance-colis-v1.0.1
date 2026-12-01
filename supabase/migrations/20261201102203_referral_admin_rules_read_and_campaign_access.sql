-- Expose les règles de parrainage à l'administration sans accès direct aux tables.
-- Les valeurs financières restent celles définies dans referral_rate_rules.
CREATE OR REPLACE FUNCTION public.admin_list_referral_rate_rules()
RETURNS TABLE (
  category text,
  direct_rate numeric,
  indirect_rate numeric,
  calculation_basis text,
  funding_source text,
  active boolean,
  source_document text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  RETURN QUERY
  SELECT r.category, r.direct_rate, r.indirect_rate, r.calculation_basis,
         r.funding_source, r.active, r.source_document
  FROM public.referral_rate_rules AS r
  ORDER BY r.category;
END;
$function$;

-- Liste admin contrôlée, sans ouvrir SELECT direct sur referral_campaigns.
CREATE OR REPLACE FUNCTION public.admin_list_referral_campaigns()
RETURNS TABLE (
  id uuid,
  code text,
  name text,
  status text,
  bonus_rate numeric,
  max_direct_referrals integer,
  starts_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  RETURN QUERY
  SELECT c.id, c.code, c.name, c.status, c.bonus_rate,
         c.max_direct_referrals, c.starts_at, c.closes_at,
         c.created_at, c.updated_at
  FROM public.referral_campaigns AS c
  ORDER BY c.created_at DESC
  LIMIT 100;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_referral_rate_rules() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_campaigns() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_rate_rules() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_campaigns() TO authenticated;

-- Ces RPC SECURITY DEFINER vérifient déjà is_admin_user() à l'intérieur.
-- Ne pas accorder d'accès direct aux tables financières.
REVOKE ALL ON FUNCTION public.admin_referral_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_upsert_referral_campaign(uuid, text, text, text, timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_activate_referral_campaign(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.close_referral_campaign(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referral_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_upsert_referral_campaign(uuid, text, text, text, timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_activate_referral_campaign(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_referral_campaign(uuid, text) TO authenticated;
