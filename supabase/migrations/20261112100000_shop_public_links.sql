begin;

create table if not exists public.shop_public_slugs (
  slug text primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  constraint shop_public_slugs_format_chk
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$'),
  constraint shop_public_slugs_retired_consistency_chk
    check ((is_current and retired_at is null) or (not is_current and retired_at is not null))
);

create unique index if not exists shop_public_slugs_one_current_per_shop
  on public.shop_public_slugs(shop_id)
  where is_current;

create index if not exists shop_public_slugs_shop_id_idx
  on public.shop_public_slugs(shop_id);

create table if not exists public.shop_reserved_slugs (
  slug text primary key,
  reason text not null,
  created_at timestamptz not null default now(),
  constraint shop_reserved_slugs_format_chk
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$')
);

insert into public.shop_reserved_slugs (slug, reason)
values
  ('admin', 'system route'),
  ('api', 'system route'),
  ('auth', 'authentication route'),
  ('boutique', 'storefront route'),
  ('boutiques', 'storefront route'),
  ('checkout', 'checkout route'),
  ('commandes', 'orders route'),
  ('connexion', 'authentication route'),
  ('course', 'delivery route'),
  ('dashboard', 'professional route'),
  ('livraison', 'delivery route'),
  ('login', 'authentication route'),
  ('marketplace', 'catalog route'),
  ('paiement', 'payment route'),
  ('panier', 'cart route'),
  ('produits', 'catalog route'),
  ('profil', 'profile route'),
  ('reset-password', 'authentication route'),
  ('seller', 'professional route'),
  ('support', 'support route'),
  ('tracking', 'tracking route'),
  ('wallet', 'wallet route'),
  ('www', 'system host')
on conflict (slug) do nothing;

alter table public.shop_public_slugs enable row level security;
alter table public.shop_reserved_slugs enable row level security;

revoke all on table public.shop_public_slugs from public, anon, authenticated;
revoke all on table public.shop_reserved_slugs from public, anon, authenticated;

create or replace function public.check_shop_public_slug(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(trim(coalesce(p_slug, '')));
  v_available boolean;
  v_reason text := null;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_active is true
      and ('seller'::user_role = any(p.roles) or 'admin'::user_role = any(p.roles))
  ) then
    raise exception 'seller_or_admin_required';
  end if;

  if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$' then
    return jsonb_build_object('available', false, 'normalized_slug', v_slug, 'reason', 'invalid_format');
  end if;

  if exists (select 1 from public.shop_reserved_slugs r where r.slug = v_slug) then
    return jsonb_build_object('available', false, 'normalized_slug', v_slug, 'reason', 'reserved');
  end if;

  v_available := not exists (select 1 from public.shop_public_slugs s where s.slug = v_slug);
  if not v_available then
    v_reason := 'already_taken';
  end if;

  return jsonb_build_object('available', v_available, 'normalized_slug', v_slug, 'reason', v_reason);
end;
$$;

create or replace function public.set_shop_public_slug(p_shop_id uuid, p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(trim(coalesce(p_slug, '')));
  v_current_slug text;
  v_shop_owner uuid;
  v_shop_status shop_status;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  select s.owner_id, s.status
    into v_shop_owner, v_shop_status
  from public.shops s
  where s.id = p_shop_id
  for update;

  if v_shop_owner is null then
    raise exception 'shop_not_found';
  end if;

  if v_shop_owner <> auth.uid() and not public.is_admin_user() then
    raise exception 'shop_owner_required';
  end if;

  if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$' then
    raise exception 'invalid_slug_format';
  end if;

  if exists (select 1 from public.shop_reserved_slugs r where r.slug = v_slug) then
    raise exception 'reserved_slug';
  end if;

  select s.slug
    into v_current_slug
  from public.shop_public_slugs s
  where s.shop_id = p_shop_id and s.is_current
  for update;

  if v_current_slug = v_slug then
    return jsonb_build_object('success', true, 'slug', v_slug, 'previous_slug', null);
  end if;

  if exists (select 1 from public.shop_public_slugs s where s.slug = v_slug) then
    raise exception 'slug_already_taken';
  end if;

  insert into public.shop_public_slugs (slug, shop_id, is_current)
  values (v_slug, p_shop_id, true);

  if v_current_slug is not null then
    update public.shop_public_slugs
    set is_current = false, retired_at = now()
    where slug = v_current_slug and shop_id = p_shop_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'slug', v_slug,
    'previous_slug', v_current_slug,
    'shop_status', v_shop_status::text
  );
exception
  when unique_violation then
    raise exception 'slug_already_taken';
end;
$$;

create or replace function public.get_public_shop_by_slug(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(trim(coalesce(p_slug, '')));
  v_shop_id uuid;
  v_current_slug text;
  v_is_canonical boolean;
  v_shop jsonb;
  v_products jsonb;
begin
  if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$' then
    return jsonb_build_object('found', false, 'reason', 'not_found');
  end if;

  select s.shop_id, current_link.slug, (s.slug = current_link.slug)
    into v_shop_id, v_current_slug, v_is_canonical
  from public.shop_public_slugs s
  join public.shops sh on sh.id = s.shop_id and sh.status = 'approved'
  join public.shop_public_slugs current_link
    on current_link.shop_id = s.shop_id and current_link.is_current
  where s.slug = v_slug;

  if v_shop_id is null then
    return jsonb_build_object('found', false, 'reason', 'not_found');
  end if;

  select jsonb_build_object(
    'id', sh.id,
    'slug', v_current_slug,
    'name', sh.name,
    'description', sh.description,
    'logo_url', sh.logo_url,
    'banner_url', sh.banner_url,
    'phone', sh.phone,
    'address', sh.address,
    'status', sh.status::text
  )
    into v_shop
  from public.shops sh
  where sh.id = v_shop_id and sh.status = 'approved';

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'shop_id', p.shop_id,
    'name', p.name,
    'description', p.description,
    'image_url', p.image_url,
    'price', p.price,
    'stock_quantity', p.stock_quantity,
    'reserved_quantity', p.reserved_quantity,
    'category_id', p.category_id,
    'attributes', p.attributes,
    'rating_average', p.rating_average,
    'rating_count', p.rating_count
  ) order by p.created_at desc), '[]'::jsonb)
    into v_products
  from public.products p
  where p.shop_id = v_shop_id
    and p.status = 'approved'
    and greatest(coalesce(p.stock_quantity, p.stock, 0) - coalesce(p.reserved_quantity, 0), 0) > 0;

  return jsonb_build_object(
    'found', true,
    'shop', v_shop,
    'products', v_products,
    'is_canonical', v_is_canonical,
    'canonical_slug', v_current_slug
  );
end;
$$;

revoke all on function public.check_shop_public_slug(text) from public;
revoke all on function public.set_shop_public_slug(uuid, text) from public;
revoke all on function public.get_public_shop_by_slug(text) from public;
grant execute on function public.check_shop_public_slug(text) to authenticated;
grant execute on function public.set_shop_public_slug(uuid, text) to authenticated;
grant execute on function public.get_public_shop_by_slug(text) to anon, authenticated;

commit;
