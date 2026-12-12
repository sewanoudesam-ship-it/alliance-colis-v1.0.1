BEGIN;

-- Un partage peut cibler une commande L1 ou une course L2/L3, jamais les deux.
ALTER TABLE public.order_share_links
  ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE public.order_share_links
  ADD COLUMN IF NOT EXISTS delivery_request_id uuid REFERENCES public.delivery_requests(id) ON DELETE CASCADE;
ALTER TABLE public.order_share_links
  DROP CONSTRAINT IF EXISTS order_share_subject_check;
ALTER TABLE public.order_share_links
  ADD CONSTRAINT order_share_subject_check CHECK ((order_id IS NOT NULL) <> (delivery_request_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS order_share_links_request_owner_idx
  ON public.order_share_links (delivery_request_id, owner_id, created_at DESC);

ALTER TABLE public.order_share_tracking
  ADD COLUMN IF NOT EXISTS delivery_mode text;

-- Projection commune pour les courses L2/L3. Les données sensibles restent exclues.
CREATE OR REPLACE FUNCTION public.refresh_delivery_request_share_tracking(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  v_request record;
  v_delivery record;
  v_payment_status text;
  v_share record;
BEGIN
  SELECT r.id, r.delivery_mode, r.status::text AS request_status, r.created_at,
         r.pickup_address, r.delivery_address
    INTO v_request
    FROM public.delivery_requests r WHERE r.id = p_request_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT p.status::text INTO v_payment_status
    FROM public.payments p
   WHERE p.delivery_request_id = p_request_id
   ORDER BY p.updated_at DESC, p.created_at DESC, p.id DESC LIMIT 1;

  SELECT d.status::text AS delivery_status, d.delivery_address, d.route_distance_km,
         d.remaining_route_distance_m, d.remaining_route_duration_seconds,
         d.route_geometry, d.remaining_route_geometry, d.courier_id,
         pr.full_name AS courier_name, pr.phone AS courier_phone, pr.avatar_url AS courier_avatar_url,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.latitude END AS courier_lat,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.longitude END AS courier_lng,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.accuracy_m END AS courier_accuracy_m,
         CASE WHEN d.status::text IN ('assigned','accepted','picked_up','in_progress')
                    AND cp.is_online IS TRUE AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.last_seen_at END AS courier_last_seen_at
    INTO v_delivery
    FROM public.deliveries d
    LEFT JOIN public.profiles pr ON pr.id = d.courier_id
    LEFT JOIN public.courier_presence cp ON cp.courier_id = d.courier_id
   WHERE d.delivery_request_id = p_request_id
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1;

  FOR v_share IN SELECT s.id FROM public.order_share_links s
   WHERE s.delivery_request_id = p_request_id AND s.revoked_at IS NULL AND s.expires_at > now()
  LOOP
    INSERT INTO public.order_share_tracking (
      share_link_id, order_reference, order_status, payment_status, order_created_at, items,
      delivery_mode, delivery_status, delivery_address, courier_name, courier_phone, courier_avatar_url,
      route_distance_km, remaining_route_distance_m, remaining_route_duration_seconds,
      route_geometry, remaining_route_geometry, courier_lat, courier_lng, courier_accuracy_m,
      courier_last_seen_at, updated_at
    ) VALUES (
      v_share.id, 'Course ' || v_request.delivery_mode || ' #' || upper(left(v_request.id::text, 8)),
      v_request.request_status, v_payment_status, v_request.created_at, '[]'::jsonb,
      v_request.delivery_mode, v_delivery.delivery_status, COALESCE(v_delivery.delivery_address, v_request.delivery_address),
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_name END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_phone END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.courier_avatar_url END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.route_distance_km END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_distance_m END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_duration_seconds END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.route_geometry END,
      CASE WHEN v_delivery.delivery_status IN ('assigned','accepted','picked_up','in_progress') THEN v_delivery.remaining_route_geometry END,
      v_delivery.courier_lat, v_delivery.courier_lng, v_delivery.courier_accuracy_m,
      v_delivery.courier_last_seen_at, now()
    ) ON CONFLICT (share_link_id) DO UPDATE SET
      order_reference=EXCLUDED.order_reference, order_status=EXCLUDED.order_status,
      payment_status=EXCLUDED.payment_status, order_created_at=EXCLUDED.order_created_at,
      items=EXCLUDED.items, delivery_mode=EXCLUDED.delivery_mode, delivery_status=EXCLUDED.delivery_status,
      delivery_address=EXCLUDED.delivery_address, courier_name=EXCLUDED.courier_name,
      courier_phone=EXCLUDED.courier_phone, courier_avatar_url=EXCLUDED.courier_avatar_url,
      route_distance_km=EXCLUDED.route_distance_km, remaining_route_distance_m=EXCLUDED.remaining_route_distance_m,
      remaining_route_duration_seconds=EXCLUDED.remaining_route_duration_seconds,
      route_geometry=EXCLUDED.route_geometry, remaining_route_geometry=EXCLUDED.remaining_route_geometry,
      courier_lat=EXCLUDED.courier_lat, courier_lng=EXCLUDED.courier_lng,
      courier_accuracy_m=EXCLUDED.courier_accuracy_m, courier_last_seen_at=EXCLUDED.courier_last_seen_at,
      updated_at=now();
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_delivery_request_share_link(p_delivery_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog, public, extensions' AS $function$
DECLARE v_user_id uuid := auth.uid(); v_request record; v_token text; v_id uuid; v_exp timestamptz;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok',false,'code','authentication_required'); END IF;
  SELECT * INTO v_request FROM public.delivery_requests WHERE id=p_delivery_request_id AND customer_id=v_user_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','delivery_request_not_accessible'); END IF;
  IF v_request.status IN ('delivered','cancelled','failed') OR EXISTS (SELECT 1 FROM public.deliveries d WHERE d.delivery_request_id=p_delivery_request_id AND d.status='delivered') THEN
    RETURN jsonb_build_object('ok',false,'code','tracking_not_live');
  END IF;
  IF (SELECT count(*) FROM public.order_share_links l WHERE l.owner_id=v_user_id AND l.delivery_request_id=p_delivery_request_id AND l.created_at >= now()-interval '24 hours') >= 10 THEN
    RETURN jsonb_build_object('ok',false,'code','share_rate_limited');
  END IF;
  v_token := lower(encode(extensions.gen_random_bytes(6),'hex')); v_exp := now()+interval '7 days';
  INSERT INTO public.order_share_links(order_id,delivery_request_id,owner_id,recipient_email,token_hash,expires_at)
  VALUES(NULL,p_delivery_request_id,v_user_id,NULL,encode(extensions.digest(v_token,'sha256'),'hex'),v_exp) RETURNING id INTO v_id;
  INSERT INTO public.order_share_access_logs(share_link_id,attempted_user_id,event_type) VALUES(v_id,v_user_id,'created');
  PERFORM public.refresh_delivery_request_share_tracking(p_delivery_request_id);
  RETURN jsonb_build_object('ok',true,'share_link_id',v_id,'token',v_token,'expires_at',v_exp);
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_my_delivery_request_share_links(p_delivery_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $function$
DECLARE v_user_id uuid := auth.uid(); v_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok',false,'code','authentication_required'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delivery_requests r WHERE r.id=p_delivery_request_id AND r.customer_id=v_user_id) THEN
    RETURN jsonb_build_object('ok',false,'code','delivery_request_not_accessible');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'share_link_id',l.id,'order_id',NULL,'recipient_email',l.recipient_email,
    'recipient_user_id',l.recipient_user_id,'email_verified',l.recipient_email_confirmed_at IS NOT NULL,
    'created_at',l.created_at,'expires_at',l.expires_at,'revoked_at',l.revoked_at,
    'active',l.revoked_at IS NULL AND l.expires_at > now(),
    'access_attempts',(SELECT count(*) FROM public.order_share_access_logs a WHERE a.share_link_id=l.id),
    'last_access_at',(SELECT max(a.created_at) FROM public.order_share_access_logs a WHERE a.share_link_id=l.id AND a.event_type='tracking_read')
  ) ORDER BY l.created_at DESC),'[]'::jsonb) INTO v_result
  FROM public.order_share_links l WHERE l.delivery_request_id=p_delivery_request_id AND l.owner_id=v_user_id;
  RETURN jsonb_build_object('ok',true,'shares',v_result);
END;
$function$;

-- Toute lecture d’un lien revalide le caractère live du service.
CREATE OR REPLACE FUNCTION public.get_order_share_tracking(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog, public, extensions' AS $function$
DECLARE v_user_id uuid:=auth.uid(); v_hash text; v_share public.order_share_links%ROWTYPE; v_tracking jsonb; v_finished boolean;
BEGIN
  IF v_user_id IS NULL OR p_token IS NULL THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  -- Les nouvelles URL sont de la forme REFERENCE--CODE ; seul le code opaque est hashé.
  -- Les anciens tokens hexadécimaux de 64 caractères restent acceptés.
  IF p_token LIKE '%--%' THEN p_token := split_part(p_token, '--', 2); END IF;
  IF (length(p_token) <> 64 AND length(p_token) <> 12) OR p_token !~ '^[a-f0-9]+$' THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  v_hash:=encode(extensions.digest(p_token,'sha256'),'hex');
  SELECT * INTO v_share FROM public.order_share_links l WHERE l.token_hash=v_hash;
  IF NOT FOUND OR v_share.revoked_at IS NOT NULL OR v_share.expires_at<=now() THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  IF v_share.order_id IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.deliveries d WHERE d.order_id=v_share.order_id AND d.status='delivered') INTO v_finished;
  ELSE
    SELECT EXISTS (SELECT 1 FROM public.deliveries d WHERE d.delivery_request_id=v_share.delivery_request_id AND d.status='delivered') INTO v_finished;
  END IF;
  IF COALESCE(v_finished,false) THEN
    UPDATE public.order_share_links SET revoked_at=now(), revoke_reason='Révoqué automatiquement après livraison effective' WHERE id=v_share.id;
    DELETE FROM public.order_share_tracking WHERE share_link_id=v_share.id;
    RETURN jsonb_build_object('ok',false,'code','tracking_not_live');
  END IF;
  SELECT to_jsonb(t) INTO v_tracking FROM public.order_share_tracking t WHERE t.share_link_id=v_share.id;
  IF v_tracking IS NULL THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  INSERT INTO public.order_share_access_logs(share_link_id,attempted_user_id,event_type) VALUES(v_share.id,v_user_id,'tracking_read');
  RETURN jsonb_build_object('ok',true,'tracking',v_tracking);
END;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_order_shares_on_delivery_completion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog, public' AS $function$
DECLARE v_share_id uuid; v_now timestamptz:=now();
BEGIN
  IF NEW.status::text <> 'delivered' OR (TG_OP='UPDATE' AND OLD.status::text='delivered') THEN RETURN NEW; END IF;
  FOR v_share_id IN SELECT l.id FROM public.order_share_links l WHERE l.revoked_at IS NULL AND ((NEW.order_id IS NOT NULL AND l.order_id=NEW.order_id) OR (NEW.delivery_request_id IS NOT NULL AND l.delivery_request_id=NEW.delivery_request_id)) FOR UPDATE LOOP
    UPDATE public.order_share_links SET revoked_at=v_now, revoked_by=NEW.confirmed_by, revoke_reason='Révoqué automatiquement après livraison effective' WHERE id=v_share_id;
    DELETE FROM public.order_share_tracking WHERE share_link_id=v_share_id;
    INSERT INTO public.order_share_access_logs(share_link_id,attempted_user_id,event_type,details) VALUES(v_share_id,NEW.confirmed_by,'revoked_delivery_completed',jsonb_build_object('delivery_id',NEW.id,'revoked_at',v_now));
  END LOOP;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS deliveries_revoke_order_shares_after_completion ON public.deliveries;
CREATE TRIGGER deliveries_revoke_order_shares_after_completion AFTER INSERT OR UPDATE OF status ON public.deliveries FOR EACH ROW EXECUTE FUNCTION public.revoke_order_shares_on_delivery_completion();

GRANT EXECUTE ON FUNCTION public.create_delivery_request_share_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_delivery_request_share_links(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_delivery_request_share_tracking(uuid) TO service_role;


CREATE OR REPLACE FUNCTION public.create_order_share_link(p_order_id uuid, p_recipient_email text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog, public, extensions' AS $function$
DECLARE v_user_id uuid := auth.uid(); v_email text := NULLIF(lower(btrim(COALESCE(p_recipient_email,''))), ''); v_token text; v_share_id uuid; v_expires_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok',false,'code','authentication_required'); END IF;
  IF v_email IS NOT NULL AND (length(v_email)>254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') THEN RETURN jsonb_build_object('ok',false,'code','invalid_email'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id=p_order_id AND o.customer_id=v_user_id) THEN RETURN jsonb_build_object('ok',false,'code','order_not_accessible'); END IF;
  IF EXISTS (SELECT 1 FROM public.deliveries d WHERE d.order_id=p_order_id AND d.status='delivered') OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id=p_order_id AND o.status IN ('delivered','completed','cancelled','refunded')) THEN
    RETURN jsonb_build_object('ok',false,'code','tracking_not_live');
  END IF;
  IF (SELECT count(*) FROM public.order_share_links l WHERE l.owner_id=v_user_id AND l.order_id=p_order_id AND l.created_at >= now()-interval '24 hours') >= 10 THEN RETURN jsonb_build_object('ok',false,'code','share_rate_limited'); END IF;
  v_token := lower(encode(extensions.gen_random_bytes(6),'hex')); v_expires_at:=now()+interval '7 days';
  INSERT INTO public.order_share_links(order_id,delivery_request_id,owner_id,recipient_email,token_hash,expires_at)
  VALUES(p_order_id,NULL,v_user_id,v_email,encode(extensions.digest(v_token,'sha256'),'hex'),v_expires_at) RETURNING id INTO v_share_id;
  INSERT INTO public.order_share_access_logs(share_link_id,attempted_user_id,event_type) VALUES(v_share_id,v_user_id,'created');
  PERFORM public.refresh_order_share_tracking(p_order_id);
  RETURN jsonb_build_object('ok',true,'share_link_id',v_share_id,'token',v_token,'expires_at',v_expires_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_order_share_link(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE v_user_id uuid:=auth.uid(); v_auth_email text; v_confirmed_at timestamptz; v_share public.order_share_links%ROWTYPE; v_hash text;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok',false,'code','authentication_required'); END IF;
  SELECT lower(btrim(COALESCE(u.email,''))),u.email_confirmed_at INTO v_auth_email,v_confirmed_at FROM auth.users u WHERE u.id=v_user_id;
  IF v_confirmed_at IS NULL THEN RETURN jsonb_build_object('ok',false,'code','email_not_verified'); END IF;
  IF p_token LIKE '%--%' THEN p_token:=split_part(p_token,'--',2); END IF;
  IF p_token IS NULL OR (length(p_token)<>64 AND length(p_token)<>12) OR p_token !~ '^[a-f0-9]+$' THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  v_hash:=encode(extensions.digest(p_token,'sha256'),'hex');
  SELECT * INTO v_share FROM public.order_share_links l WHERE l.token_hash=v_hash FOR UPDATE;
  IF NOT FOUND OR v_share.revoked_at IS NOT NULL OR v_share.expires_at<=now() THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  IF v_share.owner_id=v_user_id OR (v_share.recipient_email IS NOT NULL AND v_share.recipient_email<>v_auth_email) THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  IF v_share.recipient_user_id IS NOT NULL AND v_share.recipient_user_id<>v_user_id THEN RETURN jsonb_build_object('ok',false,'code','access_denied'); END IF;
  UPDATE public.order_share_links SET recipient_user_id=v_user_id,recipient_email_confirmed_at=v_confirmed_at WHERE id=v_share.id;
  INSERT INTO public.order_share_access_logs(share_link_id,attempted_user_id,event_type) VALUES(v_share.id,v_user_id,'claimed');
  IF v_share.order_id IS NOT NULL THEN PERFORM public.refresh_order_share_tracking(v_share.order_id); ELSE PERFORM public.refresh_delivery_request_share_tracking(v_share.delivery_request_id); END IF;
  RETURN jsonb_build_object('ok',true,'share_link_id',v_share.id);
END;
$function$;

COMMIT;
