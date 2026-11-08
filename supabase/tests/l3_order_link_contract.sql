-- Read-only post-migration contract for the standalone L3 V1 flow.
-- This test inspects catalog metadata only; it creates no order, payment, or delivery.
DO $test$
DECLARE
  v_function regprocedure := pg_catalog.to_regprocedure(
    'public.create_delivery_request_draft(text, text, double precision, double precision, text, double precision, double precision, text, text, text, uuid, uuid)'
  );
  v_definition text;
BEGIN
  IF v_function IS NULL THEN
    RAISE EXCEPTION 'L3 order-link contract failed: current RPC signature is missing';
  END IF;

  SELECT pg_catalog.pg_get_functiondef(p.oid)
    INTO v_definition
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid = v_function
  LIMIT 1;

  IF v_definition NOT ILIKE '%l3_order_link_not_supported%' THEN
    RAISE EXCEPTION 'L3 order-link contract failed: non-null order_id is not rejected';
  END IF;

  IF NOT pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'L3 order-link contract failed: authenticated RPC access was lost';
  END IF;

  IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'L3 order-link contract failed: unexpected API role can execute the draft RPC';
  END IF;
END;
$test$;
