-- Align existing L2/L3 request statuses with their authoritative delivery status.
UPDATE public.delivery_requests dr
SET status = d.status::text,
    updated_at = pg_catalog.now()
FROM public.deliveries d
WHERE d.delivery_request_id = dr.id
  AND dr.status IS DISTINCT FROM d.status::text;
