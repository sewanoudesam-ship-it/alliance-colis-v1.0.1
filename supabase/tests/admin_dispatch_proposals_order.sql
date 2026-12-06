-- Contract test: the admin dispatch feed must order the UNION result through
-- explicit output aliases, not through PL/pgSQL OUT parameters or unnamed fields.
DO $test$
DECLARE
  v_rpc oid := to_regprocedure('public.admin_list_dispatch_proposals(integer,integer)');
  v_definition text;
BEGIN
  IF v_rpc IS NULL THEN
    RAISE EXCEPTION 'admin dispatch ORDER BY test failed: routine missing';
  END IF;

  SELECT pg_get_functiondef(v_rpc)
    INTO v_definition
  FROM pg_proc AS p
  WHERE p.oid = v_rpc
  LIMIT 1;

  IF v_definition NOT ILIKE '%FROM (%' OR v_definition NOT ILIKE '%AS events%' THEN
    RAISE EXCEPTION 'admin dispatch ORDER BY test failed: UNION result is not wrapped';
  END IF;
  IF v_definition NOT ILIKE '%events.created_at DESC%' OR v_definition NOT ILIKE '%events.delivery_id%' THEN
    RAISE EXCEPTION 'admin dispatch ORDER BY test failed: ORDER BY is not qualified';
  END IF;
  IF v_definition ILIKE '%ORDER BY created_at DESC, delivery_id%' THEN
    RAISE EXCEPTION 'admin dispatch ORDER BY test failed: ambiguous unqualified ORDER BY remains';
  END IF;
END;
$test$;
