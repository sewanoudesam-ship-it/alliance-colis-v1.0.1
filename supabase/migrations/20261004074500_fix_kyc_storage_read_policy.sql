-- Alliance Colis V1
-- Autorise createSignedUrl sur le bucket privé kyc.
-- Les justificatifs restent privés et ne sont lisibles que par le propriétaire ou un admin.

BEGIN;

DROP POLICY IF EXISTS auth_read_kyc_own_or_admin ON storage.objects;
CREATE POLICY auth_read_kyc_own_or_admin
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'kyc'
  AND (
    auth.uid()::text = (storage.foldername(name))[1]
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND 'admin' = ANY (p.roles)
    )
  )
);

COMMIT;
