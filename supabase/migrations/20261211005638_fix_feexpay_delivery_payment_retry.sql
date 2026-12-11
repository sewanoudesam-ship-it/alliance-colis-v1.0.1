BEGIN;

-- Corrige la reprise Pay-in d’une demande de livraison après un statut terminal
-- FeexPay vérifié. La ligne canonique reste unique par demande; l’ancienne
-- tentative est conservée dans attempt_history et dans payment_event_history.
-- Aucun montant, wallet, commission, commande ou secret n’est modifié.
CREATE OR REPLACE FUNCTION public.claim_feexpay_payment(
  p_order_id uuid,
  p_delivery_request_id uuid,
  p_user_id uuid,
  p_network text
)
RETURNS TABLE(
  payment_id uuid,
  payment_status public.payment_status,
  transaction_reference text,
  amount numeric,
  should_create boolean,
  reconciliation_required boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  subject_id uuid;
  owner_id uuid;
  subject_status text;
  expected_amount numeric;
  existing_payment public.payments;
  callback_value text;
  verified_terminal boolean;
  attempt_history jsonb;
BEGIN
  IF (p_order_id IS NULL) = (p_delivery_request_id IS NULL) THEN
    RAISE EXCEPTION 'PAYMENT_SUBJECT_REQUIRED';
  END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'PAYMENT_USER_REQUIRED'; END IF;
  IF p_network NOT IN ('mtn_ci', 'moov_ci', 'orange_ci', 'wave_ci', 'djamo_ci') THEN
    RAISE EXCEPTION 'PAYMENT_NETWORK_UNSUPPORTED';
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT o.customer_id, o.status::text, o.total_amount
      INTO owner_id, subject_status, expected_amount
    FROM public.orders AS o
    WHERE o.id = p_order_id
    FOR UPDATE;
    subject_id := p_order_id;
  ELSE
    SELECT d.customer_id, d.status::text, d.delivery_fee
      INTO owner_id, subject_status, expected_amount
    FROM public.delivery_requests AS d
    WHERE d.id = p_delivery_request_id
    FOR UPDATE;
    subject_id := p_delivery_request_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_NOT_FOUND'; END IF;
  IF owner_id <> p_user_id THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_FORBIDDEN'; END IF;
  IF expected_amount IS NULL OR expected_amount <= 0 OR expected_amount <> pg_catalog.trunc(expected_amount) THEN
    RAISE EXCEPTION 'PAYMENT_AMOUNT_INVALID';
  END IF;
  callback_value := subject_id::text;

  -- Un paiement payé plus ancien reste une autorité, même si une ligne plus
  -- récente a été créée par un ancien flux ou un incident de reprise.
  IF p_order_id IS NOT NULL THEN
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.order_id = p_order_id AND p.provider = 'feexpay'
      AND p.status = 'paid'::public.payment_status
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.delivery_request_id = p_delivery_request_id AND p.provider = 'feexpay'
      AND p.status = 'paid'::public.payment_status
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  END IF;
  IF FOUND THEN
    IF existing_payment.user_id <> p_user_id THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_FORBIDDEN'; END IF;
    IF existing_payment.amount <> expected_amount THEN RAISE EXCEPTION 'PAYMENT_AMOUNT_MISMATCH'; END IF;
    RETURN QUERY SELECT existing_payment.id, existing_payment.status, existing_payment.transaction_reference, existing_payment.amount, FALSE, FALSE;
    RETURN;
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.order_id = p_order_id AND p.provider = 'feexpay'
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT p.* INTO existing_payment
    FROM public.payments AS p
    WHERE p.delivery_request_id = p_delivery_request_id AND p.provider = 'feexpay'
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF FOUND THEN
    IF existing_payment.user_id <> p_user_id THEN RAISE EXCEPTION 'PAYMENT_SUBJECT_FORBIDDEN'; END IF;
    IF existing_payment.amount <> expected_amount THEN RAISE EXCEPTION 'PAYMENT_AMOUNT_MISMATCH'; END IF;
    IF existing_payment.status = 'paid'::public.payment_status THEN
      RETURN QUERY SELECT existing_payment.id, existing_payment.status, existing_payment.transaction_reference, existing_payment.amount, FALSE, FALSE;
      RETURN;
    END IF;

    IF existing_payment.status IN ('pending'::public.payment_status, 'processing'::public.payment_status, 'reconciliation_pending'::public.payment_status) THEN
      RETURN QUERY SELECT
        existing_payment.id,
        CASE WHEN existing_payment.transaction_reference IS NULL THEN 'reconciliation_pending'::public.payment_status ELSE existing_payment.status END,
        existing_payment.transaction_reference,
        existing_payment.amount,
        FALSE,
        existing_payment.transaction_reference IS NULL;
      RETURN;
    END IF;

    IF existing_payment.status IN ('failed'::public.payment_status, 'cancelled'::public.payment_status) THEN
      verified_terminal := existing_payment.transaction_reference IS NOT NULL
        AND existing_payment.provider_response ->> 'provider_status_verified' = 'true'
        AND existing_payment.provider_response ->> 'reference' = existing_payment.transaction_reference
        AND existing_payment.provider_response ->> 'callback_info' = callback_value
        AND existing_payment.provider_response ->> 'status' IN ('FAILED', 'FAILURE', 'CANCELLED', 'CANCELED');
      IF NOT COALESCE(verified_terminal, FALSE) THEN
        RETURN QUERY SELECT existing_payment.id, 'reconciliation_pending'::public.payment_status, existing_payment.transaction_reference, existing_payment.amount, FALSE, TRUE;
        RETURN;
      END IF;

      -- Les livraisons ont une seule ligne de paiement (index unique).
      -- Après un statut terminal strictement vérifié, réutiliser cette ligne
      -- plutôt que d’insérer une seconde ligne et de provoquer le 23505.
      IF p_delivery_request_id IS NOT NULL THEN
        attempt_history := CASE
          WHEN pg_catalog.jsonb_typeof(existing_payment.provider_response -> 'attempt_history') = 'array'
            THEN existing_payment.provider_response -> 'attempt_history'
          ELSE '[]'::jsonb
        END;
        attempt_history := attempt_history || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
            'reference', existing_payment.transaction_reference,
            'provider_status', existing_payment.provider_response ->> 'status',
            'payment_status', existing_payment.status::text,
            'network', existing_payment.payment_method,
            'provider_status_verified', existing_payment.provider_response -> 'provider_status_verified',
            'reconciled_by', existing_payment.provider_response ->> 'reconciled_by',
            'closed_at', existing_payment.updated_at
          ))
        );

        UPDATE public.payments AS p
        SET transaction_reference = NULL,
            status = 'reconciliation_pending'::public.payment_status,
            payment_method = p_network,
            paid_at = NULL,
            provider_response = pg_catalog.jsonb_build_object(
              'provider', 'feexpay',
              'network', p_network,
              'state', 'request_claimed',
              'callback_info', callback_value,
              'attempt_history', attempt_history
            ),
            updated_at = pg_catalog.now()
        WHERE p.id = existing_payment.id
        RETURNING p.* INTO existing_payment;
        IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_RETRY_TARGET_MISSING'; END IF;

        RETURN QUERY SELECT existing_payment.id, existing_payment.status, existing_payment.transaction_reference, existing_payment.amount, TRUE, FALSE;
        RETURN;
      END IF;
    ELSIF existing_payment.status = 'refunded'::public.payment_status THEN
      RAISE EXCEPTION 'PAYMENT_REFUNDED_NOT_RETRYABLE';
    ELSE
      RETURN QUERY SELECT existing_payment.id, 'reconciliation_pending'::public.payment_status, existing_payment.transaction_reference, existing_payment.amount, FALSE, TRUE;
      RETURN;
    END IF;
  END IF;

  IF p_order_id IS NOT NULL AND subject_status NOT IN ('pending', 'payment_pending') THEN
    RAISE EXCEPTION 'ORDER_NOT_PAYABLE';
  END IF;
  IF p_delivery_request_id IS NOT NULL AND subject_status <> 'quoted' THEN
    RAISE EXCEPTION 'DELIVERY_REQUEST_NOT_PAYABLE';
  END IF;

  INSERT INTO public.payments(
    order_id, delivery_request_id, user_id, provider, amount, status, payment_method, provider_response
  ) VALUES (
    p_order_id,
    p_delivery_request_id,
    p_user_id,
    'feexpay',
    expected_amount,
    'reconciliation_pending'::public.payment_status,
    p_network,
    pg_catalog.jsonb_build_object(
      'provider', 'feexpay',
      'network', p_network,
      'state', 'request_claimed',
      'callback_info', callback_value
    )
  )
  RETURNING * INTO existing_payment;

  RETURN QUERY SELECT existing_payment.id, existing_payment.status, existing_payment.transaction_reference, existing_payment.amount, TRUE, FALSE;
END;
$$;

COMMIT;
