-- Restrict the internal SECURITY DEFINER dispatcher to trusted database callers.
-- Admin UI access remains through admin_dispatch_next_courier(), which checks is_admin_user().
-- The trigger and worker invoke this routine under their postgres owner context.
REVOKE ALL ON FUNCTION public.dispatch_next_courier(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
