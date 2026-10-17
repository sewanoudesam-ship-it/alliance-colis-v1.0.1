-- Presence intent is kept alive by the client; server remains authoritative for freshness and busy state.
-- A courier with an active delivery cannot accept or receive a second mission.

CREATE OR REPLACE FUNCTION public.courier_respond_dispatch_offer(p_offer_id uuid, p_accept boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_offer public.delivery_dispatch_offers%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT * INTO v_offer FROM public.delivery_dispatch_offers WHERE id=p_offer_id AND courier_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'dispatch_offer_not_accessible'; END IF;
  IF v_offer.status <> 'pending' OR v_offer.expires_at <= now() THEN
    UPDATE public.delivery_dispatch_offers SET status='expired', responded_at=coalesce(responded_at,now()) WHERE id=p_offer_id;
    RAISE EXCEPTION 'dispatch_offer_expired';
  END IF;
  IF p_accept AND EXISTS (
    SELECT 1 FROM public.deliveries
    WHERE courier_id=auth.uid() AND status IN ('assigned','accepted','picked_up','in_progress')
      AND id <> v_offer.delivery_id
  ) THEN
    UPDATE public.delivery_dispatch_offers SET status='rejected', responded_at=now() WHERE id=p_offer_id;
    RAISE EXCEPTION 'courier_already_has_active_delivery';
  END IF;
  IF p_accept THEN
    UPDATE public.deliveries SET courier_id=auth.uid(), status='assigned', updated_at=now() WHERE id=v_offer.delivery_id AND status='waiting';
    IF NOT FOUND THEN RAISE EXCEPTION 'delivery_not_assignable'; END IF;
    UPDATE public.delivery_dispatch_offers SET status='accepted', responded_at=now() WHERE id=p_offer_id;
    UPDATE public.courier_presence SET is_available=false, updated_at=now() WHERE courier_id=auth.uid();
  ELSE
    UPDATE public.delivery_dispatch_offers SET status='rejected', responded_at=now() WHERE id=p_offer_id;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.courier_accept_assigned_delivery(p_delivery_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF EXISTS (SELECT 1 FROM public.deliveries WHERE courier_id=auth.uid() AND status IN ('assigned','accepted','picked_up','in_progress') AND id<>p_delivery_id) THEN
    RAISE EXCEPTION 'courier_already_has_active_delivery';
  END IF;
  UPDATE public.deliveries SET status='accepted', updated_at=now() WHERE id=p_delivery_id AND courier_id=auth.uid() AND status='assigned';
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.deliveries WHERE id=p_delivery_id AND courier_id=auth.uid() AND status='accepted') THEN RETURN true; END IF;
    IF EXISTS (SELECT 1 FROM public.deliveries WHERE id=p_delivery_id AND courier_id=auth.uid()) THEN RAISE EXCEPTION 'delivery_transition_not_allowed'; END IF;
    RAISE EXCEPTION 'delivery_not_accessible';
  END IF;
  UPDATE public.courier_presence SET is_available=false, updated_at=now() WHERE courier_id=auth.uid();
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.courier_respond_dispatch_offer(uuid,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.courier_accept_assigned_delivery(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.courier_respond_dispatch_offer(uuid,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.courier_accept_assigned_delivery(uuid) TO authenticated;
