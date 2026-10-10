-- Alliance Colis: restore the missing SQL privileges for authenticated cart users.
-- RLS remains owner-scoped; anon/public receive no table privileges.
BEGIN;

REVOKE ALL ON TABLE public.carts, public.cart_items FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.carts, public.cart_items TO authenticated;

DROP POLICY IF EXISTS user_cart_access ON public.carts;
CREATE POLICY user_cart_access
ON public.carts
FOR ALL
TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS user_cart_items_access ON public.cart_items;
CREATE POLICY user_cart_items_access
ON public.cart_items
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.carts c
    WHERE c.id = cart_items.cart_id
      AND c.user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.carts c
    WHERE c.id = cart_items.cart_id
      AND c.user_id = auth.uid()
  )
);

COMMIT;
