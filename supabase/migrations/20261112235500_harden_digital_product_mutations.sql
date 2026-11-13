begin;

-- D1 corrective hardening: un vendeur ne peut jamais publier directement
-- un produit numérique depuis une mutation PostgREST. La publication sera
-- faite par une RPC/Edge Function dédiée et auditée dans une vague suivante.
drop policy if exists digital_products_owner_insert on public.digital_products;
drop policy if exists digital_products_owner_update on public.digital_products;

create policy digital_products_owner_insert
  on public.digital_products for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and status = 'draft'
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.is_active is true
        and 'seller'::user_role = any(p.roles)
    )
    and exists (
      select 1 from public.shops s
      where s.id = digital_products.shop_id
        and s.owner_id = (select auth.uid())
        and s.status in ('pending'::shop_status, 'approved'::shop_status)
    )
  );

create policy digital_products_owner_update
  on public.digital_products for update to authenticated
  using (
    (owner_id = (select auth.uid()) and status in ('draft', 'pending_review'))
    or public.is_admin_user()
  )
  with check (
    (owner_id = (select auth.uid()) and status in ('draft', 'pending_review'))
    or public.is_admin_user()
  );

commit;
