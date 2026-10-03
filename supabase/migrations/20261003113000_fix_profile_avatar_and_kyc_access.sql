-- Alliance Colis V1
-- Corrige les droits manquants du profil avatar et du parcours KYC.
-- A appliquer uniquement après validation du backup production.

BEGIN;

-- Le client ne peut modifier que la colonne avatar_url de son propre profil.
-- La policy profile_update_self limite la ligne à auth.uid() = id.
GRANT UPDATE (avatar_url) ON TABLE public.profiles TO authenticated;

DROP POLICY IF EXISTS auth_delete_avatars_own ON storage.objects;
CREATE POLICY auth_delete_avatars_own
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'avatars'
  AND auth.uid()::text = (storage.foldername(name))[1]
);

-- Le client peut consulter sa demande et créer une demande pour son propre compte.
-- Les policies ci-dessous limitent les lignes; aucun INSERT/UPDATE libre n'est accordé.
GRANT SELECT, INSERT, UPDATE ON TABLE public.kyc_documents TO authenticated;
GRANT SELECT ON TABLE public.kyc_reviews TO authenticated;

DROP POLICY IF EXISTS kyc_documents_select_own_or_admin ON public.kyc_documents;
CREATE POLICY kyc_documents_select_own_or_admin
ON public.kyc_documents
FOR SELECT
TO authenticated
USING (
  user_id = auth.uid()
  OR EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND 'admin' = ANY (p.roles)
  )
);

DROP POLICY IF EXISTS kyc_documents_insert_own ON public.kyc_documents;
CREATE POLICY kyc_documents_insert_own
ON public.kyc_documents
FOR INSERT
TO authenticated
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS kyc_documents_update_admin ON public.kyc_documents;
CREATE POLICY kyc_documents_update_admin
ON public.kyc_documents
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND 'admin' = ANY (p.roles)
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND 'admin' = ANY (p.roles)
  )
);

DROP POLICY IF EXISTS kyc_reviews_select_admin ON public.kyc_reviews;
CREATE POLICY kyc_reviews_select_admin
ON public.kyc_reviews
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND 'admin' = ANY (p.roles)
  )
);

-- Le trigger doit pouvoir activer le rôle et écrire l'audit indépendamment
-- des RLS de l'appelant, sans exposer une fonction métier supplémentaire.
CREATE OR REPLACE FUNCTION public.activate_role_after_kyc()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'approved' AND OLD.status <> 'approved' THEN
    UPDATE public.profiles
    SET roles = CASE
      WHEN NEW.requested_role = 'seller'
        THEN ARRAY['customer','seller']::user_role[]
      WHEN NEW.requested_role = 'courier'
        THEN ARRAY['customer','courier']::user_role[]
      ELSE roles
    END,
    verified = TRUE,
    updated_at = NOW()
    WHERE id = NEW.user_id;

    INSERT INTO public.kyc_reviews (kyc_id, admin_id, decision)
    VALUES (NEW.id, NEW.reviewed_by, 'approved');
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.activate_role_after_kyc() FROM PUBLIC, anon, authenticated;

COMMIT;
