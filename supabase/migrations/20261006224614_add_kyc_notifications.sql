-- Alliance Colis V1
-- Notifications métier KYC : soumission, approbation et refus.

CREATE OR REPLACE FUNCTION public.notify_kyc_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.create_notification(
      NEW.user_id,
      'Demande KYC soumise',
      'Votre demande KYC a été soumise avec succès et sera examinée par notre équipe.',
      'kyc'::public.notification_type,
      'kyc',
      NEW.id
    );
  ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'approved' THEN
      PERFORM public.create_notification(
        NEW.user_id,
        'KYC validé',
        'Votre dossier KYC a été validé. Votre compte peut maintenant accéder au parcours approuvé.',
        'kyc'::public.notification_type,
        'kyc',
        NEW.id
      );
    ELSIF NEW.status = 'rejected' THEN
      PERFORM public.create_notification(
        NEW.user_id,
        'KYC non validé',
        COALESCE(NULLIF(NEW.rejection_reason, ''), 'Votre dossier KYC n’a pas été validé. Consultez les remarques de l’administration.'),
        'kyc'::public.notification_type,
        'kyc',
        NEW.id
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS kyc_notification_trigger ON public.kyc_documents;
CREATE TRIGGER kyc_notification_trigger
AFTER INSERT OR UPDATE OF status ON public.kyc_documents
FOR EACH ROW
EXECUTE FUNCTION public.notify_kyc_status_change();
