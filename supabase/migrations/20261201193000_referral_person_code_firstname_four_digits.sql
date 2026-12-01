-- Alliance Colis — codes permanents de parrainage
-- Format canonique : PREMIERPRENOM1234.
-- Le préfixe est déterminé côté serveur à partir du prénom du profil.
-- L'utilisateur ne peut modifier que les quatre chiffres finaux.
-- Les relations et les écritures financières ne sont pas modifiées.

BEGIN;

ALTER TABLE public.referral_member_codes
  DROP CONSTRAINT IF EXISTS referral_member_codes_code_format_check;

CREATE OR REPLACE FUNCTION private.referral_first_name_prefix(p_full_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(
    upper(regexp_replace(split_part(trim(coalesce(p_full_name, '')), ' ', 1), '[^[:alpha:]]', '', 'g')),
    ''
  );
$$;

CREATE OR REPLACE FUNCTION private.referral_code_digits(p_user_id uuid, p_attempt integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT lpad(
    mod(hashtext(p_user_id::text || ':' || p_attempt)::bigint + 2147483648, 10000)::text,
    4,
    '0'
  );
$$;

CREATE OR REPLACE FUNCTION private.ensure_referral_member_code_for_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prefix text;
  v_code text;
  v_attempt integer := 0;
BEGIN
  IF NEW.is_active IS DISTINCT FROM TRUE THEN
    RETURN NEW;
  END IF;

  v_prefix := private.referral_first_name_prefix(NEW.full_name);
  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'referral_first_name_required';
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_code := v_prefix || private.referral_code_digits(NEW.id, v_attempt);
    BEGIN
      INSERT INTO public.referral_member_codes(user_id, code)
      VALUES (NEW.id, v_code)
      ON CONFLICT (user_id) DO NOTHING;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 20 THEN
        RAISE EXCEPTION 'referral_member_code_generation_failed';
      END IF;
    END;
    IF v_attempt >= 20 THEN
      RAISE EXCEPTION 'referral_member_code_generation_failed';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.get_or_create_referral_code_impl()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_prefix text;
  v_code text;
  v_attempt integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_user_id AND p.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'active_profile_required';
  END IF;

  SELECT c.code INTO v_code
  FROM public.referral_member_codes c
  WHERE c.user_id = v_user_id
  FOR SHARE;
  IF v_code IS NOT NULL THEN
    RETURN v_code;
  END IF;

  SELECT private.referral_first_name_prefix(p.full_name) INTO v_prefix
  FROM public.profiles p
  WHERE p.id = v_user_id;
  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'referral_first_name_required';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('referral-code:' || v_user_id::text));
  LOOP
    v_attempt := v_attempt + 1;
    v_code := v_prefix || private.referral_code_digits(v_user_id, v_attempt);
    BEGIN
      INSERT INTO public.referral_member_codes(user_id, code)
      VALUES (v_user_id, v_code)
      ON CONFLICT (user_id) DO NOTHING;
      SELECT c.code INTO v_code FROM public.referral_member_codes c WHERE c.user_id = v_user_id;
      IF v_code IS NOT NULL THEN
        RETURN v_code;
      END IF;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 20 THEN
        RAISE EXCEPTION 'referral_code_generation_failed';
      END IF;
    END;
    IF v_attempt >= 20 THEN
      RAISE EXCEPTION 'referral_code_generation_failed';
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION private.update_referral_code_impl(p_digits text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing public.referral_member_codes%ROWTYPE;
  v_prefix text;
  v_code text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;
  IF trim(coalesce(p_digits, '')) !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'referral_code_digits_must_be_exactly_four';
  END IF;

  SELECT c.* INTO v_existing
  FROM public.referral_member_codes c
  WHERE c.user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM private.get_or_create_referral_code_impl();
    SELECT c.* INTO v_existing
    FROM public.referral_member_codes c
    WHERE c.user_id = v_user_id
    FOR UPDATE;
  END IF;

  v_prefix := regexp_replace(v_existing.code, '[0-9]+$', '');
  IF v_prefix IS NULL OR v_prefix = '' THEN
    RAISE EXCEPTION 'referral_code_prefix_unavailable';
  END IF;
  v_code := v_prefix || trim(p_digits);

  UPDATE public.referral_member_codes
  SET code = v_code
  WHERE user_id = v_user_id;
  RETURN v_code;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'referral_code_already_taken';
END;
$$;

CREATE OR REPLACE FUNCTION public.update_referral_code(p_digits text)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.update_referral_code_impl(p_digits);
$$;

REVOKE ALL ON FUNCTION public.update_referral_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_referral_code(text) TO authenticated;

-- Migration contrôlée des codes existants. Les relations utilisent l'identifiant
-- du code source et restent inchangées ; seule la valeur partageable est formatée.
DO $$
DECLARE
  v_member record;
  v_prefix text;
  v_code text;
  v_attempt integer;
BEGIN
  FOR v_member IN
    SELECT c.id, c.user_id, p.full_name
    FROM public.referral_member_codes c
    JOIN public.profiles p ON p.id = c.user_id
    ORDER BY c.id
    FOR UPDATE OF c
  LOOP
    v_prefix := private.referral_first_name_prefix(v_member.full_name);
    IF v_prefix IS NULL THEN
      RAISE EXCEPTION 'referral_first_name_required_for_existing_code:%', v_member.user_id;
    END IF;

    v_attempt := 0;
    LOOP
      v_attempt := v_attempt + 1;
      v_code := v_prefix || private.referral_code_digits(v_member.user_id, v_attempt);
      BEGIN
        UPDATE public.referral_member_codes
        SET code = v_code
        WHERE id = v_member.id;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF v_attempt >= 20 THEN
          RAISE EXCEPTION 'referral_existing_code_migration_conflict:%', v_member.user_id;
        END IF;
      END;
    END LOOP;
  END LOOP;
END;
$$;

ALTER TABLE public.referral_member_codes
  ADD CONSTRAINT referral_member_codes_code_format_check
  CHECK (code ~ '^[[:alpha:]]+[0-9]{4}$');

COMMIT;
