-- Resolve the PL/pgSQL OUT-parameter `slot` ambiguity in the conflict target.
-- Restrict this SECURITY DEFINER RPC to authenticated callers only.

CREATE OR REPLACE FUNCTION public.upsert_wallet_withdrawal_account(
  p_slot smallint,
  p_network text,
  p_phone text,
  p_label text,
  p_pin text
)
RETURNS TABLE(id uuid, slot smallint, network text, phone text, label text, is_active boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_wallet uuid := public.wallet_current_user_wallet();
  v_phone text;
  v_id uuid;
BEGIN
  IF p_slot NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'withdrawal_account_limit';
  END IF;

  PERFORM public.assert_wallet_pin(v_wallet, p_pin);
  v_phone := public.wallet_phone_normalize(p_network, p_phone);

  INSERT INTO public.wallet_withdrawal_accounts(
    wallet_id, slot, network, phone, label, is_active, updated_at
  )
  VALUES (
    v_wallet, p_slot, p_network, v_phone, NULLIF(trim(p_label), ''), true, now()
  )
  ON CONFLICT ON CONSTRAINT wallet_withdrawal_accounts_wallet_id_slot_key
  DO UPDATE SET
    network = EXCLUDED.network,
    phone = EXCLUDED.phone,
    label = EXCLUDED.label,
    is_active = true,
    updated_at = now()
  RETURNING wallet_withdrawal_accounts.id INTO v_id;

  RETURN QUERY
  SELECT a.id, a.slot, a.network, a.phone, a.label, a.is_active
  FROM public.wallet_withdrawal_accounts AS a
  WHERE a.id = v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_wallet_withdrawal_account(smallint, text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_wallet_withdrawal_account(smallint, text, text, text, text)
  TO authenticated;
