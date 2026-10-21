-- Alliance Colis V1 — P0.1 historique canonique et rapprochement Payin.
-- Additif : aucun montant, statut métier ou wallet existant n'est modifié.
-- Le checkout courant écrit dans public.payments, pas dans payment_transactions.
BEGIN;

CREATE TABLE IF NOT EXISTS public.payment_event_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id),
  old_status text,
  new_status text NOT NULL,
  source text NOT NULL CHECK (source IN ('payment_insert', 'payment_status_transition', 'backfill_current_state')),
  provider text,
  provider_reference text,
  amount numeric,
  actor_type text NOT NULL DEFAULT 'system',
  actor_id uuid REFERENCES public.profiles(id),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  event_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_event_history_payment_idx
  ON public.payment_event_history(payment_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_event_history_status_idx
  ON public.payment_event_history(new_status, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_event_history_reference_idx
  ON public.payment_event_history(provider_reference)
  WHERE provider_reference IS NOT NULL;

ALTER TABLE public.payment_event_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_event_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payment_event_history TO service_role;

CREATE OR REPLACE FUNCTION public.record_payment_canonical_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old_status text := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status::text END;
  v_new_status text := NEW.status::text;
  v_source text := CASE WHEN TG_OP = 'INSERT' THEN 'payment_insert' ELSE 'payment_status_transition' END;
  v_event_key text;
  v_actor uuid := auth.uid();
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  v_event_key := pg_catalog.format(
    'payment:%s:%s:%s:%s',
    NEW.id,
    COALESCE(v_old_status, 'NULL'),
    v_new_status,
    COALESCE(NEW.updated_at, NEW.created_at, pg_catalog.now())
  );

  INSERT INTO public.payment_event_history(
    payment_id, old_status, new_status, source, provider,
    provider_reference, amount, actor_type, actor_id, metadata,
    event_key, created_at
  ) VALUES (
    NEW.id,
    v_old_status,
    v_new_status,
    v_source,
    NEW.provider,
    NEW.transaction_reference,
    NEW.amount,
    CASE WHEN v_actor IS NULL THEN 'system' ELSE 'authenticated' END,
    v_actor,
    COALESCE(NEW.provider_response, '{}'::jsonb),
    v_event_key,
    COALESCE(NEW.updated_at, NEW.created_at, pg_catalog.now())
  )
  ON CONFLICT (event_key) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_canonical_history_trigger ON public.payments;
CREATE TRIGGER payment_canonical_history_trigger
AFTER INSERT OR UPDATE OF status ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.record_payment_canonical_history();

REVOKE ALL ON FUNCTION public.record_payment_canonical_history() FROM PUBLIC, anon, authenticated;

-- Backfill contrôlé de l'état courant uniquement. Il ne réécrit aucun paiement.
INSERT INTO public.payment_event_history(
  payment_id, old_status, new_status, source, provider,
  provider_reference, amount, actor_type, metadata, event_key, created_at
)
SELECT
  p.id,
  NULL,
  p.status::text,
  'backfill_current_state',
  p.provider,
  p.transaction_reference,
  p.amount,
  'system',
  COALESCE(p.provider_response, '{}'::jsonb),
  pg_catalog.format('backfill-current:%s', p.id),
  COALESCE(p.created_at, pg_catalog.now())
FROM public.payments AS p
WHERE NOT EXISTS (
  SELECT 1
  FROM public.payment_event_history AS h
  WHERE h.event_key = pg_catalog.format('backfill-current:%s', p.id)
);

CREATE OR REPLACE FUNCTION public.admin_payment_reconciliation(
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  payment_id uuid,
  order_id uuid,
  delivery_request_id uuid,
  provider text,
  transaction_reference text,
  amount numeric,
  local_status text,
  paid_at timestamptz,
  history_count bigint,
  webhook_count bigint,
  last_history_at timestamptz,
  last_webhook_at timestamptz,
  reconciliation_state text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_from timestamptz := COALESCE(p_from, pg_catalog.now() - interval '30 days');
  v_to timestamptz := COALESCE(p_to, pg_catalog.now());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF v_from > v_to THEN
    RAISE EXCEPTION 'invalid_period';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.order_id,
    p.delivery_request_id,
    p.provider,
    p.transaction_reference,
    p.amount,
    p.status::text,
    p.paid_at,
    COALESCE(h.history_count, 0)::bigint,
    COALESCE(w.webhook_count, 0)::bigint,
    h.last_history_at,
    w.last_webhook_at,
    CASE
      WHEN p.status::text IN ('paid', 'failed', 'cancelled', 'refunded')
           AND COALESCE(h.history_count, 0) > 0 THEN 'tracked'
      WHEN p.status::text IN ('pending', 'processing', 'reconciliation_pending') THEN 'pending_review'
      ELSE 'needs_review'
    END
  FROM public.payments AS p
  LEFT JOIN LATERAL (
    SELECT count(*)::bigint AS history_count, max(e.created_at) AS last_history_at
    FROM public.payment_event_history AS e
    WHERE e.payment_id = p.id
  ) AS h ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::bigint AS webhook_count, max(pw.created_at) AS last_webhook_at
    FROM public.payment_webhooks AS pw
    WHERE pw.transaction_reference = p.transaction_reference
  ) AS w ON true
  WHERE p.created_at >= v_from
    AND p.created_at <= v_to
  ORDER BY p.created_at DESC, p.id
  LIMIT v_limit OFFSET v_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_payment_reconciliation(timestamptz, timestamptz, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_payment_reconciliation(timestamptz, timestamptz, integer, integer)
  TO authenticated;

COMMIT;
