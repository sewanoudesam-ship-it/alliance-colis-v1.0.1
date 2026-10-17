-- Admin withdrawal operations: controlled lifecycle and auditable decisions.
ALTER TABLE public.wallet_withdrawal_requests
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.wallet_withdrawal_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.wallet_withdrawal_requests(id),
  admin_id uuid NOT NULL REFERENCES public.profiles(id),
  from_status text,
  to_status text NOT NULL,
  reason text,
  provider_reference text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_withdrawal_audit_request_idx ON public.wallet_withdrawal_audit(request_id, created_at DESC);
ALTER TABLE public.wallet_withdrawal_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_withdrawal_audit FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_admin_wallet_withdrawals(p_status text DEFAULT 'pending')
RETURNS TABLE(
  id uuid, wallet_id uuid, amount numeric, status text, network text, phone text,
  owner_name text, owner_email text, owner_phone text, created_at timestamptz,
  updated_at timestamptz, processed_at timestamptz, provider_reference text, rejection_reason text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT r.id, r.wallet_id, r.amount, r.status, r.network, r.phone,
    p.full_name, p.email, p.phone, r.created_at, r.updated_at, r.processed_at,
    r.provider_reference, r.rejection_reason
  FROM public.wallet_withdrawal_requests r
  JOIN public.profiles p ON p.id = (SELECT w.user_id FROM public.wallets w WHERE w.id=r.wallet_id)
  WHERE p_status = 'all' OR r.status = p_status
  ORDER BY CASE WHEN r.status='pending' THEN 0 WHEN r.status='processing' THEN 1 ELSE 2 END, r.created_at ASC
  LIMIT 200;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_wallet_withdrawal(
  p_request_id uuid,
  p_to_status text,
  p_reason text DEFAULT NULL,
  p_provider_reference text DEFAULT NULL
)
RETURNS TABLE(request_id uuid, status text, refunded boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_request public.wallet_withdrawal_requests%rowtype; v_refunded boolean := false;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_to_status NOT IN ('processing','paid','rejected','failed') THEN RAISE EXCEPTION 'invalid_withdrawal_transition'; END IF;
  SELECT * INTO v_request FROM public.wallet_withdrawal_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.status IN ('paid','rejected') THEN RAISE EXCEPTION 'withdrawal_terminal_state'; END IF;
  IF p_to_status='paid' AND NULLIF(trim(COALESCE(p_provider_reference,'')),'') IS NULL THEN RAISE EXCEPTION 'provider_reference_required'; END IF;
  IF p_to_status IN ('rejected','failed') AND NULLIF(trim(COALESCE(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'withdrawal_reason_required'; END IF;
  IF p_to_status='processing' AND v_request.status NOT IN ('pending','failed') THEN RAISE EXCEPTION 'invalid_withdrawal_transition'; END IF;
  IF p_to_status='paid' AND v_request.status <> 'processing' THEN RAISE EXCEPTION 'invalid_withdrawal_transition'; END IF;
  IF p_to_status IN ('rejected','failed') AND v_request.status NOT IN ('pending','processing') THEN RAISE EXCEPTION 'invalid_withdrawal_transition'; END IF;

  IF p_to_status IN ('rejected','failed') THEN
    PERFORM public.credit_wallet(v_request.wallet_id, v_request.amount, CASE WHEN p_to_status='rejected' THEN 'Remboursement retrait rejeté' ELSE 'Remboursement retrait échoué' END, v_request.id);
    v_refunded := true;
  END IF;

  UPDATE public.wallet_withdrawal_requests
  SET status=p_to_status, rejection_reason=CASE WHEN p_to_status IN ('rejected','failed') THEN trim(p_reason) ELSE rejection_reason END,
      provider_reference=COALESCE(NULLIF(trim(p_provider_reference),''), provider_reference),
      processed_at=CASE WHEN p_to_status IN ('paid','rejected','failed') THEN now() ELSE processed_at END,
      updated_at=now()
  WHERE id=v_request.id;

  INSERT INTO public.wallet_withdrawal_audit(request_id,admin_id,from_status,to_status,reason,provider_reference)
  VALUES(v_request.id,auth.uid(),v_request.status,p_to_status,NULLIF(trim(p_reason),''),NULLIF(trim(p_provider_reference),''));
  RETURN QUERY SELECT v_request.id,p_to_status,v_refunded;
END;
$$;

GRANT EXECUTE ON FUNCTION public.list_admin_wallet_withdrawals(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_wallet_withdrawal(uuid,text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.list_admin_wallet_withdrawals(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.review_wallet_withdrawal(uuid,text,text,text) FROM PUBLIC, anon;
