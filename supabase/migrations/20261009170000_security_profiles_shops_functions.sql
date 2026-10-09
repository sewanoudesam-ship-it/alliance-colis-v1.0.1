-- Alliance Colis production hardening.
-- Précondition : sauvegarde restaurable et tests sur environnement de préproduction.
-- Cette migration ne modifie aucune donnée existante.
BEGIN;

-- 1. Réduire les mises à jour directes du profil à la photo de profil.
-- Les rôles, la vérification et l'activation ne doivent jamais être modifiables
-- par un utilisateur sur sa propre ligne.
REVOKE UPDATE ON TABLE public.profiles FROM authenticated;
GRANT UPDATE (avatar_url) ON TABLE public.profiles TO authenticated;

-- 2. Autorité admin explicite pour changer un rôle, avec contrôle côté serveur.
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
REVOKE ALL ON FUNCTION public.admin_set_profile_role(uuid, public.user_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_profile_role(uuid, public.user_role) TO authenticated;

-- 3. Un utilisateur vendeur peut créer sa boutique, mais uniquement en attente.
-- L'approbation reste réservée à l'administration par la policy UPDATE existante.
GRANT INSERT ON TABLE public.shops TO authenticated;
DROP POLICY IF EXISTS shops_insert_owner ON public.shops;
CREATE POLICY shops_insert_owner
ON public.shops
FOR INSERT
TO authenticated
WITH CHECK (
  owner_id = auth.uid()
  AND status = 'pending'::public.shop_status
  AND EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND 'seller'::public.user_role = ANY (roles)
  )
);

-- 4. Corriger la surface d'exécution de la fonction trigger KYC.
-- Elle est appelée par PostgreSQL, pas par l'API REST.
REVOKE ALL ON FUNCTION public.notify_kyc_status_change() FROM PUBLIC, anon, authenticated, service_role;

-- 5. Épingler le search_path de toutes les fonctions public encore mutables.
-- pg_catalog est prioritaire ; public reste explicitement disponible pour les
-- types et fonctions métier qualifiés dans le code existant.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure::text AS signature
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend d
        JOIN pg_catalog.pg_extension e ON e.oid = d.refobjid
        WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
  LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s SET search_path = pg_catalog, public', f.signature);
  END LOOP;
END;
$$;

COMMIT;
