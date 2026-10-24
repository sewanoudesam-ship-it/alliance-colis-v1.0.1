-- Lot Sandbox Support + Avis.
-- Aucun remboursement ni mouvement financier n'est déclenché par ces fonctions.

ALTER TABLE public.support_messages
  ADD COLUMN IF NOT EXISTS is_internal boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS support_tickets_status_priority_idx
  ON public.support_tickets(status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS support_messages_ticket_created_idx
  ON public.support_messages(ticket_id, created_at ASC);
CREATE INDEX IF NOT EXISTS reviews_visible_created_idx
  ON public.reviews(is_visible, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS reviews_one_per_order_type_idx
  ON public.reviews(reviewer_id, order_id, review_type)
  WHERE order_id IS NOT NULL;

DROP POLICY IF EXISTS user_support_access ON public.support_tickets;
DROP POLICY IF EXISTS user_create_ticket ON public.support_tickets;
DROP POLICY IF EXISTS ticket_messages_access ON public.support_messages;
DROP POLICY IF EXISTS ticket_messages_insert ON public.support_messages;
DROP POLICY IF EXISTS deny_unconfigured_api_access ON public.support_history;
DROP POLICY IF EXISTS customer_create_review ON public.reviews;
DROP POLICY IF EXISTS public_read_reviews ON public.reviews;

CREATE POLICY support_ticket_select_owner_or_admin
  ON public.support_tickets FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin_user());
CREATE POLICY support_ticket_insert_owner
  ON public.support_tickets FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY support_message_select_participant
  ON public.support_messages FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.support_tickets t
    WHERE t.id = support_messages.ticket_id
      AND (public.is_admin_user() OR (t.user_id = auth.uid() AND support_messages.is_internal = false) OR t.assigned_admin = auth.uid())
  ));
CREATE POLICY support_message_insert_participant
  ON public.support_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND (is_internal = false OR public.is_admin_user())
    AND EXISTS (
      SELECT 1 FROM public.support_tickets t
      WHERE t.id = support_messages.ticket_id
        AND (t.user_id = auth.uid() OR public.is_admin_user() OR t.assigned_admin = auth.uid())
    )
  );
CREATE POLICY support_history_select_participant
  ON public.support_history FOR SELECT TO authenticated
  USING (public.is_admin_user() OR EXISTS (
    SELECT 1 FROM public.support_tickets t WHERE t.id = support_history.ticket_id AND t.user_id = auth.uid()
  ));
CREATE POLICY review_select_visible_or_owner_or_admin
  ON public.reviews FOR SELECT TO authenticated
  USING (is_visible = true OR reviewer_id = auth.uid() OR public.is_admin_user());
CREATE POLICY review_insert_authenticated
  ON public.reviews FOR INSERT TO authenticated
  WITH CHECK (reviewer_id = auth.uid());

REVOKE UPDATE, DELETE ON public.support_tickets FROM authenticated;
REVOKE UPDATE, DELETE ON public.support_messages FROM authenticated;
REVOKE INSERT ON public.support_history FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.reviews FROM authenticated;
GRANT SELECT ON public.support_tickets, public.support_messages, public.support_history, public.reviews TO authenticated;

CREATE OR REPLACE FUNCTION public.create_support_ticket(
  p_category text,
  p_priority text,
  p_subject text,
  p_description text,
  p_order_id uuid DEFAULT NULL,
  p_delivery_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF length(trim(coalesce(p_subject, ''))) < 5 THEN RAISE EXCEPTION 'subject_too_short'; END IF;
  IF length(trim(coalesce(p_description, ''))) < 10 THEN RAISE EXCEPTION 'description_too_short'; END IF;
  INSERT INTO public.support_tickets(user_id, order_id, delivery_id, category, priority, status, subject, description)
  VALUES (auth.uid(), p_order_id, p_delivery_id, p_category, coalesce(p_priority, 'normal'), 'open', trim(p_subject), trim(p_description))
  RETURNING id INTO v_id;
  INSERT INTO public.support_history(ticket_id, actor_id, new_status, note)
  VALUES (v_id, auth.uid(), 'open', 'Réclamation créée par le client.');
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.send_support_message(
  p_ticket_id uuid,
  p_message text,
  p_is_internal boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF length(trim(coalesce(p_message, ''))) < 1 THEN RAISE EXCEPTION 'message_required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.support_tickets t
    WHERE t.id = p_ticket_id AND (t.user_id = auth.uid() OR t.assigned_admin = auth.uid() OR public.is_admin_user())
  ) THEN RAISE EXCEPTION 'ticket_access_denied'; END IF;
  IF p_is_internal AND NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  INSERT INTO public.support_messages(ticket_id, sender_id, message, is_internal)
  VALUES (p_ticket_id, auth.uid(), trim(p_message), coalesce(p_is_internal, false))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_support_ticket(
  p_ticket_id uuid,
  p_status text,
  p_assigned_admin uuid DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_old_status text;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT status INTO v_old_status FROM public.support_tickets WHERE id = p_ticket_id FOR UPDATE;
  IF v_old_status IS NULL THEN RAISE EXCEPTION 'ticket_not_found'; END IF;
  UPDATE public.support_tickets
  SET status = p_status,
      assigned_admin = p_assigned_admin,
      resolved_at = CASE WHEN p_status IN ('resolved', 'closed') THEN coalesce(resolved_at, now()) ELSE NULL END,
      updated_at = now()
  WHERE id = p_ticket_id;
  INSERT INTO public.support_history(ticket_id, actor_id, old_status, new_status, note)
  VALUES (p_ticket_id, auth.uid(), v_old_status, p_status, nullif(trim(coalesce(p_note, '')), ''));
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_customer_review(
  p_order_id uuid,
  p_delivery_id uuid,
  p_review_type text,
  p_reviewed_user_id uuid,
  p_shop_id uuid,
  p_rating integer,
  p_comment text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_rating < 1 OR p_rating > 5 THEN RAISE EXCEPTION 'invalid_rating'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id AND customer_id = auth.uid() AND status IN ('delivered', 'completed')) THEN RAISE EXCEPTION 'review_requires_completed_order'; END IF;
  INSERT INTO public.reviews(reviewer_id, reviewed_user_id, shop_id, order_id, delivery_id, review_type, rating, comment, is_visible)
  VALUES (auth.uid(), p_reviewed_user_id, p_shop_id, p_order_id, p_delivery_id, p_review_type, p_rating, nullif(trim(coalesce(p_comment, '')), ''), true)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_review_visibility(p_review_id uuid, p_is_visible boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  UPDATE public.reviews SET is_visible = p_is_visible, updated_at = now() WHERE id = p_review_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.create_support_ticket(text, text, text, text, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.send_support_message(uuid, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_support_ticket(uuid, text, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_customer_review(uuid, uuid, text, uuid, uuid, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_review_visibility(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_support_ticket(text, text, text, text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_support_message(uuid, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_support_ticket(uuid, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_customer_review(uuid, uuid, text, uuid, uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_review_visibility(uuid, boolean) TO authenticated;
