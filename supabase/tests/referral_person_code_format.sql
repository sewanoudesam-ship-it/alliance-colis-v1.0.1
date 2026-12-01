-- Tests de non-régression — code permanent de parrainage
-- À exécuter sur une base de test avec un contexte authentifié adapté.

DO $$
DECLARE
  v_bad_format integer;
  v_total integer;
  v_distinct integer;
BEGIN
  SELECT count(*) INTO v_bad_format
  FROM public.referral_member_codes
  WHERE code !~ '^[[:alpha:]]+[0-9]{4}$';

  IF v_bad_format <> 0 THEN
    RAISE EXCEPTION 'Codes hors format prénom + quatre chiffres: %', v_bad_format;
  END IF;

  SELECT count(*), count(DISTINCT code)
  INTO v_total, v_distinct
  FROM public.referral_member_codes;

  IF v_total <> v_distinct THEN
    RAISE EXCEPTION 'Codes permanents non uniques';
  END IF;

  IF to_regprocedure('public.update_referral_code(text)') IS NULL THEN
    RAISE EXCEPTION 'RPC update_referral_code absente';
  END IF;

  IF to_regprocedure('private.referral_first_name_prefix(text)') IS NULL THEN
    RAISE EXCEPTION 'Normalisation du prénom absente';
  END IF;
END;
$$;
