-- Alliance Colis V1 — canonical, versioned withdrawal-account upsert.
-- Additive migration: preserve the legacy function and data, but expose the v2 contract.

CREATE OR REPLACE FUNCTION public.upsert_wallet_withdrawal_account_v2(
  p_slot smallint,
  p_network text,
  p_phone text,
  p_label text,
  p_pin text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wallet uuid := public.wallet_current_user_wallet();
  v_phone text;
  v_pin_error text;
  v_id uuid;
  v_result jsonb;
BEGIN
  IF p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 4 THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', 'withdrawal_account_limit');
  END IF;

  v_phone := public.wallet_phone_normalize(p_network, p_phone);
  v_pin_error := public.wallet_pin_check(v_wallet, p_pin);
  IF v_pin_error IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'error_code', v_pin_error);
  END IF;

  INSERT INTO public.wallet_withdrawal_accounts(
    wallet_id, slot, network, phone, label, is_active, updated_at
  ) VALUES (
    v_wallet, p_slot, p_network, v_phone,
    NULLIF(pg_catalog.btrim(COALESCE(p_label, '')), ''), true, pg_catalog.now()
  )
  ON CONFLICT (wallet_id, slot) DO UPDATE
  SET network = EXCLUDED.network,
      phone = EXCLUDED.phone,
      label = EXCLUDED.label,
      is_active = true,
      updated_at = pg_catalog.now()
  RETURNING id INTO v_id;

  SELECT pg_catalog.jsonb_build_object(
    'ok', true,
    'id', a.id,
    'slot', a.slot,
    'network', a.network,
    'phone', a.phone,
    'label', a.label,
    'is_active', a.is_active
  ) INTO v_result
  FROM public.wallet_withdrawal_accounts AS a
  WHERE a.id = v_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_wallet_withdrawal_account_v2(smallint, text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_wallet_withdrawal_account_v2(smallint, text, text, text, text)
  TO authenticated;

-- Old clients fail closed after the frontend cutover; the function and history remain.
REVOKE ALL ON FUNCTION public.upsert_wallet_withdrawal_account(smallint, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
