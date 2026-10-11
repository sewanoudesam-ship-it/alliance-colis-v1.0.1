-- Réservation atomique de la file email KYC, indépendante du cache REST.

CREATE OR REPLACE FUNCTION public.claim_pending_kyc_email_logs(p_limit integer DEFAULT 10)
RETURNS SETOF public.notification_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT id
    FROM public.notification_logs
    WHERE channel = 'email'
      AND status = 'pending'
      AND next_attempt_at <= now()
      AND (locked_at IS NULL OR locked_at < now() - interval '10 minutes')
    ORDER BY created_at ASC
    LIMIT GREATEST(1, LEAST(p_limit, 50))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.notification_logs logs
  SET locked_at = now(), attempt_count = logs.attempt_count + 1
  FROM candidates
  WHERE logs.id = candidates.id
  RETURNING logs.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pending_kyc_email_logs(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_kyc_email_logs(integer) TO service_role;
