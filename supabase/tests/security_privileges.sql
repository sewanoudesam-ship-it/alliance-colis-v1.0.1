-- Contrat de permissions post-migrations. À exécuter sur une base de test
-- migrée (supabase test db) ; aucune donnée métier n’est lue ni modifiée.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.admin_set_profile_role(uuid,public.user_role)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.admin_set_profile_role(uuid,public.user_role)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: manual role assignment RPC must not be callable';
  END IF;

  IF has_function_privilege('anon', 'public.review_kyc_case(uuid,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.review_legacy_kyc_document(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: anon must not execute KYC decision RPCs';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.review_kyc_case(uuid,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.review_legacy_kyc_document(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: authenticated Admin UI must reach guarded KYC decision RPCs';
  END IF;

  IF has_column_privilege('authenticated', 'public.profiles', 'roles', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.kyc_documents', 'status', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.kyc_cases', 'status', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.kyc_case_documents', 'status', 'UPDATE') THEN
    RAISE EXCEPTION 'security test failed: clients must not directly update roles or KYC decisions';
  END IF;

  IF has_column_privilege('authenticated', 'public.products', 'status', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.products', 'reserved_quantity', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.shops', 'status', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.shops', 'owner_id', 'UPDATE') THEN
    RAISE EXCEPTION 'security test failed: clients must not directly update catalog decisions or aggregates';
  END IF;

  IF has_function_privilege('anon', 'public.claim_feexpay_payment(uuid,uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_feexpay_payment(uuid,uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.confirm_feexpay_payment(uuid,text,numeric,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.confirm_feexpay_payment(uuid,text,numeric,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: clients must not claim or confirm FeexPay payments directly';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.claim_feexpay_payment(uuid,uuid,uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.confirm_feexpay_payment(uuid,text,numeric,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: trusted Edge Functions require the payment RPCs';
  END IF;

  IF has_function_privilege('anon', 'public.admin_validate_order_for_delivery(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_validate_order_for_delivery(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: order delivery validation grants are invalid';
  END IF;

  IF has_function_privilege('anon', 'private.kyc_required_documents_present(uuid,public.user_role)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.kyc_required_documents_present(uuid,public.user_role)', 'EXECUTE') THEN
    RAISE EXCEPTION 'security test failed: private KYC validation helper must not be exposed';
  END IF;
END;
$$;
