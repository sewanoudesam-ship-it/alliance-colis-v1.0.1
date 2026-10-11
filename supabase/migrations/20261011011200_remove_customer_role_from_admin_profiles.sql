-- Alliance Colis: an administrator is not a customer by default.
-- Keep seller/courier role combinations customer-scoped; admin is separate.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_set_profile_role(p_user_id uuid, p_role public.user_role)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND 'admin'::public.user_role = ANY (roles)
  ) THEN
    RAISE EXCEPTION 'administrator privileges required';
  END IF;

  IF p_role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'admin role cannot be granted through this endpoint';
  END IF;

  UPDATE public.profiles
  SET roles = CASE
    WHEN p_role = 'customer'::public.user_role THEN ARRAY['customer']::public.user_role[]
    ELSE ARRAY['customer', p_role]::public.user_role[]
  END,
  updated_at = pg_catalog.now()
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile not found';
  END IF;
END;
$$;

UPDATE public.profiles
SET roles = array_remove(roles, 'customer'::public.user_role),
    updated_at = pg_catalog.now()
WHERE 'admin'::public.user_role = ANY (roles)
  AND 'customer'::public.user_role = ANY (roles);

COMMIT;
