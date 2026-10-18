-- Lot 1 — un rôle admin ne suffit pas : le profil doit aussi être actif.
-- Toutes les fonctions/RLS qui appellent public.is_admin_user() héritent de ce contrôle.
-- La fonction privée n’est pas exposée par l’API; aucune permission anon n’est ajoutée.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.is_admin_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
      AND p.is_active IS TRUE
      AND 'admin'::public.user_role = ANY (p.roles)
  );
$$;

REVOKE ALL ON FUNCTION private.is_admin_user() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.is_admin_user();
$$;

REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO authenticated;

-- Remplace les anciens tests inline qui ne regardaient que le rôle.
DROP POLICY IF EXISTS auth_read_kyc_own_or_admin ON storage.objects;
CREATE POLICY auth_read_kyc_own_or_admin
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'kyc'
  AND (
    auth.uid()::text = (storage.foldername(name))[1]
    OR public.is_admin_user()
  )
);

DROP POLICY IF EXISTS kyc_documents_select_own_or_admin ON public.kyc_documents;
CREATE POLICY kyc_documents_select_own_or_admin
ON public.kyc_documents
FOR SELECT
TO authenticated
USING (user_id = auth.uid() OR public.is_admin_user());

DROP POLICY IF EXISTS kyc_reviews_select_admin ON public.kyc_reviews;
CREATE POLICY kyc_reviews_select_admin
ON public.kyc_reviews
FOR SELECT
TO authenticated
USING (public.is_admin_user());

COMMIT;
