-- Correctif : courier_presence ne possède pas current_delivery_id en production.
-- L’ancienne RPC échouait après la mise à jour de deliveries, puis toute la transaction était annulée.
BEGIN;

CREATE OR REPLACE FUNCTION public.courier_accept_assigned_delivery(p_delivery_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  UPDATE public.deliveries
  SET status = 'accepted'::public.delivery_status,
      updated_at = now()
  WHERE id = p_delivery_id
    AND courier_id = auth.uid()
    AND status = 'assigned'::public.delivery_status;

  IF NOT FOUND THEN
    IF EXISTS (
      SELECT 1 FROM public.deliveries
      WHERE id = p_delivery_id AND courier_id = auth.uid() AND status = 'accepted'::public.delivery_status
    ) THEN
      RETURN true;
    END IF;
    IF EXISTS (SELECT 1 FROM public.deliveries WHERE id = p_delivery_id AND courier_id = auth.uid()) THEN
      RAISE EXCEPTION 'delivery_transition_not_allowed';
    END IF;
    RAISE EXCEPTION 'delivery_not_accessible';
  END IF;

  -- La présence GPS reste pilotée par courier_update_presence.
  -- Aucun current_delivery_id n’est écrit : cette colonne n’existe pas dans le schéma production.
  UPDATE public.courier_presence
  SET is_available = false,
      updated_at = now()
  WHERE courier_id = auth.uid();

  RETURN true;
END;
$$;

COMMIT;
