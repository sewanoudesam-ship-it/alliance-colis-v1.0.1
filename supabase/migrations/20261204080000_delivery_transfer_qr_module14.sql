-- Alliance Colis — Module 14
-- Transferts de courses et remise physique par QR à usage unique.
-- Aucun OTP. Aucune nouvelle commande. Le numéro de suivi et la livraison restent les mêmes.
BEGIN;

CREATE TABLE IF NOT EXISTS public.delivery_transfer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  current_courier_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  replacement_courier_id uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reason_code text NOT NULL CHECK (reason_code IN (
    'motorcycle_breakdown','car_breakdown','accident','health_issue','flat_tire',
    'mechanical_issue','dead_battery','out_of_fuel','urgent_unavailability',
    'major_delay','courier_unreachable','inaccessible_area','security_issue',
    'unsuitable_vehicle','administrative_intervention','other'
  )),
  description text NULL,
  package_picked_up boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending_review' CHECK (status IN (
    'pending_review','refused','approved_searching','awaiting_acceptance',
    'designated_waiting_handoff','confirmed','cancelled','completed'
  )),
  requested_latitude double precision NULL,
  requested_longitude double precision NULL,
  requested_accuracy_m double precision NULL,
  admin_decided_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  admin_decision_note text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz NULL,
  confirmed_at timestamptz NULL,
  completed_at timestamptz NULL,
  CONSTRAINT delivery_transfer_other_description_required CHECK (
    reason_code <> 'other' OR NULLIF(btrim(description), '') IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS delivery_transfer_one_open_per_delivery_uidx
  ON public.delivery_transfer_requests(delivery_id)
  WHERE status IN ('pending_review','approved_searching','awaiting_acceptance','designated_waiting_handoff');
CREATE INDEX IF NOT EXISTS delivery_transfer_delivery_created_idx
  ON public.delivery_transfer_requests(delivery_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.delivery_transfer_handoffs (
  transfer_id uuid PRIMARY KEY REFERENCES public.delivery_transfer_requests(id) ON DELETE RESTRICT,
  token_hash text NOT NULL UNIQUE,
  token_value text NOT NULL,
  outgoing_confirmed_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  outgoing_confirmed_at timestamptz NULL,
  outgoing_latitude double precision NULL,
  outgoing_longitude double precision NULL,
  outgoing_accuracy_m double precision NULL,
  incoming_confirmed_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  incoming_confirmed_at timestamptz NULL,
  incoming_latitude double precision NULL,
  incoming_longitude double precision NULL,
  incoming_accuracy_m double precision NULL,
  used_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT handoff_outgoing_before_incoming CHECK (incoming_confirmed_at IS NULL OR outgoing_confirmed_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.delivery_transfer_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.delivery_transfer_requests(id) ON DELETE RESTRICT,
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE RESTRICT,
  event_type text NOT NULL,
  actor_id uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  actor_role text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  latitude double precision NULL,
  longitude double precision NULL,
  accuracy_m double precision NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_transfer_events_transfer_created_idx
  ON public.delivery_transfer_events(transfer_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.delivery_transfer_compensation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code text NOT NULL UNIQUE,
  initial_courier_share numeric(5,2) NOT NULL CHECK (initial_courier_share >= 0 AND initial_courier_share <= 100),
  replacement_courier_share numeric(5,2) NOT NULL CHECK (replacement_courier_share >= 0 AND replacement_courier_share <= 100),
  is_active boolean NOT NULL DEFAULT false,
  changed_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (initial_courier_share + replacement_courier_share = 100)
);
INSERT INTO public.delivery_transfer_compensation_rules(rule_code, initial_courier_share, replacement_courier_share, is_active)
VALUES ('equal_split_until_finance_policy', 50.00, 50.00, true)
ON CONFLICT (rule_code) DO NOTHING;

ALTER TABLE public.delivery_transfer_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_transfer_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_transfer_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_transfer_compensation_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_transfer_requests, public.delivery_transfer_handoffs, public.delivery_transfer_events, public.delivery_transfer_compensation_rules FROM anon, authenticated;

DROP POLICY IF EXISTS delivery_transfer_requests_read ON public.delivery_transfer_requests;
CREATE POLICY delivery_transfer_requests_read ON public.delivery_transfer_requests FOR SELECT TO authenticated
USING (public.is_admin_user() OR requested_by = auth.uid() OR current_courier_id = auth.uid() OR replacement_courier_id = auth.uid());
DROP POLICY IF EXISTS delivery_transfer_events_read ON public.delivery_transfer_events;
CREATE POLICY delivery_transfer_events_read ON public.delivery_transfer_events FOR SELECT TO authenticated
USING (public.is_admin_user() OR EXISTS (SELECT 1 FROM public.delivery_transfer_requests r WHERE r.id = transfer_id AND (r.requested_by = auth.uid() OR r.current_courier_id = auth.uid() OR r.replacement_courier_id = auth.uid())));

CREATE OR REPLACE FUNCTION public.delivery_transfer_event_append(
  p_transfer_id uuid, p_delivery_id uuid, p_event_type text, p_actor_id uuid, p_actor_role text,
  p_details jsonb DEFAULT '{}'::jsonb, p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL, p_accuracy_m double precision DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.delivery_transfer_events(transfer_id, delivery_id, event_type, actor_id, actor_role, details, latitude, longitude, accuracy_m)
  VALUES (p_transfer_id, p_delivery_id, p_event_type, p_actor_id, p_actor_role, COALESCE(p_details, '{}'::jsonb), p_latitude, p_longitude, p_accuracy_m);
END;
$$;
REVOKE ALL ON FUNCTION public.delivery_transfer_event_append(uuid,uuid,text,uuid,text,jsonb,double precision,double precision,double precision) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_delivery_transfer_history_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'delivery_transfer_history_immutable';
END;
$$;
DROP TRIGGER IF EXISTS delivery_transfer_events_immutable ON public.delivery_transfer_events;
CREATE TRIGGER delivery_transfer_events_immutable BEFORE UPDATE OR DELETE ON public.delivery_transfer_events
FOR EACH ROW EXECUTE FUNCTION public.prevent_delivery_transfer_history_mutation();

CREATE OR REPLACE FUNCTION public.courier_request_delivery_transfer(
  p_delivery_id uuid, p_reason_code text, p_description text DEFAULT NULL,
  p_latitude double precision DEFAULT NULL, p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v_delivery public.deliveries%rowtype; v_id uuid; v_picked boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v_delivery FROM public.deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v_delivery.courier_id <> auth.uid() THEN RAISE EXCEPTION 'delivery_not_accessible'; END IF;
  IF v_delivery.status::text NOT IN ('assigned','accepted','picked_up','in_progress') THEN RAISE EXCEPTION 'delivery_not_transferable'; END IF;
  IF p_reason_code IS NULL OR p_reason_code NOT IN ('motorcycle_breakdown','car_breakdown','accident','health_issue','flat_tire','mechanical_issue','dead_battery','out_of_fuel','urgent_unavailability','major_delay','courier_unreachable','inaccessible_area','security_issue','unsuitable_vehicle','administrative_intervention','other') THEN RAISE EXCEPTION 'invalid_transfer_reason'; END IF;
  IF p_reason_code = 'other' AND NULLIF(btrim(p_description), '') IS NULL THEN RAISE EXCEPTION 'transfer_description_required'; END IF;
  IF EXISTS (SELECT 1 FROM public.delivery_transfer_requests r WHERE r.delivery_id = p_delivery_id AND r.status IN ('pending_review','approved_searching','awaiting_acceptance','designated_waiting_handoff')) THEN RAISE EXCEPTION 'transfer_already_open'; END IF;
  v_picked := v_delivery.status::text IN ('picked_up','in_progress') OR v_delivery.picked_up_at IS NOT NULL;
  INSERT INTO public.delivery_transfer_requests(delivery_id, requested_by, current_courier_id, reason_code, description, package_picked_up, requested_latitude, requested_longitude, requested_accuracy_m)
  VALUES (p_delivery_id, auth.uid(), auth.uid(), p_reason_code, NULLIF(btrim(p_description), ''), v_picked, p_latitude, p_longitude, p_accuracy_m) RETURNING id INTO v_id;
  PERFORM public.delivery_transfer_event_append(v_id, p_delivery_id, 'request_created', auth.uid(), 'courier', jsonb_build_object('reason_code', p_reason_code, 'package_picked_up', v_picked), p_latitude, p_longitude, p_accuracy_m);
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id)
  SELECT p.id, 'Demande de transfert de course', 'Une demande de transfert attend une décision administrative.', 'system'::public.notification_type, 'delivery_transfer', v_id
  FROM public.profiles p WHERE 'admin'::public.user_role = ANY(p.roles) AND p.is_active;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_create_delivery_transfer(
  p_delivery_id uuid, p_replacement_courier_id uuid, p_reason_code text, p_description text,
  p_package_picked_up boolean, p_latitude double precision DEFAULT NULL, p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v_delivery public.deliveries%rowtype; v_transfer uuid; v_token text; v_picked boolean; v_status text;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v_delivery FROM public.deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v_delivery.courier_id IS NULL THEN RAISE EXCEPTION 'delivery_not_transferable'; END IF;
  IF v_delivery.status::text NOT IN ('assigned','accepted','picked_up','in_progress') THEN RAISE EXCEPTION 'delivery_not_transferable'; END IF;
  IF p_replacement_courier_id IS NULL OR p_replacement_courier_id = v_delivery.courier_id THEN RAISE EXCEPTION 'invalid_replacement_courier'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_replacement_courier_id AND p.is_active AND 'courier'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'replacement_courier_not_approved'; END IF;
  IF EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p_replacement_courier_id AND d.status::text IN ('assigned','accepted','picked_up','in_progress')) THEN RAISE EXCEPTION 'replacement_courier_busy'; END IF;
  IF EXISTS (SELECT 1 FROM public.delivery_transfer_requests r WHERE r.delivery_id = p_delivery_id AND r.status IN ('pending_review','approved_searching','awaiting_acceptance','designated_waiting_handoff')) THEN RAISE EXCEPTION 'transfer_already_open'; END IF;
  v_picked := p_package_picked_up OR v_delivery.status::text IN ('picked_up','in_progress') OR v_delivery.picked_up_at IS NOT NULL;
  v_status := CASE WHEN v_picked THEN 'designated_waiting_handoff' ELSE 'confirmed' END;
  INSERT INTO public.delivery_transfer_requests(delivery_id, requested_by, current_courier_id, replacement_courier_id, reason_code, description, package_picked_up, status, admin_decided_by, admin_decision_note, decided_at, confirmed_at)
  VALUES (p_delivery_id, auth.uid(), v_delivery.courier_id, p_replacement_courier_id, p_reason_code, NULLIF(btrim(p_description), ''), v_picked, v_status, auth.uid(), NULLIF(btrim(p_description), ''), now(), CASE WHEN v_picked THEN NULL ELSE now() END) RETURNING id INTO v_transfer;
  IF v_picked THEN
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    INSERT INTO public.delivery_transfer_handoffs(transfer_id, token_hash, token_value) VALUES (v_transfer, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_token);
  ELSE
    UPDATE public.deliveries SET courier_id = p_replacement_courier_id, updated_at = now() WHERE id = p_delivery_id;
  END IF;
  PERFORM public.delivery_transfer_event_append(v_transfer, p_delivery_id, CASE WHEN v_picked THEN 'admin_designated_waiting_handoff' ELSE 'admin_reassigned_before_pickup' END, auth.uid(), 'admin', jsonb_build_object('replacement_courier_id', p_replacement_courier_id, 'package_picked_up', v_picked), p_latitude, p_longitude, p_accuracy_m);
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id)
  VALUES (p_replacement_courier_id, 'Nouvelle réaffectation de course', CASE WHEN v_picked THEN 'Vous devez confirmer la remise physique par QR avant de poursuivre.' ELSE 'Une course vous a été réaffectée par l’administration.' END, 'system'::public.notification_type, 'delivery_transfer', v_transfer);
  RETURN v_transfer;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_decide_delivery_transfer(p_transfer_id uuid, p_approved boolean, p_note text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.delivery_transfer_requests%rowtype;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.status <> 'pending_review' THEN RAISE EXCEPTION 'transfer_not_pending'; END IF;
  IF NOT p_approved AND NULLIF(btrim(p_note), '') IS NULL THEN RAISE EXCEPTION 'decision_note_required'; END IF;
  UPDATE public.delivery_transfer_requests SET status = CASE WHEN p_approved THEN 'approved_searching' ELSE 'refused' END, admin_decided_by = auth.uid(), admin_decision_note = NULLIF(btrim(p_note), ''), decided_at = now() WHERE id = p_transfer_id;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, CASE WHEN p_approved THEN 'admin_approved' ELSE 'admin_refused' END, auth.uid(), 'admin', jsonb_build_object('note', p_note));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id) VALUES (v.current_courier_id, CASE WHEN p_approved THEN 'Transfert approuvé' ELSE 'Transfert refusé' END, COALESCE(NULLIF(btrim(p_note), ''), 'La décision administrative est disponible dans Partners.'), 'system'::public.notification_type, 'delivery_transfer', p_transfer_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_designate_delivery_transfer(p_transfer_id uuid, p_replacement_courier_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v public.delivery_transfer_requests%rowtype; t text;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.status NOT IN ('approved_searching','awaiting_acceptance') THEN RAISE EXCEPTION 'transfer_not_selectable'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_replacement_courier_id AND p.is_active AND 'courier'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'replacement_courier_not_approved'; END IF;
  IF EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p_replacement_courier_id AND d.status::text IN ('assigned','accepted','picked_up','in_progress')) THEN RAISE EXCEPTION 'replacement_courier_busy'; END IF;
  UPDATE public.delivery_transfer_requests SET replacement_courier_id = p_replacement_courier_id, status = CASE WHEN package_picked_up THEN 'designated_waiting_handoff' ELSE 'confirmed' END, admin_decided_by = auth.uid(), decided_at = COALESCE(decided_at, now()), confirmed_at = CASE WHEN package_picked_up THEN NULL ELSE now() END WHERE id = p_transfer_id;
  IF v.package_picked_up THEN
    t := encode(extensions.gen_random_bytes(32), 'hex');
    INSERT INTO public.delivery_transfer_handoffs(transfer_id, token_hash, token_value) VALUES (p_transfer_id, encode(extensions.digest(t, 'sha256'), 'hex'), t) ON CONFLICT (transfer_id) DO NOTHING;
  ELSE
    UPDATE public.deliveries SET courier_id = p_replacement_courier_id, updated_at = now() WHERE id = v.delivery_id AND courier_id = v.current_courier_id;
  END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, CASE WHEN v.package_picked_up THEN 'replacement_designated_waiting_handoff' ELSE 'replacement_designated_before_pickup' END, auth.uid(), 'admin', jsonb_build_object('replacement_courier_id', p_replacement_courier_id));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id) VALUES (p_replacement_courier_id, 'Vous êtes le remplaçant désigné', CASE WHEN v.package_picked_up THEN 'Demandez la remise physique et scannez le QR du coursier sortant.' ELSE 'La course vous a été réaffectée avant récupération du colis.' END, 'system'::public.notification_type, 'delivery_transfer', p_transfer_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_confirm_transfer_handover(p_transfer_id uuid, p_latitude double precision DEFAULT NULL, p_longitude double precision DEFAULT NULL, p_accuracy_m double precision DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.delivery_transfer_requests%rowtype;
BEGIN
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.current_courier_id <> auth.uid() OR v.status <> 'designated_waiting_handoff' THEN RAISE EXCEPTION 'transfer_handover_not_allowed'; END IF;
  UPDATE public.delivery_transfer_handoffs SET outgoing_confirmed_by = auth.uid(), outgoing_confirmed_at = now(), outgoing_latitude = p_latitude, outgoing_longitude = p_longitude, outgoing_accuracy_m = p_accuracy_m WHERE transfer_id = p_transfer_id AND outgoing_confirmed_at IS NULL;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'outgoing_handover_confirmed', auth.uid(), 'courier', '{}'::jsonb, p_latitude, p_longitude, p_accuracy_m);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_get_transfer_qr(p_transfer_id uuid)
RETURNS TABLE(transfer_id uuid, delivery_id uuid, token text, replacement_courier_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN QUERY SELECT r.id, r.delivery_id, h.token_value, r.replacement_courier_id
  FROM public.delivery_transfer_requests r JOIN public.delivery_transfer_handoffs h ON h.transfer_id = r.id
  WHERE r.id = p_transfer_id AND r.current_courier_id = auth.uid() AND r.status = 'designated_waiting_handoff' AND h.outgoing_confirmed_at IS NOT NULL AND h.used_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_qr_not_available'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_confirm_transfer_receipt(p_transfer_id uuid, p_token text, p_latitude double precision DEFAULT NULL, p_longitude double precision DEFAULT NULL, p_accuracy_m double precision DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v public.delivery_transfer_requests%rowtype; h public.delivery_transfer_handoffs%rowtype; v_hash text;
BEGIN
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.replacement_courier_id <> auth.uid() OR v.status <> 'designated_waiting_handoff' THEN RAISE EXCEPTION 'transfer_receipt_not_allowed'; END IF;
  v_hash := encode(extensions.digest(NULLIF(btrim(regexp_replace(COALESCE(p_token, ''), '^Bearer[[:space:]]+', '', 'i')), ''), 'sha256'), 'hex');
  SELECT * INTO h FROM public.delivery_transfer_handoffs WHERE transfer_id = p_transfer_id FOR UPDATE;
  IF h.used_at IS NOT NULL OR h.outgoing_confirmed_at IS NULL OR h.token_hash <> v_hash THEN RAISE EXCEPTION 'invalid_transfer_qr'; END IF;
  UPDATE public.delivery_transfer_handoffs SET incoming_confirmed_by = auth.uid(), incoming_confirmed_at = now(), incoming_latitude = p_latitude, incoming_longitude = p_longitude, incoming_accuracy_m = p_accuracy_m, used_at = now() WHERE transfer_id = p_transfer_id;
  UPDATE public.deliveries SET courier_id = v.replacement_courier_id, updated_at = now() WHERE id = v.delivery_id AND courier_id = v.current_courier_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'delivery_assignment_conflict'; END IF;
  UPDATE public.delivery_transfer_requests SET status = 'confirmed', confirmed_at = now() WHERE id = p_transfer_id;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'incoming_receipt_confirmed_by_qr', auth.uid(), 'courier', jsonb_build_object('previous_courier_id', v.current_courier_id), p_latitude, p_longitude, p_accuracy_m);
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id) VALUES (v.current_courier_id, 'Remise de colis confirmée', 'Le coursier remplaçant a confirmé la réception du colis par QR.', 'system'::public.notification_type, 'delivery_transfer', p_transfer_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_delivery_transfers()
RETURNS TABLE(id uuid, delivery_id uuid, status text, reason_code text, description text, package_picked_up boolean, requested_by uuid, current_courier_id uuid, replacement_courier_id uuid, created_at timestamptz, decided_at timestamptz, confirmed_at timestamptz, current_courier_name text, replacement_courier_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.id, r.delivery_id, r.status, r.reason_code, r.description, r.package_picked_up, r.requested_by, r.current_courier_id, r.replacement_courier_id, r.created_at, r.decided_at, r.confirmed_at, cp.full_name, rp.full_name
  FROM public.delivery_transfer_requests r
  LEFT JOIN public.profiles cp ON cp.id = r.current_courier_id
  LEFT JOIN public.profiles rp ON rp.id = r.replacement_courier_id
  WHERE public.is_admin_user()
  ORDER BY r.created_at DESC LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.courier_request_delivery_transfer(uuid,text,text,double precision,double precision,double precision), public.admin_create_delivery_transfer(uuid,uuid,text,text,boolean,double precision,double precision,double precision), public.admin_decide_delivery_transfer(uuid,boolean,text), public.admin_designate_delivery_transfer(uuid,uuid), public.courier_confirm_transfer_handover(uuid,double precision,double precision,double precision), public.courier_get_transfer_qr(uuid), public.courier_confirm_transfer_receipt(uuid,text,double precision,double precision,double precision), public.admin_list_delivery_transfers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_request_delivery_transfer(uuid,text,text,double precision,double precision,double precision), public.courier_confirm_transfer_handover(uuid,double precision,double precision,double precision), public.courier_get_transfer_qr(uuid), public.courier_confirm_transfer_receipt(uuid,text,double precision,double precision,double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_delivery_transfer(uuid,uuid,text,text,boolean,double precision,double precision,double precision), public.admin_decide_delivery_transfer(uuid,boolean,text), public.admin_designate_delivery_transfer(uuid,uuid), public.admin_list_delivery_transfers() TO authenticated;

COMMIT;
