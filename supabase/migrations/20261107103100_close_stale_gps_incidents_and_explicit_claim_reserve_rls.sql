-- Alliance Colis — P0 correction
-- Close only historical GPS incidents attached to already completed deliveries.
-- Preserve one existing non-open incident when a duplicate open alert exists.
-- Add an explicit deny policy for the currently empty internal reserve table.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'claim_shop_reserves'
      AND policyname = 'claim_shop_reserves_no_public_access'
  ) THEN
    CREATE POLICY claim_shop_reserves_no_public_access
      ON public.claim_shop_reserves
      FOR ALL
      TO anon, authenticated
      USING (false)
      WITH CHECK (false);
  END IF;
END
$$;

-- A prior resolved/ignored incident is the canonical audit record. Remove only
-- a redundant open copy for the same delivery and code, and only after the
-- delivery itself is already delivered and completed.
DELETE FROM public.delivery_incidents AS i
USING public.deliveries AS d
WHERE d.id = i.delivery_id
  AND i.status = 'open'
  AND i.code = 'courier_position_invalid'
  AND d.status = 'delivered'
  AND d.completed = true
  AND EXISTS (
    SELECT 1
    FROM public.delivery_incidents AS prior
    WHERE prior.delivery_id = i.delivery_id
      AND prior.code = i.code
      AND prior.status <> 'open'
  );

UPDATE public.delivery_incidents AS i
SET status = 'ignored_with_reason',
    resolved_at = now(),
    resolved_by = (
      SELECT p.id
      FROM public.profiles AS p
      WHERE p.is_active = true
        AND 'admin' = ANY (p.roles)
      ORDER BY p.created_at ASC, p.id ASC
      LIMIT 1
    ),
    resolution_note = 'Alerte GPS historique clôturée automatiquement : la livraison était déjà delivered et completed=true. Aucun impact sur le parcours ou le règlement. La précision GPS observée était insuffisante ou la présence n’était plus active.'
FROM public.deliveries AS d
WHERE d.id = i.delivery_id
  AND i.status = 'open'
  AND i.code = 'courier_position_invalid'
  AND d.status = 'delivered'
  AND d.completed = true
  AND EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.is_active = true
      AND 'admin' = ANY (p.roles)
  );
