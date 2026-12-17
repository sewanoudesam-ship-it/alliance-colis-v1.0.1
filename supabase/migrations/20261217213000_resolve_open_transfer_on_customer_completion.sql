BEGIN;

-- Règle métier : lorsqu'un transfert a un remplaçant désigné, le remplaçant
-- reçoit 100 % de la part coursier de la livraison. La commission Alliance
-- reste inchangée. La contrainte d'idempotence du règlement empêche tout doublon.
UPDATE public.delivery_transfer_compensation_rules
SET initial_courier_share = 0.00,
    replacement_courier_share = 100.00,
    is_active = true,
    changed_at = now()
WHERE rule_code = 'equal_split_until_finance_policy';

CREATE OR REPLACE FUNCTION public.resolve_open_delivery_transfers_before_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_transfer record;
BEGIN
  IF NOT (
    (NEW.status::text = 'delivered' OR NEW.completed IS TRUE)
    AND NOT (OLD.status::text = 'delivered' OR OLD.completed IS TRUE)
  ) THEN
    RETURN NEW;
  END IF;

  -- Le dernier transfert ouvert est verrouillé avec la livraison. Si un
  -- remplaçant est désigné, il devient le bénéficiaire de la course avant
  -- l'exécution du trigger financier delivery_income_distribution.
  SELECT r.id, r.delivery_id, r.current_courier_id, r.replacement_courier_id
    INTO v_transfer
  FROM public.delivery_transfer_requests AS r
  WHERE r.delivery_id = NEW.id
    AND r.status IN ('pending_review', 'approved_searching', 'awaiting_acceptance', 'designated_waiting_handoff', 'confirmed')
  ORDER BY r.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_transfer.id IS NOT NULL AND v_transfer.replacement_courier_id IS NOT NULL THEN
    NEW.courier_id := v_transfer.replacement_courier_id;
  END IF;

  IF v_transfer.id IS NOT NULL THEN
    UPDATE public.delivery_transfer_requests AS r
    SET status = 'completed',
        completed_at = COALESCE(r.completed_at, NEW.delivered_at, NEW.updated_at, now())
    WHERE r.delivery_id = NEW.id
      AND r.status IN ('pending_review', 'approved_searching', 'awaiting_acceptance', 'designated_waiting_handoff', 'confirmed');

    INSERT INTO public.delivery_transfer_events(
      transfer_id, delivery_id, event_type, actor_id, actor_role, details
    )
    SELECT r.id, r.delivery_id, 'delivery_completed_after_customer_receipt', NULL, 'system',
      jsonb_build_object(
        'delivery_status', NEW.status::text,
        'replacement_courier_id', r.replacement_courier_id,
        'replacement_share_percent', CASE WHEN r.replacement_courier_id IS NULL THEN 0 ELSE 100 END,
        'completed_at', COALESCE(r.completed_at, NEW.delivered_at, NEW.updated_at, now())
      )
    FROM public.delivery_transfer_requests AS r
    WHERE r.delivery_id = NEW.id
      AND r.status = 'completed'
      AND r.completed_at >= COALESCE(NEW.delivered_at, NEW.updated_at, now()) - interval '1 second';
  END IF;

  -- Les deux acteurs sont libérés seulement s'ils n'ont aucune autre mission
  -- active. Le coursier reste offline s'il était offline.
  UPDATE public.courier_presence AS cp
  SET is_available = cp.is_online AND NOT EXISTS (
        SELECT 1
        FROM public.deliveries AS d
        WHERE d.courier_id = cp.courier_id
          AND d.id <> NEW.id
          AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
      ),
      updated_at = now()
  WHERE v_transfer.id IS NOT NULL
    AND cp.courier_id IN (v_transfer.current_courier_id, v_transfer.replacement_courier_id);

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS deliveries_resolve_confirmed_transfers ON public.deliveries;
DROP TRIGGER IF EXISTS a_resolve_open_transfer_before_completion ON public.deliveries;
CREATE TRIGGER a_resolve_open_transfer_before_completion
BEFORE UPDATE OF status, completed, confirmed_at ON public.deliveries
FOR EACH ROW
EXECUTE FUNCTION public.resolve_open_delivery_transfers_before_completion();

-- Reprise idempotente des transferts encore ouverts sur des livraisons déjà
-- clôturées : on ferme l'activité et on libère les acteurs, sans modifier les
-- règlements historiques déjà créés.
WITH resolved AS (
  UPDATE public.delivery_transfer_requests AS r
  SET status = 'completed',
      completed_at = COALESCE(r.completed_at, d.delivered_at, d.updated_at, now())
  FROM public.deliveries AS d
  WHERE r.delivery_id = d.id
    AND r.status IN ('pending_review', 'approved_searching', 'awaiting_acceptance', 'designated_waiting_handoff', 'confirmed')
    AND (d.status::text = 'delivered' OR d.completed IS TRUE)
  RETURNING r.id, r.delivery_id, r.current_courier_id, r.replacement_courier_id, r.completed_at
), events AS (
  INSERT INTO public.delivery_transfer_events(
    transfer_id, delivery_id, event_type, actor_id, actor_role, details
  )
  SELECT id, delivery_id, 'delivery_completed_after_customer_receipt', NULL, 'system',
    jsonb_build_object('source', 'historical_backfill', 'replacement_courier_id', replacement_courier_id)
  FROM resolved
  RETURNING transfer_id, delivery_id
)
UPDATE public.courier_presence AS cp
SET is_available = cp.is_online AND NOT EXISTS (
      SELECT 1
      FROM public.deliveries AS d
      WHERE d.courier_id = cp.courier_id
        AND d.status::text IN ('assigned', 'accepted', 'picked_up', 'in_progress')
    ),
    updated_at = now()
WHERE cp.courier_id IN (
  SELECT r.current_courier_id
  FROM public.delivery_transfer_requests AS r
  JOIN events AS e ON e.transfer_id = r.id
  UNION
  SELECT r.replacement_courier_id
  FROM public.delivery_transfer_requests AS r
  JOIN events AS e ON e.transfer_id = r.id
  WHERE r.replacement_courier_id IS NOT NULL
);

COMMIT;
