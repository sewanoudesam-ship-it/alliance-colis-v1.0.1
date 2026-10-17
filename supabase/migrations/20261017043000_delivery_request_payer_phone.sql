BEGIN;

ALTER TABLE public.delivery_requests
  ADD COLUMN IF NOT EXISTS payer_phone text;

COMMENT ON COLUMN public.delivery_requests.payer_phone IS
  'Numéro Mobile Money du payeur à débiter par FeexPay; distinct du téléphone du destinataire.';

CREATE OR REPLACE FUNCTION public.set_delivery_request_payer_phone(
  p_request_id uuid,
  p_payer_phone text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_customer_id uuid := auth.uid();
BEGIN
  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  IF NULLIF(btrim(p_payer_phone), '') IS NULL THEN
    RAISE EXCEPTION 'payer_phone_required';
  END IF;

  UPDATE public.delivery_requests
  SET payer_phone = btrim(p_payer_phone), updated_at = now()
  WHERE id = p_request_id
    AND customer_id = v_customer_id
    AND status IN ('draft', 'quoted');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery_request_not_editable';
  END IF;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_delivery_request_payer_phone(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_delivery_request_payer_phone(uuid, text) TO authenticated;

COMMIT;
