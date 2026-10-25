-- Alliance Colis — Correctif P0 de transition coursier.
-- Le schéma réel de deliveries ne possède pas picked_up_at.
-- Le statut serveur reste l'autorité de la progression de mission.

CREATE OR REPLACE FUNCTION public.courier_update_delivery_status(
  p_delivery_id uuid,
  p_status public.delivery_status
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_status public.delivery_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  IF p_status = 'delivered'::public.delivery_status THEN
    RAISE EXCEPTION 'customer_confirmation_required';
  END IF;

  SELECT status
    INTO current_status
  FROM public.deliveries
  WHERE id = p_delivery_id
    AND courier_id = auth.uid()
  FOR UPDATE;

  IF current_status IS NULL THEN
    RAISE EXCEPTION 'delivery_not_accessible';
  END IF;

  IF NOT (
    (current_status = 'assigned'::public.delivery_status AND p_status = 'accepted'::public.delivery_status)
    OR (current_status = 'accepted'::public.delivery_status AND p_status = 'picked_up'::public.delivery_status)
    OR (current_status = 'picked_up'::public.delivery_status AND p_status = 'in_progress'::public.delivery_status)
    OR (current_status = 'in_progress'::public.delivery_status AND p_status = 'failed'::public.delivery_status)
  ) THEN
    RAISE EXCEPTION 'delivery_transition_not_allowed';
  END IF;

  UPDATE public.deliveries
  SET status = p_status,
      updated_at = pg_catalog.now()
  WHERE id = p_delivery_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.courier_update_delivery_status(uuid, public.delivery_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_update_delivery_status(uuid, public.delivery_status) TO authenticated;
