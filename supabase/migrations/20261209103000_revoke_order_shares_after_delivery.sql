BEGIN;

-- Un lien de suivi ne doit plus exposer la course après confirmation de réception.
-- La révocation est côté serveur afin de rester effective même si le client est
-- fermé, hors ligne ou utilise une ancienne version de l’application.
ALTER TABLE public.order_share_access_logs
  DROP CONSTRAINT IF EXISTS order_share_access_logs_event_type_check;

ALTER TABLE public.order_share_access_logs
  ADD CONSTRAINT order_share_access_logs_event_type_check
  CHECK (event_type IN (
    'created', 'claimed', 'claim_email_unverified', 'claim_email_mismatch',
    'claim_denied', 'invalid_token', 'tracking_read', 'revoked_owner',
    'revoked_admin', 'revoked_delivery_completed', 'expired'
  ));

-- Le partage est désormais généré en un clic. Le jeton aléatoire de 256 bits
-- est le seul secret du lien ; aucune adresse email n’est demandée au départ.
ALTER TABLE public.order_share_links
  ALTER COLUMN recipient_email DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.create_order_share_link(
  p_order_id uuid,
  p_recipient_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_email text := NULLIF(lower(btrim(COALESCE(p_recipient_email, ''))), '');
  v_token text;
  v_share_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'authentication_required');
  END IF;
  IF v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_email');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.orders AS o WHERE o.id = p_order_id AND o.customer_id = v_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'order_not_accessible');
  END IF;
  IF v_email IS NOT NULL AND lower(COALESCE((SELECT u.email FROM auth.users AS u WHERE u.id = v_user_id), '')) = v_email THEN
    RETURN jsonb_build_object('ok', false, 'code', 'self_share_not_allowed');
  END IF;
  IF (SELECT count(*) FROM public.order_share_links AS l
      WHERE l.owner_id = v_user_id AND l.order_id = p_order_id
        AND l.created_at >= pg_catalog.now() - interval '24 hours') >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'share_rate_limited');
  END IF;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_expires_at := pg_catalog.now() + interval '7 days';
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

REVOKE ALL ON FUNCTION public.create_order_share_link(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order_share_link(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_order_share_tracking(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_hash text;
  v_share public.order_share_links%ROWTYPE;
  v_tracking jsonb;
BEGIN
  IF p_token IS NULL OR length(p_token) <> 64 OR p_token !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'access_denied');
  END IF;
  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  SELECT * INTO v_share FROM public.order_share_links AS l WHERE l.token_hash = v_hash;
  IF NOT FOUND OR v_share.revoked_at IS NOT NULL OR v_share.expires_at <= pg_catalog.now() THEN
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

REVOKE ALL ON FUNCTION public.get_order_share_tracking(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_order_share_tracking(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.revoke_order_shares_on_delivery_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v_share_id uuid;
  v_now timestamptz := pg_catalog.now();
BEGIN
  IF NEW.status::text <> 'delivered'
     OR (TG_OP = 'UPDATE' AND OLD.status::text = 'delivered')
     OR NEW.order_id IS NULL THEN
    RETURN NEW;
  END IF;

  FOR v_share_id IN
    SELECT l.id
      FROM public.order_share_links AS l
     WHERE l.order_id = NEW.order_id
       AND l.revoked_at IS NULL
     FOR UPDATE
  LOOP
    UPDATE public.order_share_links
       SET revoked_at = v_now,
           revoked_by = NEW.confirmed_by,
           revoke_reason = 'Révoqué automatiquement après confirmation de réception'
     WHERE id = v_share_id;

    DELETE FROM public.order_share_tracking
     WHERE share_link_id = v_share_id;

    INSERT INTO public.order_share_access_logs (
      share_link_id, attempted_user_id, event_type, details
    ) VALUES (
      v_share_id,
      NEW.confirmed_by,
      'revoked_delivery_completed',
      jsonb_build_object('delivery_id', NEW.id, 'revoked_at', v_now)
    );
  END LOOP;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.revoke_order_shares_on_delivery_completion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deliveries_revoke_order_shares_after_completion ON public.deliveries;
CREATE TRIGGER deliveries_revoke_order_shares_after_completion
  AFTER INSERT OR UPDATE OF status ON public.deliveries
  FOR EACH ROW
  EXECUTE FUNCTION public.revoke_order_shares_on_delivery_completion();

COMMIT;
