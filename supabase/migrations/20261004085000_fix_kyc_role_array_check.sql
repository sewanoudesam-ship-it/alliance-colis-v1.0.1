-- Alliance Colis V1
-- Corrige l'erreur PostgreSQL « malformed array literal: courier »
-- lors de l'insertion d'une demande KYC.

CREATE OR REPLACE FUNCTION public.validate_kyc_role_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO public
AS $$
BEGIN
  IF NEW.requested_role = 'seller'
     AND EXISTS (
       SELECT 1
       FROM public.profiles p
       WHERE p.id = NEW.user_id
         AND 'courier' = ANY (p.roles)
     )
  THEN
    RAISE EXCEPTION 'Un utilisateur coursier ne peut pas devenir vendeur';
  END IF;

  IF NEW.requested_role = 'courier'
     AND EXISTS (
       SELECT 1
       FROM public.profiles p
       WHERE p.id = NEW.user_id
         AND 'seller' = ANY (p.roles)
     )
  THEN
    RAISE EXCEPTION 'Un utilisateur vendeur ne peut pas devenir coursier';
  END IF;

  RETURN NEW;
END;
$$;
