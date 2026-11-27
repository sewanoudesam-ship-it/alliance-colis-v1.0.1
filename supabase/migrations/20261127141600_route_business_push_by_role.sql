-- Route métier vers l'application Client ou Partners selon le type d'avis et le rôle.
-- Le user_id reste uniquement le destinataire individuel; il ne détermine pas l'application.
BEGIN;

CREATE OR REPLACE FUNCTION public.classify_notification_surface()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_roles public.user_role[];
  v_professional boolean;
BEGIN
  IF NEW.target_surface IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT roles INTO v_roles
  FROM public.profiles
  WHERE id = NEW.user_id;

  v_professional := v_roles IS NOT NULL AND (
    'seller'::public.user_role = ANY(v_roles)
    OR 'courier'::public.user_role = ANY(v_roles)
    OR 'seller_pending'::public.user_role = ANY(v_roles)
    OR 'courier_pending'::public.user_role = ANY(v_roles)
  );

  -- Le sens métier est prioritaire : les paiements clients restent Client,
  -- même si la personne possède également un rôle vendeur/coursier.
  IF NEW.type::text = 'payment' THEN
    NEW.target_surface := 'customer';
  ELSIF NEW.type::text = 'wallet' AND v_professional THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.reference_type = 'scheduled_wallet_payout' AND v_professional THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.reference_type = 'delivery'
     AND v_roles IS NOT NULL
     AND 'courier'::public.user_role = ANY(v_roles) THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.reference_type = 'referral_campaign' AND v_professional THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.type::text = 'kyc'
     AND v_roles IS NOT NULL
     AND (
       'seller_pending'::public.user_role = ANY(v_roles)
       OR 'courier_pending'::public.user_role = ANY(v_roles)
       OR 'seller'::public.user_role = ANY(v_roles)
       OR 'courier'::public.user_role = ANY(v_roles)
     ) THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.title IN ('Nouvelle commande reçue', 'Nouvelle commande à préparer')
     AND v_roles IS NOT NULL
     AND 'seller'::public.user_role = ANY(v_roles) THEN
    NEW.target_surface := 'professional';
  ELSE
    NEW.target_surface := 'customer';
  END IF;

  RETURN NEW;
END;
$$;

-- Rendre à nouveau visibles dans la cloche les crédits professionnels déjà créés
-- sans surface. Aucun push historique n'est renvoyé par cette mise à jour.
UPDATE public.notifications n
SET target_surface = 'professional'
FROM public.profiles p
WHERE p.id = n.user_id
  AND n.target_surface IS NULL
  AND (
    (n.type::text = 'wallet' AND (
      'seller'::public.user_role = ANY(p.roles)
      OR 'courier'::public.user_role = ANY(p.roles)
    ))
    OR (n.reference_type = 'delivery'
      AND 'courier'::public.user_role = ANY(p.roles))
    OR (n.reference_type = 'referral_campaign' AND (
      'seller'::public.user_role = ANY(p.roles)
      OR 'courier'::public.user_role = ANY(p.roles)
    ))
    OR (n.title IN ('Nouvelle commande reçue', 'Nouvelle commande à préparer')
      AND 'seller'::public.user_role = ANY(p.roles))
    OR (n.type::text = 'kyc' AND (
      'seller_pending'::public.user_role = ANY(p.roles)
      OR 'courier_pending'::public.user_role = ANY(p.roles)
      OR 'seller'::public.user_role = ANY(p.roles)
      OR 'courier'::public.user_role = ANY(p.roles)
    ))
  );

REVOKE ALL ON FUNCTION public.classify_notification_surface() FROM PUBLIC, anon, authenticated;

COMMIT;
