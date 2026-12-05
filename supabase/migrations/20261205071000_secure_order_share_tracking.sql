BEGIN;

CREATE TABLE IF NOT EXISTS public.order_share_links (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  recipient_email text NOT NULL,
  recipient_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recipient_email_confirmed_at timestamptz,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoke_reason text,
  CONSTRAINT order_share_email_normalized CHECK (recipient_email = lower(btrim(recipient_email))),
  CONSTRAINT order_share_expiry_after_creation CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS order_share_links_order_owner_idx
  ON public.order_share_links (order_id, owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_share_links_recipient_active_idx
  ON public.order_share_links (recipient_user_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.order_share_access_logs (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  share_link_id uuid REFERENCES public.order_share_links(id) ON DELETE SET NULL,
  attempted_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'created', 'claimed', 'claim_email_unverified', 'claim_email_mismatch',
    'claim_denied', 'invalid_token', 'tracking_read', 'revoked_owner',
    'revoked_admin', 'expired'
  )),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_share_access_logs_link_time_idx
  ON public.order_share_access_logs (share_link_id, created_at DESC);

-- Table de projection dédiée : aucun paiement, token de confirmation, UUID de
-- commande, coordonnées de destination ou données non nécessaires n’y figurent.
CREATE TABLE IF NOT EXISTS public.order_share_tracking (
  share_link_id uuid PRIMARY KEY REFERENCES public.order_share_links(id) ON DELETE CASCADE,
  order_reference text NOT NULL,
  order_status text NOT NULL,
  payment_status text,
  order_created_at timestamptz NOT NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  delivery_status text,
  delivery_address text,
  courier_name text,
  courier_phone text,
  courier_avatar_url text,
  route_distance_km numeric,
  remaining_route_distance_m integer,
  remaining_route_duration_seconds integer,
  courier_lat double precision,
  courier_lng double precision,
  courier_accuracy_m double precision,
  courier_last_seen_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_share_tracking_items_array CHECK (jsonb_typeof(items) = 'array')
);

ALTER TABLE public.order_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_share_access_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_share_tracking ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS order_share_links_owner_admin_read ON public.order_share_links;
CREATE POLICY order_share_links_owner_admin_read ON public.order_share_links
  FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) OR public.is_admin_user());

DROP POLICY IF EXISTS order_share_access_logs_owner_admin_read ON public.order_share_access_logs;
CREATE POLICY order_share_access_logs_owner_admin_read ON public.order_share_access_logs
  FOR SELECT TO authenticated
  USING (
    public.is_admin_user()
    OR EXISTS (
      SELECT 1 FROM public.order_share_links AS share_row
      WHERE share_row.id = order_share_access_logs.share_link_id
        AND share_row.owner_id = (SELECT auth.uid())
    )
  );

CREATE OR REPLACE FUNCTION public.is_active_order_share_recipient(p_share_link_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.order_share_links AS share_row
    JOIN auth.users AS auth_user ON auth_user.id = share_row.recipient_user_id
    WHERE share_row.id = p_share_link_id
      AND share_row.recipient_user_id = (SELECT auth.uid())
      AND share_row.recipient_email = lower(btrim(COALESCE(auth_user.email, '')))
      AND auth_user.email_confirmed_at IS NOT NULL
      AND share_row.recipient_email_confirmed_at IS NOT NULL
      AND share_row.revoked_at IS NULL
      AND share_row.expires_at > now()
  );
$function$;

REVOKE ALL ON FUNCTION public.is_active_order_share_recipient(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_order_share_recipient(uuid) TO authenticated;

DROP POLICY IF EXISTS order_share_tracking_recipient_read ON public.order_share_tracking;
CREATE POLICY order_share_tracking_recipient_read ON public.order_share_tracking
  FOR SELECT TO authenticated
  USING (public.is_active_order_share_recipient(share_link_id));

REVOKE ALL ON TABLE public.order_share_links FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.order_share_access_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.order_share_tracking FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.order_share_links, public.order_share_access_logs, public.order_share_tracking TO authenticated;

CREATE OR REPLACE FUNCTION public.refresh_order_share_tracking(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_order record;
  v_delivery record;
  v_items jsonb;
  v_payment_status text;
  v_share record;
BEGIN
  SELECT o.id, o.public_reference, o.status::text AS order_status, o.created_at,
         o.delivery_address
    INTO v_order
    FROM public.orders AS o
   WHERE o.id = p_order_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity)
                            ORDER BY oi.created_at, oi.id), '[]'::jsonb)
    INTO v_items
    FROM public.order_items AS oi
   WHERE oi.order_id = p_order_id;

  SELECT p.status::text INTO v_payment_status
    FROM public.payments AS p
   WHERE p.order_id = p_order_id
   ORDER BY p.updated_at DESC, p.created_at DESC, p.id DESC
   LIMIT 1;

  SELECT d.status::text AS delivery_status,
         COALESCE(d.delivery_address, v_order.delivery_address) AS delivery_address,
         d.courier_id,
         d.route_distance_km,
         d.remaining_route_distance_m,
         d.remaining_route_duration_seconds,
         pr.full_name AS courier_name,
         pr.phone AS courier_phone,
         pr.avatar_url AS courier_avatar_url,
         CASE WHEN d.status::text IN ('accepted','picked_up','in_progress')
                   AND cp.is_online IS TRUE
                   AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.latitude END AS courier_lat,
         CASE WHEN d.status::text IN ('accepted','picked_up','in_progress')
                   AND cp.is_online IS TRUE
                   AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.longitude END AS courier_lng,
         CASE WHEN d.status::text IN ('accepted','picked_up','in_progress')
                   AND cp.is_online IS TRUE
                   AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.accuracy_m END AS courier_accuracy_m,
         CASE WHEN d.status::text IN ('accepted','picked_up','in_progress')
                   AND cp.is_online IS TRUE
                   AND cp.last_seen_at >= now() - interval '2 minutes'
              THEN cp.last_seen_at END AS courier_last_seen_at
    INTO v_delivery
    FROM public.deliveries AS d
    LEFT JOIN public.profiles AS pr ON pr.id = d.courier_id
    LEFT JOIN public.courier_presence AS cp ON cp.courier_id = d.courier_id
   WHERE d.order_id = p_order_id
   ORDER BY d.created_at DESC, d.id DESC
   LIMIT 1;

  FOR v_share IN
    SELECT s.id
      FROM public.order_share_links AS s
     WHERE s.order_id = p_order_id
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
  LOOP
    INSERT INTO public.order_share_tracking (
      share_link_id, order_reference, order_status, payment_status, order_created_at, items,
      delivery_status, delivery_address, courier_name, courier_phone, courier_avatar_url,
      route_distance_km, remaining_route_distance_m, remaining_route_duration_seconds,
      courier_lat, courier_lng, courier_accuracy_m, courier_last_seen_at, updated_at
    ) VALUES (
      v_share.id, COALESCE(v_order.public_reference, 'Alliance Colis'), v_order.order_status,
      v_payment_status,
      v_order.created_at, v_items, v_delivery.delivery_status, v_delivery.delivery_address,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.courier_name END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.courier_phone END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.courier_avatar_url END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.route_distance_km END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.remaining_route_distance_m END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.remaining_route_duration_seconds END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.courier_lat END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.courier_lng END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.courier_accuracy_m END,
      CASE WHEN v_delivery.delivery_status IN ('accepted','picked_up','in_progress') THEN v_delivery.courier_last_seen_at END,
      now()
    )
    ON CONFLICT (share_link_id) DO UPDATE SET
      order_reference = EXCLUDED.order_reference,
      order_status = EXCLUDED.order_status,
      payment_status = EXCLUDED.payment_status,
      order_created_at = EXCLUDED.order_created_at,
      items = EXCLUDED.items,
      delivery_status = EXCLUDED.delivery_status,
      delivery_address = EXCLUDED.delivery_address,
      courier_name = EXCLUDED.courier_name,
      courier_phone = EXCLUDED.courier_phone,
      courier_avatar_url = EXCLUDED.courier_avatar_url,
      route_distance_km = EXCLUDED.route_distance_km,
      remaining_route_distance_m = EXCLUDED.remaining_route_distance_m,
      remaining_route_duration_seconds = EXCLUDED.remaining_route_duration_seconds,
      courier_lat = EXCLUDED.courier_lat,
      courier_lng = EXCLUDED.courier_lng,
      courier_accuracy_m = EXCLUDED.courier_accuracy_m,
      courier_last_seen_at = EXCLUDED.courier_last_seen_at,
      updated_at = now();
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.refresh_order_share_tracking(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_order_share_tracking(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.sync_order_share_tracking_from_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM public.refresh_order_share_tracking(NEW.id);
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_order_share_tracking_from_delivery()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.order_id IS NOT NULL THEN PERFORM public.refresh_order_share_tracking(NEW.order_id); END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.order_id IS NOT NULL AND OLD.order_id IS DISTINCT FROM NEW.order_id THEN
      PERFORM public.refresh_order_share_tracking(OLD.order_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_order_share_tracking_from_presence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_order_id uuid;
BEGIN
  FOR v_order_id IN
    SELECT DISTINCT d.order_id FROM public.deliveries AS d
     WHERE d.courier_id = NEW.courier_id AND d.order_id IS NOT NULL
       AND d.status::text IN ('accepted','picked_up','in_progress')
  LOOP
    PERFORM public.refresh_order_share_tracking(v_order_id);
  END LOOP;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_order_share_tracking_from_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.order_id IS NOT NULL THEN PERFORM public.refresh_order_share_tracking(NEW.order_id); END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.order_id IS NOT NULL AND OLD.order_id IS DISTINCT FROM NEW.order_id THEN
      PERFORM public.refresh_order_share_tracking(OLD.order_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS orders_sync_order_share_tracking ON public.orders;
CREATE TRIGGER orders_sync_order_share_tracking
  AFTER UPDATE ON public.orders FOR EACH ROW
  EXECUTE FUNCTION public.sync_order_share_tracking_from_order();
DROP TRIGGER IF EXISTS deliveries_sync_order_share_tracking ON public.deliveries;
CREATE TRIGGER deliveries_sync_order_share_tracking
  AFTER INSERT OR UPDATE ON public.deliveries FOR EACH ROW
  EXECUTE FUNCTION public.sync_order_share_tracking_from_delivery();
DROP TRIGGER IF EXISTS courier_presence_sync_order_share_tracking ON public.courier_presence;
CREATE TRIGGER courier_presence_sync_order_share_tracking
  AFTER INSERT OR UPDATE ON public.courier_presence FOR EACH ROW
  EXECUTE FUNCTION public.sync_order_share_tracking_from_presence();
DROP TRIGGER IF EXISTS payments_sync_order_share_tracking ON public.payments;
CREATE TRIGGER payments_sync_order_share_tracking
  AFTER INSERT OR UPDATE ON public.payments FOR EACH ROW
  EXECUTE FUNCTION public.sync_order_share_tracking_from_payment();

REVOKE ALL ON FUNCTION public.sync_order_share_tracking_from_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_order_share_tracking_from_delivery() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_order_share_tracking_from_presence() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_order_share_tracking_from_payment() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_order_share_link(p_order_id uuid, p_recipient_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_email text := lower(btrim(COALESCE(p_recipient_email, '')));
  v_token text;
  v_share_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'authentication_required'); END IF;
  IF length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_email');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.orders AS o WHERE o.id = p_order_id AND o.customer_id = v_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'order_not_accessible');
  END IF;
  IF lower(COALESCE((SELECT u.email FROM auth.users AS u WHERE u.id = v_user_id), '')) = v_email THEN
    RETURN jsonb_build_object('ok', false, 'code', 'self_share_not_allowed');
  END IF;
  IF (SELECT count(*) FROM public.order_share_links AS l
       WHERE l.owner_id = v_user_id AND l.order_id = p_order_id
         AND l.created_at >= now() - interval '24 hours') >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'share_rate_limited');
  END IF;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_expires_at := now() + interval '7 days';
  INSERT INTO public.order_share_links (order_id, owner_id, recipient_email, token_hash, expires_at)
  VALUES (p_order_id, v_user_id, v_email,
          encode(extensions.digest(v_token, 'sha256'), 'hex'), v_expires_at)
  RETURNING id INTO v_share_id;

  INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type)
  VALUES (v_share_id, v_user_id, 'created');
  PERFORM public.refresh_order_share_tracking(p_order_id);

  RETURN jsonb_build_object('ok', true, 'share_link_id', v_share_id,
                            'token', v_token, 'expires_at', v_expires_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_order_share_link(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_auth_email text;
  v_confirmed_at timestamptz;
  v_share public.order_share_links%ROWTYPE;
  v_hash text;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'authentication_required'); END IF;
  SELECT lower(btrim(COALESCE(u.email, ''))), u.email_confirmed_at
    INTO v_auth_email, v_confirmed_at FROM auth.users AS u WHERE u.id = v_user_id;
  IF v_confirmed_at IS NULL THEN
    INSERT INTO public.order_share_access_logs (attempted_user_id, event_type)
    VALUES (v_user_id, 'claim_email_unverified');
    RETURN jsonb_build_object('ok', false, 'code', 'email_not_verified');
  END IF;
  IF p_token IS NULL OR length(p_token) <> 64 OR p_token !~ '^[a-f0-9]{64}$' THEN
    INSERT INTO public.order_share_access_logs (attempted_user_id, event_type)
    VALUES (v_user_id, 'invalid_token');
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;
  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  SELECT * INTO v_share FROM public.order_share_links AS l WHERE l.token_hash = v_hash FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.order_share_access_logs (attempted_user_id, event_type)
    VALUES (v_user_id, 'invalid_token');
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;
  IF v_share.owner_id = v_user_id OR v_share.recipient_email <> v_auth_email THEN
    INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type)
    VALUES (v_share.id, v_user_id, 'claim_email_mismatch');
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;
  IF v_share.revoked_at IS NOT NULL OR v_share.expires_at <= now() THEN
    INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type)
    VALUES (v_share.id, v_user_id, CASE WHEN v_share.expires_at <= now() THEN 'expired' ELSE 'claim_denied' END);
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;
  IF v_share.recipient_user_id IS NOT NULL AND v_share.recipient_user_id <> v_user_id THEN
    INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type)
    VALUES (v_share.id, v_user_id, 'claim_denied');
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;

  UPDATE public.order_share_links
     SET recipient_user_id = v_user_id,
         recipient_email_confirmed_at = v_confirmed_at
   WHERE id = v_share.id;
  INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type)
  VALUES (v_share.id, v_user_id, 'claimed');
  PERFORM public.refresh_order_share_tracking(v_share.order_id);
  RETURN jsonb_build_object('ok', true, 'share_link_id', v_share.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_order_share_tracking(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_hash text;
  v_share public.order_share_links%ROWTYPE;
  v_email text;
  v_confirmed_at timestamptz;
  v_tracking jsonb;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'authentication_required'); END IF;
  SELECT lower(btrim(COALESCE(u.email, ''))), u.email_confirmed_at
    INTO v_email, v_confirmed_at FROM auth.users AS u WHERE u.id = v_user_id;
  IF v_confirmed_at IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'email_not_verified'); END IF;
  IF p_token IS NULL OR length(p_token) <> 64 OR p_token !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;
  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  SELECT * INTO v_share FROM public.order_share_links AS l WHERE l.token_hash = v_hash;
  IF NOT FOUND OR v_share.recipient_user_id <> v_user_id
     OR v_share.recipient_email <> v_email
     OR v_share.recipient_email_confirmed_at IS NULL
     OR v_share.revoked_at IS NOT NULL OR v_share.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;
  SELECT to_jsonb(t) INTO v_tracking
    FROM public.order_share_tracking AS t
   WHERE t.share_link_id = v_share.id;
  IF v_tracking IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'access_denied'); END IF;
  INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type)
  VALUES (v_share.id, v_user_id, 'tracking_read');
  RETURN jsonb_build_object('ok', true, 'tracking', v_tracking);
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_my_order_share_links(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_user_id uuid := (SELECT auth.uid()); v_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'authentication_required'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.orders AS o WHERE o.id=p_order_id AND o.customer_id=v_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'order_not_accessible');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'share_link_id', l.id, 'order_id', l.order_id, 'recipient_email', l.recipient_email,
    'recipient_user_id', l.recipient_user_id,
    'email_verified', l.recipient_email_confirmed_at IS NOT NULL,
    'created_at', l.created_at, 'expires_at', l.expires_at,
    'revoked_at', l.revoked_at, 'active', l.revoked_at IS NULL AND l.expires_at > now(),
    'access_attempts', (SELECT count(*) FROM public.order_share_access_logs AS a WHERE a.share_link_id=l.id),
    'last_access_at', (SELECT max(a.created_at) FROM public.order_share_access_logs AS a
                       WHERE a.share_link_id=l.id AND a.event_type='tracking_read')
  ) ORDER BY l.created_at DESC), '[]'::jsonb)
    INTO v_result FROM public.order_share_links AS l
   WHERE l.order_id=p_order_id AND l.owner_id=v_user_id;
  RETURN jsonb_build_object('ok', true, 'shares', v_result);
END;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_order_share_link(p_share_link_id uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_user_id uuid := (SELECT auth.uid()); v_share public.order_share_links%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'authentication_required'); END IF;
  SELECT * INTO v_share FROM public.order_share_links AS l
   WHERE l.id=p_share_link_id AND l.owner_id=v_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'share_not_found'); END IF;
  IF v_share.revoked_at IS NULL THEN
    UPDATE public.order_share_links SET revoked_at=now(), revoked_by=v_user_id,
      revoke_reason=left(NULLIF(btrim(p_reason),''), 500) WHERE id=v_share.id;
    DELETE FROM public.order_share_tracking WHERE share_link_id=v_share.id;
    INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type)
    VALUES (v_share.id, v_user_id, 'revoked_owner');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_order_share_links(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF NOT public.is_admin_user() THEN RETURN jsonb_build_object('ok', false, 'code', 'admin_required'); END IF;
  SELECT COALESCE(jsonb_agg(row_value ORDER BY row_created DESC), '[]'::jsonb) INTO v_result
  FROM (
    SELECT jsonb_build_object(
      'share_link_id', l.id, 'order_id', l.order_id,
      'order_reference', COALESCE(o.public_reference, 'Commande'),
      'owner_id', l.owner_id, 'owner_name', owner_profile.full_name,
      'recipient_email', l.recipient_email, 'recipient_user_id', l.recipient_user_id,
      'recipient_email_verified', l.recipient_email_confirmed_at IS NOT NULL
        AND recipient_auth.email_confirmed_at IS NOT NULL
        AND lower(COALESCE(recipient_auth.email,''))=l.recipient_email,
      'created_at', l.created_at, 'expires_at', l.expires_at,
      'revoked_at', l.revoked_at, 'revoked_by', l.revoked_by,
      'revoke_reason', l.revoke_reason,
      'access_attempts', (SELECT count(*) FROM public.order_share_access_logs a WHERE a.share_link_id=l.id),
      'last_access_at', (SELECT max(a.created_at) FROM public.order_share_access_logs a
                         WHERE a.share_link_id=l.id AND a.event_type='tracking_read'),
      'recent_events', (SELECT COALESCE(jsonb_agg(jsonb_build_object('event',a.event_type,'at',a.created_at,
                          'user_id',a.attempted_user_id) ORDER BY a.created_at DESC),'[]'::jsonb)
                        FROM (SELECT event_type,created_at,attempted_user_id
                              FROM public.order_share_access_logs WHERE share_link_id=l.id
                              ORDER BY created_at DESC LIMIT 10) a)
    ) AS row_value, l.created_at AS row_created
    FROM public.order_share_links AS l
    JOIN public.orders AS o ON o.id=l.order_id
    LEFT JOIN public.profiles AS owner_profile ON owner_profile.id=l.owner_id
    LEFT JOIN auth.users AS recipient_auth ON recipient_auth.id=l.recipient_user_id
    ORDER BY l.created_at DESC
    LIMIT greatest(1, least(COALESCE(p_limit,100),200))
    OFFSET greatest(COALESCE(p_offset,0),0)
  ) AS rows;
  RETURN jsonb_build_object('ok', true, 'shares', v_result);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_revoke_order_share_link(p_share_link_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_user_id uuid := (SELECT auth.uid()); v_share public.order_share_links%ROWTYPE;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_admin_user() THEN RETURN jsonb_build_object('ok', false, 'code', 'admin_required'); END IF;
  IF length(btrim(COALESCE(p_reason,''))) < 5 THEN RETURN jsonb_build_object('ok', false, 'code', 'reason_required'); END IF;
  SELECT * INTO v_share FROM public.order_share_links AS l WHERE l.id=p_share_link_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'share_not_found'); END IF;
  IF v_share.revoked_at IS NULL THEN
    UPDATE public.order_share_links SET revoked_at=now(), revoked_by=v_user_id,
      revoke_reason=left(btrim(p_reason),500) WHERE id=v_share.id;
    DELETE FROM public.order_share_tracking WHERE share_link_id=v_share.id;
    INSERT INTO public.order_share_access_logs (share_link_id, attempted_user_id, event_type,
      details) VALUES (v_share.id, v_user_id, 'revoked_admin', jsonb_build_object('reason',left(btrim(p_reason),500)));
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.create_order_share_link(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_order_share_link(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_order_share_tracking(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_my_order_share_links(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_order_share_link(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_order_share_links(integer,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_revoke_order_share_link(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order_share_link(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_share_link(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_order_share_tracking(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_order_share_links(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_order_share_link(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_order_share_links(integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_order_share_link(uuid,text) TO authenticated;

DO $publication$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                      WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='order_share_tracking') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_share_tracking;
  END IF;
END;
$publication$;

COMMENT ON TABLE public.order_share_links IS 'Verified-email, expiring and revocable read-only grants to one existing order; order ownership never changes.';
COMMENT ON TABLE public.order_share_access_logs IS 'Append-only server-authored audit of order-share creation, claims, access attempts and revocations.';
COMMENT ON TABLE public.order_share_tracking IS 'Minimized recipient-only projection of one shared order and active delivery, used for Supabase Realtime.';

COMMIT;
