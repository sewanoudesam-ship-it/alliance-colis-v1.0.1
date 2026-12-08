-- Alliance Colis: controlled stale payout recovery.
-- Refund only attempts that never reached the provider-call boundary.
-- Provider-call attempts remain in reconciliation_pending and are never auto-refunded.

ALTER TABLE public.feexpay_payout_attempts
  ADD COLUMN IF NOT EXISTS provider_call_started_at timestamptz;

CREATE INDEX IF NOT EXISTS feexpay_payout_attempts_stale_refund_idx
  ON public.feexpay_payout_attempts (created_at)
  WHERE status = 'processing'
    AND provider_reference IS NULL
    AND provider_call_started_at IS NULL;

CREATE OR REPLACE FUNCTION public.mark_feexpay_provider_call_started(
  p_attempt_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_updated_count integer := 0;
BEGIN
  UPDATE public.feexpay_payout_attempts
  SET provider_call_started_at = now(), updated_at = now()
  WHERE id = p_attempt_id
    AND status = 'processing'
    AND provider_reference IS NULL
    AND provider_call_started_at IS NULL;

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  RETURN v_updated_count = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_feexpay_provider_call_started(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_feexpay_provider_call_started(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.process_stale_feexpay_payout_refunds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_attempt public.feexpay_payout_attempts%rowtype;
  v_request public.wallet_withdrawal_requests%rowtype;
  v_count integer := 0;
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role', true), '') NOT IN ('service_role', '') THEN
    RAISE EXCEPTION 'worker_role_required';
  END IF;

  FOR v_attempt IN
    SELECT a.*
    FROM public.feexpay_payout_attempts a
    JOIN public.wallet_withdrawal_requests r
      ON r.id = a.withdrawal_request_id
    WHERE a.status = 'processing'
      AND a.provider_reference IS NULL
      AND a.provider_call_started_at IS NULL
      AND a.created_at <= now() - interval '5 minutes'
      AND r.status = 'processing'
    ORDER BY a.created_at
    FOR UPDATE OF a SKIP LOCKED
  LOOP
    BEGIN
      SELECT * INTO v_request
      FROM public.wallet_withdrawal_requests
      WHERE id = v_attempt.withdrawal_request_id
      FOR UPDATE;

      IF NOT FOUND OR v_request.status <> 'processing' THEN
        CONTINUE;
      END IF;

      UPDATE public.feexpay_payout_attempts
      SET status = 'failed',
          last_error = 'automatic_local_timeout_refund',
          provider_response = jsonb_build_object(
            'recovery', 'automatic_local_timeout_refund',
            'provider_call_started_at', provider_call_started_at,
            'provider_reference', provider_reference
          ),
          processed_at = now(),
          updated_at = now()
      WHERE id = v_attempt.id
        AND status = 'processing'
        AND provider_reference IS NULL
        AND provider_call_started_at IS NULL;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM public.wallet_transactions wt
        WHERE wt.wallet_id = v_request.wallet_id
          AND wt.reference_id = v_request.id
          AND wt.type = 'credit'
      ) THEN
        PERFORM public.credit_wallet(
          v_request.wallet_id,
          v_request.amount,
          'Remboursement automatique payout local non envoyé à FeexPay',
          v_request.id
        );
      END IF;

      UPDATE public.wallet_withdrawal_requests
      SET status = 'failed',
          rejection_reason = 'automatic_local_timeout_refund',
          processed_at = now(),
          updated_at = now()
      WHERE id = v_request.id
        AND status = 'processing';

      INSERT INTO public.wallet_withdrawal_audit(
        request_id, admin_id, actor_type, from_status, to_status,
        reason, provider_reference
      ) VALUES (
        v_request.id, NULL, 'system', v_request.status, 'failed',
        'automatic_local_timeout_refund_after_5_minutes_no_provider_call', NULL
      );

      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'stale payout refund failed for attempt %: %', v_attempt.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.process_stale_feexpay_payout_refunds()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stale_feexpay_payout_refunds()
  TO service_role;

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'alliance-process-stale-feexpay-payout-refunds'
  LIMIT 1;

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'alliance-process-stale-feexpay-payout-refunds',
    '* * * * *',
    $cron$SELECT public.process_stale_feexpay_payout_refunds();$cron$
  );
END;
$$;
