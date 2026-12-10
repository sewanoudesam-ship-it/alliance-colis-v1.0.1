-- Réparer la fiche digitale complète restée en brouillon avant le correctif.
BEGIN;

WITH candidate AS (
  SELECT p.id, p.status
  FROM public.digital_products p
  WHERE p.id = '850b0fa4-2441-463a-a409-d5fd239ab9a1'
    AND p.status = 'draft'
    AND EXISTS (
      SELECT 1 FROM public.digital_product_files f
      WHERE f.product_id = p.id AND f.is_current IS TRUE
    )
), moved AS (
  UPDATE public.digital_products p
  SET status = 'pending_review', updated_at = pg_catalog.now()
  FROM candidate c
  WHERE p.id = c.id
  RETURNING p.id, c.status AS previous_status
)
INSERT INTO public.digital_product_status_audit(
  product_id, actor_id, previous_status, new_status, reason
)
SELECT m.id,
       '507264ee-a024-4400-9ec2-3253fe12aaf9'::uuid,
       m.previous_status,
       'pending_review',
       'Remise en revue administrative après correction du workflow de modification vendeur.'
FROM moved m;

COMMIT;
