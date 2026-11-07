-- Contrat ACL du dispatcher interne. Read-only : le test vérifie uniquement le catalogue.
DO $test$
DECLARE
  v_dispatch oid := to_regprocedure('public.dispatch_next_courier(uuid,integer)');
  v_admin_dispatch oid := to_regprocedure('public.admin_dispatch_next_courier(uuid)');
  v_auto_dispatch oid := to_regprocedure('public.auto_dispatch_waiting_deliveries()');
  v_trigger_dispatch oid := to_regprocedure('public.trigger_auto_dispatch_new_delivery()');
  v_admin_definition text;
BEGIN
  IF v_dispatch IS NULL OR v_admin_dispatch IS NULL
     OR v_auto_dispatch IS NULL OR v_trigger_dispatch IS NULL THEN
    RAISE EXCEPTION 'dispatch ACL test failed: expected routine missing';
  END IF;

  IF has_function_privilege('anon', v_dispatch, 'EXECUTE')
     OR has_function_privilege('authenticated', v_dispatch, 'EXECUTE')
     OR has_function_privilege('service_role', v_dispatch, 'EXECUTE') THEN
    RAISE EXCEPTION 'dispatch ACL test failed: direct dispatcher execution is exposed';
  END IF;

  IF NOT has_function_privilege('authenticated', v_admin_dispatch, 'EXECUTE') THEN
    RAISE EXCEPTION 'dispatch ACL test failed: admin wrapper is not callable by authenticated';
  END IF;

  SELECT pg_get_functiondef(v_admin_dispatch)
    INTO v_admin_definition
  FROM pg_proc AS p
  WHERE p.oid = v_admin_dispatch
  LIMIT 1;
  IF v_admin_definition NOT ILIKE '%is_admin_user%' THEN
    RAISE EXCEPTION 'dispatch ACL test failed: admin wrapper guard is missing';
  END IF;

  IF has_function_privilege('authenticated', v_auto_dispatch, 'EXECUTE')
     OR has_function_privilege('authenticated', v_trigger_dispatch, 'EXECUTE') THEN
    RAISE EXCEPTION 'dispatch ACL test failed: internal worker or trigger is API callable';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    WHERE p.oid IN (v_admin_dispatch, v_auto_dispatch, v_trigger_dispatch)
      AND p.prosecdef
    GROUP BY p.proowner
    HAVING count(*) = 3
      AND pg_get_userbyid(p.proowner) = 'postgres'
    LIMIT 1
  ) THEN
    RAISE EXCEPTION 'dispatch ACL test failed: trusted wrappers are not owned SECURITY DEFINER routines';
  END IF;

  IF NOT has_function_privilege('postgres', v_dispatch, 'EXECUTE')
     OR NOT has_function_privilege('postgres', v_auto_dispatch, 'EXECUTE')
     OR NOT has_function_privilege('postgres', v_trigger_dispatch, 'EXECUTE') THEN
    RAISE EXCEPTION 'dispatch ACL test failed: trusted postgres execution path is unavailable';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger AS t
    WHERE t.tgfoid = v_trigger_dispatch
      AND NOT t.tgisinternal
      AND t.tgenabled <> 'D'
    LIMIT 1
  ) THEN
    RAISE EXCEPTION 'dispatch ACL test failed: automatic delivery trigger is missing or disabled';
  END IF;
END;
$test$;
