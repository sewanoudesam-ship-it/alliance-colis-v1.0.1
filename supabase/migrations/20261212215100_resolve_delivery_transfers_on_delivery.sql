BEGIN;

-- La clôture suit le statut métier de la livraison, quel que soit le chemin
-- qui l’a menée à delivered (QR, code manuel ou autre processus client).
CREATE OR REPLACE FUNCTION public.resolve_confirmed_delivery_transfers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.status::text <> 'delivered' OR OLD.status::text = 'delivered' THEN
    RETURN NEW;
  END IF;

  WITH resolved_transfers AS (
    UPDATE public.delivery_transfer_requests AS r
    SET status = 'completed',
        completed_at = COALESCE(r.completed_at, NEW.delivered_at, NEW.updated_at, clock_timestamp())
    WHERE r.delivery_id = NEW.id
      AND r.status = 'confirmed'
    RETURNING r.id, r.delivery_id, r.replacement_courier_id, r.completed_at
  )
  INSERT INTO public.delivery_transfer_events(
    transfer_id, delivery_id, event_type, actor_id, actor_role, details
  )
  SELECT id, delivery_id, 'delivery_completed_after_customer_receipt', NULL, 'system',
    jsonb_build_object(
      'delivery_status', 'delivered',
      'replacement_courier_id', replacement_courier_id,
      'completed_at', completed_at
    )
  FROM resolved_transfers;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS deliveries_resolve_confirmed_transfers ON public.deliveries;
CREATE TRIGGER deliveries_resolve_confirmed_transfers
AFTER UPDATE OF status ON public.deliveries
FOR EACH ROW
EXECUTE FUNCTION public.resolve_confirmed_delivery_transfers();

-- Reprise limitée : uniquement les transferts encore confirmés dont la livraison
-- est déjà delivered. Les événements ne sont ajoutés que pour les lignes changées.
WITH resolved_transfers AS (
  UPDATE public.delivery_transfer_requests AS r
  SET status = 'completed',
      completed_at = COALESCE(r.completed_at, d.delivered_at, d.updated_at, clock_timestamp())
  FROM public.deliveries AS d
  WHERE r.delivery_id = d.id
    AND r.status = 'confirmed'
    AND d.status::text = 'delivered'
  RETURNING r.id, r.delivery_id, r.replacement_courier_id, r.completed_at
)
INSERT INTO public.delivery_transfer_events(
  transfer_id, delivery_id, event_type, actor_id, actor_role, details
)
SELECT id, delivery_id, 'delivery_completed_after_customer_receipt', NULL, 'system',
  jsonb_build_object(
    'delivery_status', 'delivered',
    'replacement_courier_id', replacement_courier_id,
    'completed_at', completed_at,
    'source', 'historical_backfill'
  )
FROM resolved_transfers;

COMMIT;
