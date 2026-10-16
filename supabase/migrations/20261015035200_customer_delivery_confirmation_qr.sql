-- Sécurité livraison : seule l'identité cliente peut confirmer la réception.
-- Le coursier ne peut plus passer une livraison à delivered.
BEGIN;

CREATE TABLE IF NOT EXISTS public.delivery_confirmation_tokens (
  delivery_id uuid PRIMARY KEY REFERENCES public.deliveries(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);

ALTER TABLE public.delivery_confirmation_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.delivery_confirmation_tokens FROM anon, authenticated;

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS confirmed_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmation_method text,
  ADD COLUMN IF NOT EXISTS confirmation_token_issued_at timestamptz;

CREATE INDEX IF NOT EXISTS deliveries_confirmed_by_idx ON public.deliveries(confirmed_by);

CREATE OR REPLACE FUNCTION public.courier_get_delivery_confirmation_qr(p_delivery_id uuid)
RETURNS TABLE(delivery_id uuid, order_id uuid, token text, status public.delivery_status)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_token text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.deliveries d
    WHERE d.id = p_delivery_id
      AND d.courier_id = auth.uid()
      AND d.status::text IN ('accepted', 'picked_up', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'delivery_not_accessible';
  END IF;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.delivery_confirmation_tokens (delivery_id, token_hash, token_value)
  VALUES (p_delivery_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_token)
  ON CONFLICT (delivery_id) DO NOTHING;

  UPDATE public.deliveries
  SET confirmation_token_issued_at = COALESCE(confirmation_token_issued_at, now()), updated_at = now()
  WHERE id = p_delivery_id;

  RETURN QUERY
  SELECT d.id, d.order_id, t.token_value, d.status
  FROM public.deliveries d
  JOIN public.delivery_confirmation_tokens t ON t.delivery_id = d.id
  WHERE d.id = p_delivery_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.customer_confirm_delivery(
  p_delivery_id uuid,
  p_token text DEFAULT NULL,
  p_method text DEFAULT 'manual'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_order_id uuid;
  v_status public.delivery_status;
  v_token_hash text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_method NOT IN ('qr', 'manual') THEN RAISE EXCEPTION 'invalid_confirmation_method'; END IF;

  SELECT d.order_id, d.status
    INTO v_order_id, v_status
  FROM public.deliveries d
  JOIN public.orders o ON o.id = d.order_id AND o.customer_id = auth.uid()
  WHERE d.id = p_delivery_id
  FOR UPDATE;

  IF v_order_id IS NULL THEN RAISE EXCEPTION 'delivery_not_accessible'; END IF;
  IF v_status = 'delivered'::public.delivery_status THEN RETURN true; END IF;
  IF v_status NOT IN ('accepted'::public.delivery_status, 'picked_up'::public.delivery_status, 'in_progress'::public.delivery_status) THEN
    RAISE EXCEPTION 'delivery_not_confirmable';
  END IF;

  IF p_method = 'qr' THEN
    IF p_token IS NULL OR length(p_token) < 32 THEN RAISE EXCEPTION 'confirmation_token_required'; END IF;
    v_token_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
    IF NOT EXISTS (
      SELECT 1 FROM public.delivery_confirmation_tokens t
      WHERE t.delivery_id = p_delivery_id AND t.token_hash = v_token_hash AND t.used_at IS NULL
    ) THEN
      RAISE EXCEPTION 'invalid_confirmation_token';
    END IF;
  END IF;

  UPDATE public.deliveries
  SET status = 'delivered'::public.delivery_status,
      delivered_at = now(),
      confirmed_by = auth.uid(),
      confirmed_at = now(),
      confirmation_method = p_method,
      updated_at = now()
  WHERE id = p_delivery_id;

  UPDATE public.delivery_confirmation_tokens
  SET used_at = now()
  WHERE delivery_id = p_delivery_id AND used_at IS NULL;

  UPDATE public.orders
  SET status = 'delivered'::public.order_status, updated_at = now()
  WHERE id = v_order_id;

  RETURN true;
END;
$$;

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
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_status = 'delivered'::public.delivery_status THEN
    RAISE EXCEPTION 'customer_confirmation_required';
  END IF;

  SELECT status INTO current_status
  FROM public.deliveries
  WHERE id = p_delivery_id AND courier_id = auth.uid()
  FOR UPDATE;
  IF current_status IS NULL THEN RAISE EXCEPTION 'delivery_not_accessible'; END IF;

  IF NOT (
    (current_status = 'assigned' AND p_status = 'accepted') OR
    (current_status = 'accepted' AND p_status = 'picked_up') OR
    (current_status = 'picked_up' AND p_status = 'in_progress') OR
    (current_status = 'in_progress' AND p_status = 'failed')
  ) THEN
    RAISE EXCEPTION 'delivery_transition_not_allowed';
  END IF;

  UPDATE public.deliveries
  SET status = p_status,
      picked_up_at = CASE WHEN p_status = 'picked_up' THEN now() ELSE picked_up_at END,
      updated_at = now()
  WHERE id = p_delivery_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.courier_get_delivery_confirmation_qr(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.customer_confirm_delivery(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.courier_update_delivery_status(uuid, public.delivery_status) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.courier_get_delivery_confirmation_qr(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_confirm_delivery(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.courier_update_delivery_status(uuid, public.delivery_status) TO authenticated;

COMMIT;
