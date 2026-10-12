-- Alliance Colis — correction de l'ambiguïté notification_id dans la file email KYC.
-- La variable PL/pgSQL est renommée afin de ne pas entrer en collision
-- avec la colonne notification_logs.notification_id.

BEGIN;

CREATE OR REPLACE FUNCTION public.enqueue_kyc_case_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  event_status text;
  event_title text;
  event_message text;
  notification_row_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    event_status := NEW.status;
  ELSE
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
    event_status := NEW.status;
  END IF;

  IF event_status = 'draft' THEN RETURN NEW; END IF;

  IF event_status IN ('submitted', 'under_review') THEN
    event_title := 'Dossier KYC reçu';
    event_message := 'Votre dossier KYC a été reçu et est en attente de vérification par notre équipe.';
  ELSIF event_status = 'needs_correction' THEN
    event_title := 'Correction KYC demandée';
    event_message := COALESCE(NULLIF(NEW.decision_reason, ''), 'Une correction est nécessaire sur votre dossier KYC. Connectez-vous à Alliance Colis pour le corriger et le resoumettre.');
  ELSIF event_status = 'approved' THEN
    event_title := 'Dossier KYC approuvé';
    event_message := 'Votre dossier KYC a été approuvé par l’administration Alliance Colis.';
  ELSIF event_status = 'rejected' THEN
    event_title := 'Dossier KYC refusé';
    event_message := COALESCE(NULLIF(NEW.decision_reason, ''), 'Votre dossier KYC a été refusé. Connectez-vous à Alliance Colis pour consulter les remarques de l’administration.');
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id)
  VALUES (NEW.user_id, event_title, event_message, 'kyc'::public.notification_type, 'kyc_case', NEW.id)
  RETURNING id INTO notification_row_id;

  INSERT INTO public.notification_logs(user_id, notification_id, channel, status, next_attempt_at)
  VALUES (NEW.user_id, notification_row_id, 'email', 'pending', now())
  ON CONFLICT (notification_id, channel) WHERE notification_id IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_kyc_case_email() FROM PUBLIC, anon, authenticated;

COMMIT;
