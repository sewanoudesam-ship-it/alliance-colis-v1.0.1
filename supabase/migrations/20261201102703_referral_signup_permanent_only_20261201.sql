-- Les codes transmis à l'inscription sont traités uniquement par le réseau permanent.
-- Un code invalide ne bloque pas la création du compte et ne déclenche aucun repli legacy.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_referral_code text;
  v_relationship_id uuid;
  v_outcome text := 'skipped_no_code';
  v_error_state text;
  v_error_code text;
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
      v_relationship_id := private.attach_referral_code_for_signup(new.id, v_referral_code);
      IF v_relationship_id IS NULL THEN
        RAISE EXCEPTION 'permanent_referral_attribution_returned_null';
      END IF;
      v_outcome := 'attributed_permanent';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS
        v_error_state = RETURNED_SQLSTATE,
        v_error_code = MESSAGE_TEXT;
      v_outcome := 'invalid_or_unavailable_code';
    END;
  END IF;

  BEGIN
    INSERT INTO private.referral_signup_attribution_audit (
      user_id, code_fingerprint, outcome, relationship_id, error_sqlstate, error_code
    )
    VALUES (
      new.id,
      CASE WHEN v_referral_code IS NULL THEN NULL ELSE md5(upper(v_referral_code)) END,
      v_outcome,
      CASE WHEN v_outcome = 'attributed_permanent' THEN v_relationship_id ELSE NULL END,
      v_error_state,
      v_error_code
    )
    ON CONFLICT (user_id) DO UPDATE SET
      code_fingerprint = EXCLUDED.code_fingerprint,
      outcome = EXCLUDED.outcome,
      relationship_id = EXCLUDED.relationship_id,
      error_sqlstate = EXCLUDED.error_sqlstate,
      error_code = EXCLUDED.error_code,
      attempted_at = now();
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN new;
END;
$function$;
