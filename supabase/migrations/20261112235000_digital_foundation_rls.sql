begin;

-- Alliance Colis Digital D1
-- Socle strictement additif : aucun objet physique existant n'est modifié.

create table if not exists public.digital_products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 2 and 180),
  description text,
  cover_image_url text,
  category_id uuid references public.categories(id) on delete set null,
  price numeric(12,2) not null check (price > 0),
  file_kind text not null check (file_kind in ('pdf','epub','zip','document','image','archive','other')),
  status text not null default 'draft' check (status in ('draft','pending_review','published','suspended','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint digital_products_owner_shop_unique unique (id, owner_id, shop_id)
);

create index if not exists digital_products_public_idx
  on public.digital_products(status, created_at desc);
create index if not exists digital_products_shop_idx
  on public.digital_products(shop_id, status, created_at desc);

create table if not exists public.digital_product_files (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.digital_products(id) on delete cascade,
  storage_bucket text not null default 'digital-files' check (storage_bucket = 'digital-files'),
  file_path text not null unique,
  original_file_name text not null check (char_length(btrim(original_file_name)) between 1 and 255),
  mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes > 0),
  sha256 text,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  constraint digital_product_files_current_retired_chk
    check ((is_current and retired_at is null) or (not is_current and retired_at is not null))
);
create unique index if not exists digital_product_files_one_current_idx
  on public.digital_product_files(product_id) where is_current;
create index if not exists digital_product_files_product_idx
  on public.digital_product_files(product_id, created_at desc);

create table if not exists public.digital_previews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.digital_products(id) on delete cascade,
  source_file_id uuid not null references public.digital_product_files(id) on delete cascade,
  storage_bucket text not null default 'digital-previews' check (storage_bucket = 'digital-previews'),
  file_path text not null unique,
  page_count smallint not null check (page_count = 2),
  mime_type text not null default 'application/pdf' check (mime_type = 'application/pdf'),
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  constraint digital_previews_current_retired_chk
    check ((is_current and retired_at is null) or (not is_current and retired_at is not null))
);
create unique index if not exists digital_previews_one_current_idx
  on public.digital_previews(product_id) where is_current;

create table if not exists public.digital_product_slugs (
  slug text primary key,
  product_id uuid not null references public.digital_products(id) on delete cascade,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  constraint digital_product_slugs_format_chk
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])?$'),
  constraint digital_product_slugs_retired_chk
    check ((is_current and retired_at is null) or (not is_current and retired_at is not null))
);
create unique index if not exists digital_product_slugs_one_current_idx
  on public.digital_product_slugs(product_id) where is_current;

create table if not exists public.digital_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'pending_payment' check (status in ('pending_payment','payment_processing','paid','delivered','completed','payment_failed','cancelled','refunded','disputed','blocked')),
  subtotal numeric(12,2) not null check (subtotal > 0),
  total_amount numeric(12,2) not null check (total_amount > 0),
  payment_id uuid references public.payments(id) on delete set null,
  paid_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists digital_orders_customer_idx
  on public.digital_orders(customer_id, created_at desc);
create index if not exists digital_orders_status_idx
  on public.digital_orders(status, created_at desc);

create table if not exists public.digital_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.digital_orders(id) on delete cascade,
  product_id uuid not null references public.digital_products(id) on delete restrict,
  shop_id uuid not null references public.shops(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  product_name text not null,
  unit_price numeric(12,2) not null check (unit_price > 0),
  quantity integer not null default 1 check (quantity = 1),
  subtotal numeric(12,2) not null check (subtotal > 0),
  created_at timestamptz not null default now(),
  unique (order_id, product_id)
);
create index if not exists digital_order_items_seller_idx
  on public.digital_order_items(seller_id, created_at desc);

create table if not exists public.digital_purchases (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references public.digital_order_items(id) on delete restrict,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  product_id uuid not null references public.digital_products(id) on delete restrict,
  payment_id uuid references public.payments(id) on delete set null,
  status text not null default 'active' check (status in ('active','revoked','refunded','blocked')),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (order_item_id),
  unique (customer_id, product_id, order_item_id)
);
create index if not exists digital_purchases_customer_idx
  on public.digital_purchases(customer_id, granted_at desc);

create table if not exists public.digital_download_logs (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.digital_purchases(id) on delete restrict,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  product_id uuid not null references public.digital_products(id) on delete restrict,
  file_id uuid not null references public.digital_product_files(id) on delete restrict,
  request_id uuid not null unique,
  created_at timestamptz not null default now()
);
create index if not exists digital_download_logs_customer_idx
  on public.digital_download_logs(customer_id, created_at desc);

create table if not exists public.digital_financial_entries (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references public.digital_order_items(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  gross_amount numeric(12,2) not null check (gross_amount > 0),
  platform_amount numeric(12,2) not null check (platform_amount >= 0),
  seller_amount numeric(12,2) not null check (seller_amount > 0),
  status text not null default 'pending' check (status in ('pending','available','held','refunded','disputed','blocked')),
  available_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_item_id),
  constraint digital_financial_split_chk
    check (platform_amount + seller_amount = gross_amount)
);
create index if not exists digital_financial_entries_seller_idx
  on public.digital_financial_entries(seller_id, status, available_at);

create table if not exists public.digital_payout_schedule (
  id uuid primary key default gen_random_uuid(),
  financial_entry_id uuid not null references public.digital_financial_entries(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  available_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','processing','completed','held','failed')),
  processed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (financial_entry_id)
);

-- Buckets privés séparés : l’aperçu et le fichier complet ne doivent jamais partager
-- les buckets publics products/shops.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('digital-files', 'digital-files', false, 52428800, array['application/pdf','application/epub+zip','application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','image/jpeg','image/png','image/webp']),
  ('digital-previews', 'digital-previews', false, 10485760, array['application/pdf'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

alter table public.digital_products enable row level security;
alter table public.digital_product_files enable row level security;
alter table public.digital_previews enable row level security;
alter table public.digital_product_slugs enable row level security;
alter table public.digital_orders enable row level security;
alter table public.digital_order_items enable row level security;
alter table public.digital_purchases enable row level security;
alter table public.digital_download_logs enable row level security;
alter table public.digital_financial_entries enable row level security;
alter table public.digital_payout_schedule enable row level security;

revoke all on table public.digital_products, public.digital_product_files, public.digital_previews,
  public.digital_product_slugs, public.digital_orders, public.digital_order_items,
  public.digital_purchases, public.digital_download_logs, public.digital_financial_entries,
  public.digital_payout_schedule from anon, authenticated;
grant select on public.digital_products, public.digital_previews to anon;
grant select on public.digital_products, public.digital_previews to authenticated;
grant select, insert, update on public.digital_products to authenticated;
grant select on public.digital_product_files, public.digital_product_slugs to authenticated;
grant select on public.digital_orders, public.digital_order_items, public.digital_purchases,
  public.digital_download_logs, public.digital_financial_entries, public.digital_payout_schedule to authenticated;

create policy digital_products_public_published
  on public.digital_products for select to anon, authenticated
  using (status = 'published');
create policy digital_products_owner_select
  on public.digital_products for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin_user());
create policy digital_products_owner_insert
  on public.digital_products for insert to authenticated
  with check (
    owner_id = (select auth.uid())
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
  using (owner_id = (select auth.uid()) or public.is_admin_user())
  with check (owner_id = (select auth.uid()) or public.is_admin_user());

create policy digital_previews_public_current
  on public.digital_previews for select to anon, authenticated
  using (is_current and exists (select 1 from public.digital_products p where p.id = product_id and p.status = 'published'));
create policy digital_previews_owner_admin_select
  on public.digital_previews for select to authenticated
  using (exists (select 1 from public.digital_products p where p.id = product_id and (p.owner_id = (select auth.uid()) or public.is_admin_user())));

create policy digital_product_files_owner_admin_select
  on public.digital_product_files for select to authenticated
  using (exists (select 1 from public.digital_products p where p.id = product_id and (p.owner_id = (select auth.uid()) or public.is_admin_user())));

create policy digital_product_slugs_owner_admin_select
  on public.digital_product_slugs for select to authenticated
  using (exists (select 1 from public.digital_products p where p.id = product_id and (p.owner_id = (select auth.uid()) or public.is_admin_user())));

create policy digital_orders_customer_admin_select
  on public.digital_orders for select to authenticated
  using (customer_id = (select auth.uid()) or public.is_admin_user());
create policy digital_order_items_customer_seller_admin_select
  on public.digital_order_items for select to authenticated
  using (
    exists (select 1 from public.digital_orders o where o.id = order_id and o.customer_id = (select auth.uid()))
    or seller_id = (select auth.uid())
    or public.is_admin_user()
  );
create policy digital_purchases_customer_admin_select
  on public.digital_purchases for select to authenticated
  using (customer_id = (select auth.uid()) or public.is_admin_user());
create policy digital_download_logs_customer_admin_select
  on public.digital_download_logs for select to authenticated
  using (customer_id = (select auth.uid()) or public.is_admin_user());
create policy digital_financial_entries_seller_admin_select
  on public.digital_financial_entries for select to authenticated
  using (seller_id = (select auth.uid()) or public.is_admin_user());
create policy digital_payout_schedule_seller_admin_select
  on public.digital_payout_schedule for select to authenticated
  using (seller_id = (select auth.uid()) or public.is_admin_user());

-- Aucun accès direct aux fichiers privés via l’API Storage. Les Edge Functions
-- utiliseront le rôle service après validation d’un droit d’achat. Les droits
-- de table Storage existants ne sont pas révoqués globalement afin de ne pas
-- modifier les buckets physiques déjà en production.
create policy digital_files_no_direct_anon_access
  on storage.objects for select to anon, authenticated
  using (false);
create policy digital_files_no_direct_client_insert
  on storage.objects for insert to anon, authenticated
  with check (false);
create policy digital_files_no_direct_client_update
  on storage.objects for update to anon, authenticated
  using (false) with check (false);
create policy digital_files_no_direct_client_delete
  on storage.objects for delete to anon, authenticated
  using (false);

commit;
