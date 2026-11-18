BEGIN;

-- Rattrapage idempotent : le téléphone utilisé à l'inscription reste visible
-- dans le dossier KYC même si profiles.phone/auth.users.phone sont NULL.
UPDATE public.kyc_cases AS c
SET signup_phone = COALESCE(
  NULLIF(btrim(c.signup_phone), ''),
  NULLIF(btrim(p.phone), ''),
  NULLIF(btrim(u.phone), ''),
  NULLIF(btrim(u.raw_user_meta_data->>'phone'), '')
)
FROM auth.users AS u
LEFT JOIN public.profiles AS p ON p.id = u.id
WHERE c.user_id = u.id
  AND NULLIF(btrim(c.signup_phone), '') IS NULL;

-- Toute soumission de coursier doit rester réexaminable avec un statut explicite.
UPDATE public.kyc_cases
SET emergency_contact_review_status = COALESCE(NULLIF(btrim(emergency_contact_review_status), ''), 'pending')
WHERE requested_role = 'courier'
  AND (emergency_contact_review_status IS NULL OR btrim(emergency_contact_review_status) = '');

COMMIT;
