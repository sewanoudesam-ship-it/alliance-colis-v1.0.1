-- Alliance Colis production fix: seller product draft creation.
-- A seller may save a draft while the shop is pending; publication remains
-- impossible until the shop is approved and the product is reviewed.
BEGIN;

REVOKE INSERT ON TABLE public.products FROM authenticated;
GRANT INSERT ON TABLE public.products TO authenticated;

DROP POLICY IF EXISTS seller_manage_products ON public.products;

CREATE POLICY seller_insert_product_draft
ON public.products
FOR INSERT
TO authenticated
WITH CHECK (
  status = 'draft'::public.product_status
  AND EXISTS (
    SELECT 1
    FROM public.shops s
    JOIN public.profiles p ON p.id = s.owner_id
    WHERE s.id = shop_id
      AND s.owner_id = auth.uid()
      AND 'seller'::public.user_role = ANY (p.roles)
  )
);

CREATE POLICY seller_select_own_products
ON public.products
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.shops s
    WHERE s.id = products.shop_id
      AND s.owner_id = auth.uid()
  )
);

CREATE POLICY seller_update_own_draft_products
ON public.products
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.shops s
    WHERE s.id = products.shop_id
      AND s.owner_id = auth.uid()
  )
)
WITH CHECK (
  (
    status = 'draft'::public.product_status
    OR (
      status = 'pending'::public.product_status
      AND EXISTS (
        SELECT 1
        FROM public.shops s_pending
        WHERE s_pending.id = products.shop_id
          AND s_pending.owner_id = auth.uid()
          AND s_pending.status = 'approved'::public.shop_status
      )
    )
  )
  AND EXISTS (
    SELECT 1
    FROM public.shops s
    WHERE s.id = products.shop_id
      AND s.owner_id = auth.uid()
  )
);

CREATE OR REPLACE FUNCTION public.check_product_shop_owner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status = 'draft'::public.product_status THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.shops s
      JOIN public.profiles p ON p.id = s.owner_id
      WHERE s.id = NEW.shop_id
        AND s.owner_id = auth.uid()
        AND 'seller'::public.user_role = ANY (p.roles)
        AND s.status IN ('pending'::public.shop_status, 'approved'::public.shop_status)
    ) THEN
      RAISE EXCEPTION 'seller ownership is required to save a product draft';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM public.shops s
    JOIN public.profiles p ON p.id = s.owner_id
    WHERE s.id = NEW.shop_id
      AND 'seller'::public.user_role = ANY (p.roles)
      AND s.status = 'approved'::public.shop_status
  ) THEN
    RAISE EXCEPTION 'La boutique doit être validée avant de publier des produits';
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
