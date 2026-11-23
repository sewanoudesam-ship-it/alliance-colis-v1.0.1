-- Alliance Colis: isolate customer and professional notification surfaces.
-- Legacy rows remain NULL and are intentionally hidden until explicitly classified.
BEGIN;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS target_surface text
  CHECK (target_surface IN ('customer', 'professional'));

ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS target_surface text
  CHECK (target_surface IN ('customer', 'professional'));

CREATE INDEX IF NOT EXISTS notifications_user_surface_created_idx
  ON public.notifications (user_id, target_surface, created_at DESC);

CREATE OR REPLACE FUNCTION public.classify_notification_surface()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_roles public.user_role[];
BEGIN
  IF NEW.target_surface IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT roles INTO v_roles FROM public.profiles WHERE id = NEW.user_id;

  IF NEW.reference_type = 'delivery'
     AND v_roles IS NOT NULL
     AND 'courier'::public.user_role = ANY(v_roles) THEN
    NEW.target_surface := 'professional';
  ELSIF NEW.reference_type = 'referral_campaign'
     AND v_roles IS NOT NULL
     AND ('seller'::public.user_role = ANY(v_roles) OR 'courier'::public.user_role = ANY(v_roles)) THEN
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

DROP TRIGGER IF EXISTS notifications_surface_classification ON public.notifications;
CREATE TRIGGER notifications_surface_classification
BEFORE INSERT ON public.notifications
FOR EACH ROW
EXECUTE FUNCTION public.classify_notification_surface();

-- Existing rows are deliberately not guessed: they remain NULL and are excluded
-- from both surfaces until a future, explicit backfill can prove their audience.
REVOKE ALL ON FUNCTION public.classify_notification_surface() FROM PUBLIC, anon, authenticated;

COMMIT;
