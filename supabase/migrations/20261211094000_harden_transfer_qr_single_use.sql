-- QR de remise de transfert : jeton aléatoire, hashé en base, authentifié
-- par transfert et consommé atomiquement au premier scan du remplaçant.
CREATE OR REPLACE FUNCTION public.courier_confirm_transfer_handover(
  p_transfer_id uuid,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v public.delivery_transfer_requests%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.current_courier_id <> auth.uid() OR v.status <> 'designated_waiting_handoff' THEN
    RAISE EXCEPTION 'transfer_handover_not_allowed';
  END IF;
  UPDATE public.delivery_transfer_handoffs
  SET outgoing_confirmed_by = auth.uid(), outgoing_confirmed_at = clock_timestamp(),
      outgoing_latitude = p_latitude, outgoing_longitude = p_longitude, outgoing_accuracy_m = p_accuracy_m
  WHERE transfer_id = p_transfer_id AND used_at IS NULL AND outgoing_confirmed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_qr_not_available'; END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id,
    'outgoing_handover_confirmed', auth.uid(), 'courier', '{}'::jsonb,
    p_latitude, p_longitude, p_accuracy_m);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_get_transfer_qr(p_transfer_id uuid)
RETURNS TABLE(transfer_id uuid, delivery_id uuid, token text, replacement_courier_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN QUERY
  SELECT r.id, r.delivery_id, h.token_value, r.replacement_courier_id
  FROM public.delivery_transfer_requests r
  JOIN public.delivery_transfer_handoffs h ON h.transfer_id = r.id
  WHERE r.id = p_transfer_id
    AND r.current_courier_id = auth.uid()
    AND r.status = 'designated_waiting_handoff'
    AND h.outgoing_confirmed_by = auth.uid()
    AND h.outgoing_confirmed_at IS NOT NULL
    AND h.used_at IS NULL
    AND length(h.token_value) = 64;
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_qr_not_available'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_confirm_transfer_receipt(
  p_transfer_id uuid,
  p_token text,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions AS $$
DECLARE
  v public.delivery_transfer_requests%rowtype;
  h public.delivery_transfer_handoffs%rowtype;
  v_token text := NULLIF(btrim(regexp_replace(coalesce(p_token, ''), '^Bearer[[:space:]]+', '', 'i')), '');
  v_hash text;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF v_token IS NULL OR length(v_token) <> 64 OR v_token !~ '^[0-9a-fA-F]+$' THEN
    RAISE EXCEPTION 'invalid_transfer_qr';
  END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.replacement_courier_id IS DISTINCT FROM auth.uid() OR v.status <> 'designated_waiting_handoff' THEN
    RAISE EXCEPTION 'transfer_receipt_not_allowed';
  END IF;
  SELECT * INTO h FROM public.delivery_transfer_handoffs WHERE transfer_id = p_transfer_id FOR UPDATE;
  v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
  IF NOT FOUND OR h.used_at IS NOT NULL OR h.outgoing_confirmed_at IS NULL OR h.token_hash IS DISTINCT FROM v_hash THEN
    RAISE EXCEPTION 'invalid_transfer_qr';
  END IF;

  -- La ligne est verrouillée et used_at est posé avant toute mutation métier:
  -- un second scan, même simultané, est rejeté.
  UPDATE public.delivery_transfer_handoffs
  SET incoming_confirmed_by = auth.uid(), incoming_confirmed_at = v_now,
      incoming_latitude = p_latitude, incoming_longitude = p_longitude,
      incoming_accuracy_m = p_accuracy_m, used_at = v_now
  WHERE transfer_id = p_transfer_id AND used_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_transfer_qr'; END IF;

  UPDATE public.deliveries SET courier_id = v.replacement_courier_id, updated_at = v_now
  WHERE id = v.delivery_id AND courier_id = v.current_courier_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_assignment_conflict'; END IF;
  UPDATE public.delivery_transfer_requests SET status = 'confirmed', confirmed_at = v_now
  WHERE id = p_transfer_id AND status = 'designated_waiting_handoff';
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id,
    'incoming_receipt_confirmed_by_qr', auth.uid(), 'courier',
    jsonb_build_object('previous_courier_id', v.current_courier_id),
    p_latitude, p_longitude, p_accuracy_m);
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  VALUES (v.current_courier_id, 'Remise de colis confirmée',
    'Le coursier remplaçant a confirmé la réception du colis par QR.',
    'system'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional');
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.courier_confirm_transfer_handover(uuid,double precision,double precision,double precision), public.courier_get_transfer_qr(uuid), public.courier_confirm_transfer_receipt(uuid,text,double precision,double precision,double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_confirm_transfer_handover(uuid,double precision,double precision,double precision), public.courier_get_transfer_qr(uuid), public.courier_confirm_transfer_receipt(uuid,text,double precision,double precision,double precision) TO authenticated;
