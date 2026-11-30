-- Alliance Colis — compatibilité additive du parrainage à l'inscription.
-- Le réseau permanent est prioritaire; les codes de campagne historiques restent
-- acceptés en repli. Aucune table ni donnée promotionnelle n'est supprimée.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'private'
AS $function$
DECLARE
  v_referral_code text;
BEGIN
  INSERT INTO public.profiles (id, full_name, email, roles)
  VALUES (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', 'Utilisateur'),
    new.email,
    array['customer']::public.user_role[]
  );

  v_referral_code := nullif(trim(coalesce(new.raw_user_meta_data->>'referral_code', '')), '');
  IF v_referral_code IS NOT NULL THEN
    BEGIN
      -- Production possède le réseau permanent dans private; le test dynamique
      -- garde la migration compatible avec les environnements antérieurs.
      IF to_regprocedure('private.attach_referral_code_for_signup(uuid,text)') IS NOT NULL THEN
        EXECUTE 'SELECT private.attach_referral_code_for_signup($1, $2)'
          USING new.id, v_referral_code;
      ELSE
        RAISE EXCEPTION 'permanent_referral_network_unavailable';
      END IF;
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        -- Repli strictement legacy pour les codes promotionnels existants.
        IF to_regprocedure('public.attach_referral_signup_code(uuid,text)') IS NOT NULL THEN
          EXECUTE 'SELECT public.attach_referral_signup_code($1, $2)'
            USING new.id, v_referral_code;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- Un code invalide ne doit jamais empêcher la création du compte.
        NULL;
      END;
    END;
  END IF;

  RETURN new;
END;
$function$;
