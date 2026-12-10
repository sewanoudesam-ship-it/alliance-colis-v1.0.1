BEGIN;

-- Le remplacement doit accepter explicitement la course avant toute remise ou
-- réaffectation. Les écritures historiques restent inchangées.
ALTER TABLE public.delivery_transfer_requests
  DROP CONSTRAINT IF EXISTS delivery_transfer_requests_status_check;
ALTER TABLE public.delivery_transfer_requests
  ADD COLUMN IF NOT EXISTS acceptance_expires_at timestamptz NULL;
ALTER TABLE public.delivery_transfer_requests
  ADD CONSTRAINT delivery_transfer_requests_status_check CHECK (status IN (
    'pending_review','refused','approved_searching','awaiting_acceptance',
    'designated_waiting_handoff','confirmed','cancelled','expired','completed'
  ));

-- Lecture contrôlée : aucune lecture directe de la table n’est nécessaire côté
-- client. Les coordonnées et contacts sont limités à la course concernée.
CREATE OR REPLACE FUNCTION public.courier_list_delivery_transfers()
RETURNS TABLE(
  id uuid, delivery_id uuid, status text, reason_code text, description text,
  package_picked_up boolean, requested_by uuid, current_courier_id uuid,
  replacement_courier_id uuid, created_at timestamptz, decided_at timestamptz,
  confirmed_at timestamptz, completed_at timestamptz, acceptance_expires_at timestamptz,
  current_courier_name text, current_courier_phone text,
  delivery_mode text, delivery_status text, pickup_address text,
  delivery_address text, pickup_latitude double precision,
  pickup_longitude double precision, delivery_latitude double precision,
  delivery_longitude double precision, route_distance_km numeric,
  route_duration_seconds integer, delivery_fee numeric, courier_amount numeric,
  pickup_contact_phone text, recipient_phone text, instructions text,
  requested_latitude double precision, requested_longitude double precision,
  handoff_location text, distance_to_outgoing_km numeric,
  distance_to_client_km numeric
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$
  SELECT r.id, r.delivery_id, r.status, r.reason_code, r.description,
         r.package_picked_up, r.requested_by, r.current_courier_id,
         r.replacement_courier_id, r.created_at, r.decided_at,
         r.confirmed_at, r.completed_at, r.acceptance_expires_at, cp.full_name, cp.phone,
         COALESCE(d.delivery_mode, dr.delivery_mode), d.status::text,
         COALESCE(d.pickup_address, dr.pickup_address),
         COALESCE(d.delivery_address, dr.delivery_address),
         COALESCE(d.pickup_latitude, dr.pickup_latitude),
         COALESCE(d.pickup_longitude, dr.pickup_longitude),
         COALESCE(d.delivery_latitude, dr.delivery_latitude),
         COALESCE(d.delivery_longitude, dr.delivery_longitude),
         COALESCE(d.route_distance_km, dr.route_distance_km),
         COALESCE(d.route_duration_seconds, dr.route_duration_seconds),
         COALESCE(d.delivery_fee, dr.delivery_fee), d.courier_amount,
         dr.pickup_contact_phone, dr.recipient_phone, dr.instructions,
         r.requested_latitude, r.requested_longitude,
         CASE WHEN r.requested_latitude IS NOT NULL AND r.requested_longitude IS NOT NULL
              THEN pg_catalog.concat(r.requested_latitude, ', ', r.requested_longitude)
              ELSE NULL END,
         (SELECT (e.details ->> 'distance_to_outgoing_km')::numeric FROM public.delivery_transfer_events e WHERE e.transfer_id = r.id AND e.event_type = 'replacement_offered' ORDER BY e.created_at DESC LIMIT 1),
         (SELECT (e.details ->> 'distance_to_client_km')::numeric FROM public.delivery_transfer_events e WHERE e.transfer_id = r.id AND e.event_type = 'replacement_offered' ORDER BY e.created_at DESC LIMIT 1)
  FROM public.delivery_transfer_requests r
  JOIN public.deliveries d ON d.id = r.delivery_id
  LEFT JOIN public.delivery_requests dr ON dr.id = d.delivery_request_id
  JOIN public.profiles cp ON cp.id = r.current_courier_id
  WHERE (r.current_courier_id = auth.uid() OR r.replacement_courier_id = auth.uid())
  ORDER BY r.created_at DESC
  LIMIT 100;
$function$;

-- Désignation administrative : l’entrant doit accepter avant la suite.
CREATE OR REPLACE FUNCTION public.admin_designate_delivery_transfer(p_transfer_id uuid, p_replacement_courier_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v public.delivery_transfer_requests%rowtype;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.status <> 'approved_searching' THEN RAISE EXCEPTION 'transfer_not_selectable'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_replacement_courier_id AND p.is_active AND 'courier'::public.user_role = ANY(p.roles)) THEN
    RAISE EXCEPTION 'replacement_courier_not_approved';
  END IF;
  IF EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = p_replacement_courier_id AND d.status::text IN ('assigned','accepted','picked_up','in_progress')) THEN
    RAISE EXCEPTION 'replacement_courier_busy';
  END IF;
  UPDATE public.delivery_transfer_requests
     SET replacement_courier_id = p_replacement_courier_id,
         status = 'awaiting_acceptance', admin_decided_by = auth.uid(),
         decided_at = COALESCE(decided_at, now()),
         acceptance_expires_at = now() + make_interval(secs => public.current_dispatch_offer_seconds())
   WHERE id = p_transfer_id AND status = 'approved_searching';
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'replacement_designated_awaiting_acceptance', auth.uid(), 'admin', jsonb_build_object('replacement_courier_id', p_replacement_courier_id));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  VALUES (p_replacement_courier_id, 'Nouvelle course à accepter', 'Consultez les détails de la course, puis acceptez ou refusez la désignation.', 'system'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional');
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_accept_delivery_transfer(
  p_transfer_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v public.delivery_transfer_requests%rowtype; t text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.replacement_courier_id <> auth.uid() OR v.status <> 'awaiting_acceptance' THEN RAISE EXCEPTION 'transfer_acceptance_not_allowed'; END IF;
  IF v.acceptance_expires_at IS NOT NULL AND v.acceptance_expires_at <= clock_timestamp() THEN
    UPDATE public.delivery_transfer_requests SET replacement_courier_id = NULL, status = 'approved_searching', acceptance_expires_at = NULL WHERE id = p_transfer_id;
    PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'replacement_acceptance_expired', NULL, 'system', jsonb_build_object('reason', 'same_timeout_as_normal_dispatch'));
    PERFORM public.dispatch_next_delivery_transfer_courier(p_transfer_id);
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.deliveries d WHERE d.courier_id = auth.uid() AND d.status::text IN ('assigned','accepted','picked_up','in_progress')) THEN RAISE EXCEPTION 'replacement_courier_busy'; END IF;
  IF v.package_picked_up THEN
    UPDATE public.delivery_transfer_requests SET status = 'designated_waiting_handoff', acceptance_expires_at = NULL WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
    IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
    t := encode(extensions.gen_random_bytes(32), 'hex');
    INSERT INTO public.delivery_transfer_handoffs(transfer_id, token_hash, token_value)
    VALUES (p_transfer_id, encode(extensions.digest(t, 'sha256'), 'hex'), t)
    ON CONFLICT (transfer_id) DO NOTHING;
  ELSE
    UPDATE public.deliveries SET courier_id = auth.uid(), updated_at = now()
     WHERE id = v.delivery_id AND courier_id = v.current_courier_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'delivery_assignment_conflict'; END IF;
    UPDATE public.delivery_transfer_requests SET status = 'confirmed', confirmed_at = now(), acceptance_expires_at = NULL
     WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
    IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'replacement_accepted', auth.uid(), 'courier', '{}'::jsonb);
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  VALUES (v.current_courier_id, 'Transfert accepté', 'Le coursier entrant a accepté la course. Les revenus seront crédités à son compte.', 'system'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional');
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_decline_delivery_transfer(
  p_transfer_id uuid, p_reason text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.delivery_transfer_requests%rowtype; v_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'decline_reason_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.replacement_courier_id <> auth.uid() OR v.status <> 'awaiting_acceptance' THEN RAISE EXCEPTION 'transfer_decline_not_allowed'; END IF;
  UPDATE public.delivery_transfer_requests SET replacement_courier_id = NULL, status = 'approved_searching' WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'replacement_declined', auth.uid(), 'courier', jsonb_build_object('reason', v_reason));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  SELECT p.id, 'Désignation refusée', 'Le coursier entrant a refusé la course : ' || v_reason, 'system'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional'
  FROM public.profiles p WHERE public.is_admin_user() AND 'admin'::public.user_role = ANY(p.roles) AND p.is_active;
  RETURN true;
END;
$$;

-- Le règlement transféré est entièrement attribué au coursier entrant. Le
-- transfert est recherché par livraison et le bénéficiaire est verrouillé par
-- l’affectation confirmée. credit_wallet/scheduled_wallet_payouts restent
-- idempotents grâce à la référence delivery_id.
CREATE OR REPLACE FUNCTION public.distribute_delivery_income()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_system_wallet uuid; v_total numeric; v_alliance numeric; v_is_transfer boolean;
BEGIN
  IF NEW.status = 'delivered'::public.delivery_status AND OLD.status IS DISTINCT FROM 'delivered'::public.delivery_status THEN
    v_total := pg_catalog.round(COALESCE(NEW.delivery_fee, 0), 2);
    SELECT EXISTS (
      SELECT 1 FROM public.delivery_transfer_requests r
      WHERE r.delivery_id = NEW.id AND r.replacement_courier_id = NEW.courier_id
        AND r.status IN ('confirmed','completed')
    ) INTO v_is_transfer;
    IF v_is_transfer THEN v_alliance := 0; ELSE v_alliance := v_total - pg_catalog.round(v_total * 0.81, 2); END IF;
    NEW.courier_amount := CASE WHEN v_is_transfer THEN v_total ELSE pg_catalog.round(v_total * 0.81, 2) END;
    NEW.alliance_amount := v_alliance;
    SELECT w.id INTO v_system_wallet FROM public.wallets w WHERE w.wallet_type = 'system' ORDER BY w.id LIMIT 1;
    IF v_system_wallet IS NOT NULL AND v_alliance > 0 THEN
      PERFORM public.credit_wallet(v_system_wallet, v_alliance, 'Commission livraison Alliance Colis', NEW.id);
    END IF;
    NEW.completed := TRUE;
    NEW.delivered_at := COALESCE(NEW.delivered_at, pg_catalog.now());
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.schedule_deferred_delivery_payouts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_courier_wallet uuid; v_shop record; v_seller_wallet uuid; v_rate numeric; v_seller_amount numeric; v_sales_count integer; v_courier_amount numeric; v_transfer boolean;
BEGIN
  IF NEW.status <> 'delivered'::public.delivery_status OR NEW.completed IS NOT TRUE OR NEW.confirmed_at IS NULL THEN RETURN NEW; END IF;
  SELECT EXISTS (SELECT 1 FROM public.delivery_transfer_requests r WHERE r.delivery_id = NEW.id AND r.replacement_courier_id = NEW.courier_id AND r.status IN ('confirmed','completed')) INTO v_transfer;
  IF NEW.courier_id IS NOT NULL THEN
    SELECT w.id INTO v_courier_wallet FROM public.wallets w WHERE w.user_id = NEW.courier_id AND w.wallet_type = 'courier' FOR UPDATE;
    IF v_courier_wallet IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.wallet_transactions wt WHERE wt.wallet_id = v_courier_wallet AND wt.reference_id = NEW.id AND wt.type = 'credit') THEN
      v_courier_amount := CASE WHEN v_transfer THEN pg_catalog.round(NEW.delivery_fee, 2) ELSE COALESCE(NEW.courier_amount, pg_catalog.round(NEW.delivery_fee * 0.81, 2)) END;
      INSERT INTO public.scheduled_wallet_payouts(wallet_id, payout_type, amount, available_at, reference_type, reference_id, description)
      VALUES (v_courier_wallet, 'courier', v_courier_amount, NEW.confirmed_at + interval '10 minutes', 'delivery', NEW.id, CASE WHEN v_transfer THEN 'Rémunération transfert - 100% coursier entrant' ELSE 'Rémunération coursier' END)
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  -- Le calcul vendeur reste inchangé et n’est exécuté que pour les commandes.
  IF NEW.order_id IS NULL THEN RETURN NEW; END IF;
  FOR v_shop IN SELECT oi.shop_id, COALESCE(SUM(oi.subtotal), 0)::numeric gross_amount, s.owner_id FROM public.order_items oi JOIN public.shops s ON s.id = oi.shop_id WHERE oi.order_id = NEW.order_id GROUP BY oi.shop_id, s.owner_id ORDER BY oi.shop_id LOOP
    SELECT count(DISTINCT d.order_id)::integer INTO v_sales_count FROM public.deliveries d JOIN public.order_items x ON x.order_id = d.order_id WHERE x.shop_id = v_shop.shop_id AND d.status = 'delivered'::public.delivery_status AND d.completed IS TRUE AND d.confirmed_at IS NOT NULL;
    v_rate := public.get_seller_commission_rate(v_sales_count); v_seller_amount := pg_catalog.round(v_shop.gross_amount * (1 - v_rate / 100), 2);
    SELECT w.id INTO v_seller_wallet FROM public.wallets w WHERE w.user_id = v_shop.owner_id AND w.wallet_type = 'seller' FOR UPDATE;
    IF v_seller_wallet IS NOT NULL AND v_seller_amount > 0 THEN
      INSERT INTO public.scheduled_wallet_payouts(wallet_id, payout_type, amount, available_at, reference_type, reference_id, description) VALUES (v_seller_wallet, 'seller', v_seller_amount, NEW.confirmed_at + interval '24 hours', 'delivery', NEW.id, pg_catalog.format('Règlement vendeur - montant net après commission de %s%%', v_rate)) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.courier_list_delivery_transfers(), public.courier_accept_delivery_transfer(uuid), public.courier_decline_delivery_transfer(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_list_delivery_transfers(), public.courier_accept_delivery_transfer(uuid), public.courier_decline_delivery_transfer(uuid,text) TO authenticated;

-- Dispatch automatique du transfert. Le candidat est le coursier actif et
-- disponible le plus proche du coursier sortant. La fraîcheur GPS départage
-- deux distances équivalentes. Les coordonnées vers le client sont exposées
-- dans l’événement et dans la RPC de lecture pour l’entrant.
CREATE OR REPLACE FUNCTION public.dispatch_next_delivery_transfer_courier(p_transfer_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v public.delivery_transfer_requests%rowtype; d public.deliveries%rowtype; source_lat double precision; source_lng double precision; candidate uuid; candidate_distance numeric; client_distance numeric;
BEGIN
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.status NOT IN ('approved_searching','pending_review') THEN RETURN false; END IF;
  SELECT * INTO d FROM public.deliveries WHERE id = v.delivery_id;
  SELECT cp.latitude, cp.longitude INTO source_lat, source_lng FROM public.courier_presence cp WHERE cp.courier_id = v.current_courier_id;
  source_lat := COALESCE(source_lat, v.requested_latitude); source_lng := COALESCE(source_lng, v.requested_longitude);
  IF source_lat IS NULL OR source_lng IS NULL THEN RAISE EXCEPTION 'transfer_source_location_unavailable'; END IF;
  SELECT cp.courier_id,
         round((6371 * acos(least(1, greatest(-1, cos(radians(source_lat)) * cos(radians(cp.latitude)) * cos(radians(cp.longitude) - radians(source_lng)) + sin(radians(source_lat)) * sin(radians(cp.latitude))))))::numeric, 3),
         round((6371 * acos(least(1, greatest(-1, cos(radians(cp.latitude)) * cos(radians(d.delivery_latitude)) * cos(radians(d.delivery_longitude) - radians(cp.longitude)) + sin(radians(cp.latitude)) * sin(radians(d.delivery_latitude))))))::numeric, 3)
    INTO candidate, candidate_distance, client_distance
    FROM public.courier_presence cp
    JOIN public.profiles p ON p.id = cp.courier_id
   WHERE cp.courier_id <> v.current_courier_id AND p.is_active AND 'courier'::public.user_role = ANY(p.roles)
     AND cp.is_online IS TRUE AND cp.is_available IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.deliveries busy WHERE busy.courier_id = cp.courier_id AND busy.status::text IN ('assigned','accepted','picked_up','in_progress'))
     AND NOT EXISTS (SELECT 1 FROM public.delivery_transfer_events e WHERE e.transfer_id = v.id AND e.event_type = 'replacement_declined' AND e.actor_id = cp.courier_id)
   ORDER BY 2 ASC, cp.last_seen_at DESC LIMIT 1;
  IF candidate IS NULL THEN RETURN false; END IF;
  UPDATE public.delivery_transfer_requests SET replacement_courier_id = candidate, status = 'awaiting_acceptance', decided_at = COALESCE(decided_at, now()), acceptance_expires_at = now() + make_interval(secs => public.current_dispatch_offer_seconds()) WHERE id = p_transfer_id AND status IN ('approved_searching','pending_review');
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'replacement_offered', NULL, 'system', jsonb_build_object('candidate_id', candidate, 'distance_to_outgoing_km', candidate_distance, 'distance_to_client_km', client_distance));
  INSERT INTO public.notifications(user_id, title, message, type, reference_type, reference_id, target_surface)
  VALUES (candidate, 'Transfert de course disponible', pg_catalog.format('Vous êtes le coursier entrant le plus proche. %s km pour rejoindre le coursier sortant, puis %s km jusqu’au client. Consultez les détails et acceptez ou refusez.', candidate_distance, client_distance), 'system'::public.notification_type, 'delivery_transfer', p_transfer_id, 'professional');
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_request_delivery_transfer(
  p_delivery_id uuid, p_reason_code text, p_description text DEFAULT NULL,
  p_latitude double precision DEFAULT NULL, p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v public.deliveries%rowtype; v_id uuid; v_picked boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v FROM public.deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v.courier_id <> auth.uid() THEN RAISE EXCEPTION 'delivery_not_accessible'; END IF;
  IF v.status::text NOT IN ('assigned','accepted','picked_up','in_progress') THEN RAISE EXCEPTION 'delivery_not_transferable'; END IF;
  IF p_reason_code IS NULL OR p_reason_code NOT IN ('motorcycle_breakdown','car_breakdown','accident','health_issue','flat_tire','mechanical_issue','dead_battery','out_of_fuel','urgent_unavailability','major_delay','courier_unreachable','inaccessible_area','security_issue','unsuitable_vehicle','administrative_intervention','other') THEN RAISE EXCEPTION 'invalid_transfer_reason'; END IF;
  IF p_reason_code = 'other' AND NULLIF(btrim(p_description), '') IS NULL THEN RAISE EXCEPTION 'transfer_description_required'; END IF;
  IF EXISTS (SELECT 1 FROM public.delivery_transfer_requests r WHERE r.delivery_id = p_delivery_id AND r.status IN ('pending_review','approved_searching','awaiting_acceptance','designated_waiting_handoff')) THEN RAISE EXCEPTION 'transfer_already_open'; END IF;
  v_picked := v.status::text IN ('picked_up','in_progress') OR v.picked_up_at IS NOT NULL;
  INSERT INTO public.delivery_transfer_requests(delivery_id, requested_by, current_courier_id, reason_code, description, package_picked_up, status, requested_latitude, requested_longitude, requested_accuracy_m)
  VALUES (p_delivery_id, auth.uid(), auth.uid(), p_reason_code, NULLIF(btrim(p_description), ''), v_picked, 'approved_searching', p_latitude, p_longitude, p_accuracy_m) RETURNING id INTO v_id;
  PERFORM public.delivery_transfer_event_append(v_id, p_delivery_id, 'request_created', auth.uid(), 'courier', jsonb_build_object('reason_code', p_reason_code, 'package_picked_up', v_picked), p_latitude, p_longitude, p_accuracy_m);
  PERFORM public.dispatch_next_delivery_transfer_courier(v_id);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_decline_delivery_transfer(p_transfer_id uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.delivery_transfer_requests%rowtype; v_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'decline_reason_required'; END IF;
  SELECT * INTO v FROM public.delivery_transfer_requests WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND OR v.replacement_courier_id <> auth.uid() OR v.status <> 'awaiting_acceptance' THEN RAISE EXCEPTION 'transfer_decline_not_allowed'; END IF;
  UPDATE public.delivery_transfer_requests SET replacement_courier_id = NULL, status = 'approved_searching', acceptance_expires_at = NULL WHERE id = p_transfer_id AND status = 'awaiting_acceptance';
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_concurrency_conflict'; END IF;
  PERFORM public.delivery_transfer_event_append(p_transfer_id, v.delivery_id, 'replacement_declined', auth.uid(), 'courier', jsonb_build_object('reason', v_reason));
  PERFORM public.dispatch_next_delivery_transfer_courier(p_transfer_id);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_next_delivery_transfer_courier(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_next_delivery_transfer_courier(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.process_due_delivery_transfer_acceptances()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v record; n integer := 0;
BEGIN
  FOR v IN SELECT id, delivery_id FROM public.delivery_transfer_requests WHERE status = 'awaiting_acceptance' AND acceptance_expires_at IS NOT NULL AND acceptance_expires_at <= clock_timestamp() FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.delivery_transfer_requests SET replacement_courier_id = NULL, status = 'approved_searching', acceptance_expires_at = NULL WHERE id = v.id AND status = 'awaiting_acceptance';
    IF FOUND THEN
      PERFORM public.delivery_transfer_event_append(v.id, v.delivery_id, 'replacement_acceptance_expired', NULL, 'system', jsonb_build_object('reason', 'same_timeout_as_normal_dispatch'));
      PERFORM public.dispatch_next_delivery_transfer_courier(v.id);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.process_due_delivery_transfer_acceptances() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_due_delivery_transfer_acceptances() TO service_role;
DO $$
BEGIN
  PERFORM cron.unschedule('delivery_transfer_acceptance_rotation');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule('delivery_transfer_acceptance_rotation', '* * * * *', 'SELECT public.process_due_delivery_transfer_acceptances();');

COMMIT;
