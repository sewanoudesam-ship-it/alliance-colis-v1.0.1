begin;

-- Vague 4 Digital : workflow administrateur auditable et additive.
alter table public.digital_products drop constraint if exists digital_products_status_check;
alter table public.digital_products
  add constraint digital_products_status_check
  check (status in ('draft','pending_review','published','rejected','suspended','archived'));

create table if not exists public.digital_product_status_audit (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.digital_products(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  previous_status text not null,
  new_status text not null,
  reason text,
  created_at timestamptz not null default now(),
  constraint digital_product_status_audit_reason_chk
    check (char_length(coalesce(reason, '')) <= 2000),
  constraint digital_product_status_audit_status_chk
    check (previous_status in ('draft','pending_review','published','rejected','suspended','archived') and new_status in ('draft','pending_review','published','rejected','suspended','archived'))
);
create index if not exists digital_product_status_audit_product_idx
  on public.digital_product_status_audit(product_id, created_at desc);
create index if not exists digital_product_status_audit_actor_idx
  on public.digital_product_status_audit(actor_id, created_at desc);

alter table public.digital_product_status_audit enable row level security;
revoke all on table public.digital_product_status_audit from anon, authenticated;
-- Les décisions et l’historique sont lus par l’Edge Function après contrôle admin.

drop policy if exists digital_products_owner_update on public.digital_products;
create policy digital_products_owner_update
  on public.digital_products for update to authenticated
  using (
    (owner_id = (select auth.uid()) and status in ('draft', 'pending_review', 'rejected'))
    or public.is_admin_user()
  )
  with check (
    (owner_id = (select auth.uid()) and status in ('draft', 'pending_review', 'rejected'))
    or public.is_admin_user()
  );

commit;
