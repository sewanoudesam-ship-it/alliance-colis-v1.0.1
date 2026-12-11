-- Nettoyage après alignement sur le workflow automatique officiel des transferts.
-- Le contrat canonique est dispatch_next_delivery_transfer_courier(), déjà utilisé
-- par courier_request_delivery_transfer et process_due_delivery_transfer_acceptances.

DO $$
DECLARE v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'alliance-auto-dispatch-delivery-transfers'
  LIMIT 1;
  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_decide_delivery_transfer(
  p_transfer_id uuid,
  p_approved boolean,
  p_note text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v public.delivery_transfer_requests%rowtype;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v
  FROM public.delivery_transfer_requests
  WHERE id = p_transfer_id
  FOR UPDATE;
  IF NOT FOUND OR v.status <> 'pending_review' THEN RAISE EXCEPTION 'transfer_not_pending'; END IF;
  IF NOT p_approved AND NULLIF(btrim(p_note), '') IS NULL THEN RAISE EXCEPTION 'decision_note_required'; END IF;

  UPDATE public.delivery_transfer_requests
  SET status = CASE WHEN p_approved THEN 'approved_searching' ELSE 'refused' END,
      admin_decided_by = auth.uid(),
      admin_decision_note = NULLIF(btrim(p_note), ''),
      decided_at = now()
  WHERE id = p_transfer_id;

  PERFORM public.delivery_transfer_event_append(
    p_transfer_id,
    v.delivery_id,
    CASE WHEN p_approved THEN 'admin_approved' ELSE 'admin_refused' END,
    auth.uid(),
    'admin',
    jsonb_build_object('note', p_note)
  );
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id)
  VALUES (
    v.current_courier_id,
    CASE WHEN p_approved THEN 'Transfert approuvé' ELSE 'Transfert refusé' END,
    COALESCE(NULLIF(btrim(p_note), ''), 'La décision administrative est disponible dans Partners.'),
    'system'::public.notification_type,
    'delivery_transfer',
    p_transfer_id
  );
  IF p_approved THEN
    PERFORM public.dispatch_next_delivery_transfer_courier(p_transfer_id);
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_designate_delivery_transfer(
  p_transfer_id uuid,
  p_replacement_courier_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v public.delivery_transfer_requests%rowtype;
  v_token text;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.status NOT IN ('approved_searching', 'awaiting_acceptance') THEN RAISE EXCEPTION 'transfer_not_selectable'; END IF;
  IF p_replacement_courier_id = v.current_courier_id THEN RAISE EXCEPTION 'replacement_courier_must_differ'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_replacement_courier_id AND p.is_active IS TRUE AND 'courier'::public.user_role = ANY(p.roles)) THEN RAISE EXCEPTION 'replacement_courier_not_approved'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.courier_presence cp WHERE cp.courier_id = p_replacement_courier_id AND cp.is_online IS TRUE AND cp.is_available IS TRUE AND cp.latitude IS NOT NULL AND cp.longitude IS NOT NULL AND cp.last_seen_at >= v_now - interval '2 minutes') THEN RAISE EXCEPTION 'replacement_courier_not_available'; END IF;
  IF EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p_replacement_courier_id AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')) THEN RAISE EXCEPTION 'replacement_courier_busy'; END IF;
  IF EXISTS (SELECT 1 FROM public.delivery_dispatch_offers o WHERE o.courier_id = p_replacement_courier_id AND o.status = 'pending' AND o.expires_at > v_now) THEN RAISE EXCEPTION 'replacement_courier_has_pending_offer'; END IF;
  IF EXISTS (SELECT 1 FROM public.delivery_transfer_requests r WHERE r.id <> p_transfer_id AND r.replacement_courier_id = p_replacement_courier_id AND (r.status = 'designated_waiting_handoff' OR (r.status = 'awaiting_acceptance' AND r.acceptance_expires_at > v_now))) THEN RAISE EXCEPTION 'replacement_courier_has_pending_transfer'; END IF;

  UPDATE public.delivery_transfer_requests
  SET replacement_courier_id = p_replacement_courier_id,
      status = CASE WHEN package_picked_up THEN 'designated_waiting_handoff' ELSE 'confirmed' END,
      admin_decided_by = auth.uid(), decided_at = coalesce(decided_at, v_now),
      acceptance_expires_at = NULL,
      confirmed_at = CASE WHEN package_picked_up THEN NULL ELSE v_now END
  WHERE id = p_transfer_id;
  IF v.package_picked_up THEN
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    INSERT INTO public.delivery_transfer_handoffs(transfer_id, token_hash, token_value)
    VALUES (p_transfer_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_token)
    ON CONFLICT (transfer_id) DO NOTHING;
  ELSE
    UPDATE public.deliveries SET courier_id = p_replacement_courier_id, updated_at = v_now
    WHERE id = v.delivery_id AND courier_id = v.current_courier_id;
  END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id,
    CASE WHEN v.package_picked_up THEN 'replacement_designated_waiting_handoff' ELSE 'replacement_designated_before_pickup' END,
    auth.uid(), 'admin', jsonb_build_object('replacement_courier_id', p_replacement_courier_id, 'manual', true));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  VALUES (p_replacement_courier_id, 'Nouvelle mission à accepter',
    CASE WHEN v.package_picked_up THEN 'Demandez la remise physique et scannez le QR du coursier sortant.' ELSE 'La course vous a été réaffectée par l’administration.' END,
    'delivery'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional');
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_decide_delivery_transfer(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_decide_delivery_transfer(uuid, boolean, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_designate_delivery_transfer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_designate_delivery_transfer(uuid, uuid) TO authenticated;
