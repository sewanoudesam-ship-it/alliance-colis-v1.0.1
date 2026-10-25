-- Contrat R5 de parrainage : à exécuter sur une base migrée.
-- Ce test ne lit aucune donnée métier et n’effectue aucune écriture.
DO $$
DECLARE
  v_window_definition text;
  v_partner_definition text;
  v_admin_definition text;
  v_campaign_rls boolean;
BEGIN
  IF to_regprocedure('public.get_referral_campaign_window()') IS NULL THEN
    RAISE EXCEPTION 'referral test failed: campaign window RPC is missing';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.get_referral_campaign_window()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_referral_campaign_window()', 'EXECUTE') THEN
    RAISE EXCEPTION 'referral test failed: campaign window RPC ACL is invalid';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.get_or_create_referral_invite_code(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.register_referral_by_code(text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.register_referral_relationship(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'referral test failed: authenticated partner RPC access is missing';
  END IF;

  IF has_function_privilege('anon', 'public.get_or_create_referral_invite_code(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.register_referral_by_code(text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.register_referral_relationship(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'referral test failed: anon must not execute participant RPCs';
  END IF;

  IF has_function_privilege('authenticated', 'public._record_referral_acquired_commission(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._record_referral_acquired_commission(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'referral test failed: internal commission hook must not be API callable';
  END IF;

  SELECT pg_get_functiondef('public.get_referral_campaign_window()'::regprocedure)
    INTO v_window_definition;
  IF v_window_definition NOT ILIKE '%clock_timestamp()%'
     OR v_window_definition NOT ILIKE '%starts_at <= s.as_of%'
     OR v_window_definition NOT ILIKE '%s.as_of < c.closes_at%'
     OR v_window_definition NOT ILIKE '%closes_at > s.as_of%'
     OR v_window_definition NOT ILIKE '%LIMIT 1%' THEN
    RAISE EXCEPTION 'referral test failed: single server-clock window contract is incomplete';
  END IF;

  SELECT pg_get_functiondef('public.is_referral_program_participant()'::regprocedure)
    INTO v_partner_definition;
  IF v_partner_definition NOT ILIKE '%seller%'
     OR v_partner_definition NOT ILIKE '%courier%'
     OR v_partner_definition NOT ILIKE '%customer%' THEN
    RAISE EXCEPTION 'referral test failed: participant role allow-list is incomplete';
  END IF;

  SELECT pg_get_functiondef('public.admin_upsert_referral_campaign(uuid,text,text,text,timestamptz,timestamptz)'::regprocedure)
    INTO v_admin_definition;
  IF v_admin_definition NOT ILIKE '%campaign_end_required%'
     OR v_admin_definition NOT ILIKE '%closes_at <= p_starts_at%' THEN
    RAISE EXCEPTION 'referral test failed: end date must be mandatory and after the start';
  END IF;

  SELECT c.relrowsecurity
    INTO v_campaign_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'referral_campaigns';
  IF coalesce(v_campaign_rls, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'referral test failed: referral campaign RLS must remain enabled';
  END IF;
END;
$$;
