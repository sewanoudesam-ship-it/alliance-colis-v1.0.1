-- Test de non-régression — parrainage conforme au PDF
-- À exécuter sur une base de test après application de la migration corrective.

DO $$
DECLARE
  v_participant_definition text;
  v_legacy_definition text;
  v_modern_definition text;
  v_rate_rule_count integer;
BEGIN
  SELECT pg_get_functiondef(p.oid)
  INTO v_participant_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'is_referral_program_participant'
    AND pg_get_function_identity_arguments(p.oid) = ''
  LIMIT 1;

  IF v_participant_definition IS NULL
     OR position('customer' IN lower(v_participant_definition)) = 0 THEN
    RAISE EXCEPTION 'Le client ordinaire n''est pas inclus dans le participant universel';
  END IF;

  SELECT pg_get_functiondef(p.oid)
  INTO v_legacy_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = '_record_referral_acquired_commission'
  LIMIT 1;

  IF v_legacy_definition IS NULL
     OR position('referral_bonus_ledger' IN v_legacy_definition) > 0
     OR position('referral_relationships' IN v_legacy_definition) > 0 THEN
    RAISE EXCEPTION 'Le calcul legacy commission reste actif';
  END IF;

  SELECT pg_get_functiondef(p.oid)
  INTO v_modern_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND p.proname = 'calculate_and_record_referral'
  LIMIT 1;

  IF v_modern_definition IS NULL
     OR position('referral_rate_rules' IN v_modern_definition) = 0 THEN
    RAISE EXCEPTION 'Le moteur moderne ne lit pas referral_rate_rules';
  END IF;

  SELECT count(*)
  INTO v_rate_rule_count
  FROM public.referral_rate_rules
  WHERE active IS TRUE
    AND category IN ('courier', 'physical_shop', 'digital_seller', 'ordinary_customer');

  IF v_rate_rule_count <> 4 THEN
    RAISE EXCEPTION 'Les quatre règles actives du PDF ne sont pas présentes';
  END IF;
END;
$$;
