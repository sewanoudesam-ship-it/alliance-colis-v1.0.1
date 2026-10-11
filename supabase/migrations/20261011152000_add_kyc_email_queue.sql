-- Alliance Colis — file email KYC idempotente.
-- Réutilise notification_logs et ne modifie pas l'ancien flux kyc_documents.

BEGIN;

ALTER TABLE public.notification_logs
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS notification_logs_notification_channel_uidx
  ON public.notification_logs(notification_id, channel)
  WHERE notification_id IS NOT NULL;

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
  notification_id uuid;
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
  RETURNING id INTO notification_id;

  INSERT INTO public.notification_logs(user_id, notification_id, channel, status, next_attempt_at)
  VALUES (NEW.user_id, notification_id, 'email', 'pending', now())
  ON CONFLICT (notification_id, channel) WHERE notification_id IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS kyc_case_email_queue_trigger ON public.kyc_cases;
CREATE TRIGGER kyc_case_email_queue_trigger
AFTER INSERT OR UPDATE OF status ON public.kyc_cases
FOR EACH ROW EXECUTE FUNCTION public.enqueue_kyc_case_email();

REVOKE ALL ON FUNCTION public.enqueue_kyc_case_email() FROM PUBLIC, anon, authenticated;

COMMIT;
