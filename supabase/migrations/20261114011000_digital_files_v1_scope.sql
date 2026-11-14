BEGIN;

ALTER TABLE public.digital_products
  ADD COLUMN IF NOT EXISTS promotional_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS is_free boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS post_purchase_instructions text;

ALTER TABLE public.digital_products DROP CONSTRAINT IF EXISTS digital_products_price_check;
ALTER TABLE public.digital_products DROP CONSTRAINT IF EXISTS digital_products_promotional_price_check;
ALTER TABLE public.digital_products
  ADD CONSTRAINT digital_products_price_check CHECK (price >= 0),
  ADD CONSTRAINT digital_products_promotional_price_check CHECK (
    promotional_price IS NULL OR (promotional_price >= 0 AND promotional_price <= price)
  );

ALTER TABLE public.digital_products DROP CONSTRAINT IF EXISTS digital_products_status_check;
ALTER TABLE public.digital_products
  ADD CONSTRAINT digital_products_status_check CHECK (
    status = ANY (ARRAY['draft','pending_review','published','hidden','rejected','suspended','archived'])
  );

ALTER TABLE public.digital_product_files
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

DROP INDEX IF EXISTS public.digital_product_files_one_current_idx;
CREATE INDEX IF NOT EXISTS digital_product_files_current_order_idx
  ON public.digital_product_files(product_id, is_current, sort_order, created_at);

CREATE TABLE IF NOT EXISTS public.digital_purchase_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.digital_purchases(id) ON DELETE RESTRICT,
  file_id uuid NOT NULL REFERENCES public.digital_product_files(id) ON DELETE RESTRICT,
  original_file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  file_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (purchase_id, file_id)
);
CREATE INDEX IF NOT EXISTS digital_purchase_files_purchase_idx
  ON public.digital_purchase_files(purchase_id, created_at);
ALTER TABLE public.digital_purchase_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.digital_purchase_files FROM anon, authenticated;
GRANT SELECT ON public.digital_purchase_files TO authenticated;
CREATE POLICY digital_purchase_files_customer_admin_select
  ON public.digital_purchase_files FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.digital_purchases p
      WHERE p.id = purchase_id
        AND (p.customer_id = (SELECT auth.uid()) OR public.is_admin_user())
    )
  );
GRANT ALL PRIVILEGES ON TABLE public.digital_purchase_files TO service_role;

COMMIT;
