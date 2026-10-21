-- Alliance Colis V1 — retirer l'exécution API publique d'une fonction de trigger interne.
-- Aucun trigger, livraison, offre ou donnée métier n'est modifié.
BEGIN;

DO $preflight$
DECLARE
  v_function oid := to_regprocedure('public.trigger_auto_dispatch_new_delivery()');
BEGIN
  IF v_function IS NULL THEN
    RAISE EXCEPTION 'dispatch_acl_precondition_failed: function_missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.deliveries'::regclass
      AND tgfoid = v_function
      AND tgname = 'deliveries_auto_dispatch_new'
      AND NOT tgisinternal
      AND tgenabled <> 'D'
  ) THEN
    RAISE EXCEPTION 'dispatch_acl_precondition_failed: expected_trigger_missing_or_disabled';
  END IF;
END;
$preflight$;

-- Cette fonction n'est pas une RPC. Elle est invoquée uniquement par le trigger.
REVOKE ALL ON FUNCTION public.trigger_auto_dispatch_new_delivery()
  FROM PUBLIC, anon, authenticated;

DO $postflight$
DECLARE
  v_function oid := to_regprocedure('public.trigger_auto_dispatch_new_delivery()');
BEGIN
  IF has_function_privilege('anon', v_function, 'EXECUTE')
     OR has_function_privilege('authenticated', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'dispatch_acl_postflight_failed: api_execute_still_granted';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.deliveries'::regclass
      AND tgfoid = v_function
      AND tgname = 'deliveries_auto_dispatch_new'
      AND NOT tgisinternal
      AND tgenabled <> 'D'
  ) THEN
    RAISE EXCEPTION 'dispatch_acl_postflight_failed: trigger_missing_or_disabled';
  END IF;
END;
$postflight$;

COMMIT;
