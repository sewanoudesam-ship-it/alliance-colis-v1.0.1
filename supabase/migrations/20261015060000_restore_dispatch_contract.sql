-- Alliance Colis V1 — restore the production logistics dispatch contract.
-- Additive and non-destructive: creates only the missing offer table and RPCs.

create table if not exists public.delivery_dispatch_offers (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.deliveries(id) on delete cascade,
  courier_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'expired', 'cancelled')),
  distance_km numeric(10,3),
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (delivery_id, courier_id, offered_at)
);

create index if not exists delivery_dispatch_offers_courier_idx
  on public.delivery_dispatch_offers (courier_id, status, expires_at);
create index if not exists delivery_dispatch_offers_delivery_idx
  on public.delivery_dispatch_offers (delivery_id, status, expires_at);

alter table public.delivery_dispatch_offers enable row level security;
revoke all on table public.delivery_dispatch_offers from anon, authenticated;
grant select on table public.delivery_dispatch_offers to authenticated;
drop policy if exists dispatch_offers_participant_select on public.delivery_dispatch_offers;
create policy dispatch_offers_participant_select on public.delivery_dispatch_offers
for select to authenticated using (public.is_admin_user() or courier_id = auth.uid());

create or replace function public.admin_logistics_queue()
returns table (
  order_id uuid,
  order_status public.order_status,
  created_at timestamptz,
  total_amount numeric,
  preparation_count bigint,
  ready_preparation_count bigint,
  package_status text,
  delivery_id uuid,
  delivery_status public.delivery_status,
  courier_id uuid,
  stage text,
  blocker_code text
)
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin_user() then raise exception 'admin_required'; end if;
  return query
  with prep as (
    select sp.order_id, count(*) as preparation_count,
      count(*) filter (where sp.status = 'ready'::public.preparation_status) as ready_preparation_count
    from public.shop_preparations sp group by sp.order_id
  ), pkg as (
    select p.order_id, max(p.status::text) as package_status
    from public.packages p group by p.order_id
  ), del as (
    select distinct on (d.order_id) d.order_id, d.id, d.status, d.courier_id
    from public.deliveries d order by d.order_id, d.created_at desc
  )
  select o.id, o.status, o.created_at, o.total_amount,
    coalesce(prep.preparation_count, 0), coalesce(prep.ready_preparation_count, 0),
    pkg.package_status, del.id, del.status, del.courier_id,
    case
      when o.status in ('pending','payment_pending') then 'payment_pending'
      when o.status = 'paid' and coalesce(prep.preparation_count, 0) = 0 then 'preparation_not_created'
      when coalesce(prep.ready_preparation_count, 0) < coalesce(prep.preparation_count, 0) then 'preparation_in_progress'
      when del.id is null and pkg.order_id is null then 'awaiting_package'
      when del.id is null then 'awaiting_delivery_creation'
      when del.status = 'waiting' then 'waiting_courier'
      when del.status = 'assigned' then 'courier_assigned'
      when del.status in ('accepted','picked_up','in_progress') then 'delivery_in_progress'
      when del.status = 'delivered' then 'delivered'
      when del.status in ('failed','cancelled') then 'delivery_exception'
      else 'unknown'
    end,
    case
      when o.status = 'paid' and coalesce(prep.preparation_count, 0) = 0 then 'missing_preparation'
      when coalesce(prep.ready_preparation_count, 0) < coalesce(prep.preparation_count, 0) then 'preparation_not_ready'
      when del.id is null and pkg.order_id is null then 'package_not_consolidated'
      when del.id is null then 'delivery_not_created'
      when del.status = 'waiting' then 'no_courier_assigned'
      when del.status = 'assigned' then 'awaiting_courier_acceptance'
      else null
    end
  from public.orders o
  left join prep on prep.order_id = o.id
  left join pkg on pkg.order_id = o.id
  left join del on del.order_id = o.id
  where o.status not in ('cancelled','refunded','completed')
  order by o.created_at desc;
end;
$$;

create or replace function public.admin_auto_dispatch_delivery(
  p_delivery_id uuid,
  p_max_distance_km numeric default 25,
  p_offer_seconds integer default 45
)
returns table (offer_id uuid, courier_id uuid, distance_km numeric, expires_at timestamptz)
language plpgsql security definer set search_path = public
as $$
declare
  v_delivery public.deliveries%rowtype;
  v_pickup_lat double precision;
  v_pickup_lng double precision;
  v_courier_id uuid;
  v_distance numeric;
  v_offer_id uuid;
  v_expires timestamptz;
begin
  if not public.is_admin_user() then raise exception 'admin_required'; end if;
  if p_offer_seconds not between 15 and 300 then raise exception 'invalid_offer_duration'; end if;
  select * into v_delivery from public.deliveries where id = p_delivery_id for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if v_delivery.status <> 'waiting' then raise exception 'delivery_not_waiting'; end if;
  select s.shop_lat, s.shop_lng into v_pickup_lat, v_pickup_lng
  from public.order_items oi join public.shops s on s.id = oi.shop_id
  where oi.order_id = v_delivery.order_id and s.shop_lat is not null and s.shop_lng is not null limit 1;
  if v_pickup_lat is null or v_pickup_lng is null then raise exception 'pickup_coordinates_missing'; end if;
  select cp.courier_id,
    round((6371 * acos(least(1, greatest(-1,
      cos(radians(v_pickup_lat)) * cos(radians(cp.latitude)) *
      cos(radians(cp.longitude) - radians(v_pickup_lng)) +
      sin(radians(v_pickup_lat)) * sin(radians(cp.latitude))
    ))))::numeric, 3)
  into v_courier_id, v_distance
  from public.courier_presence cp
  join public.profiles pr on pr.id = cp.courier_id
  where cp.is_online = true and cp.is_available = true
    and cp.latitude is not null and cp.longitude is not null
    and cp.last_seen_at >= now() - interval '2 minutes'
    and coalesce(cp.accuracy_m, 9999) <= 1000
    and pr.is_active = true and 'courier'::public.user_role = any(pr.roles)
    and not exists (select 1 from public.deliveries busy where busy.courier_id = cp.courier_id and busy.status in ('assigned','accepted','picked_up','in_progress'))
    and not exists (select 1 from public.delivery_dispatch_offers pending where pending.courier_id = cp.courier_id and pending.status = 'pending' and pending.expires_at > now())
  order by v_distance asc, cp.last_seen_at desc limit 1;
  if v_courier_id is null or v_distance > p_max_distance_km then raise exception 'no_eligible_courier_nearby'; end if;
  v_expires := now() + make_interval(secs => p_offer_seconds);
  insert into public.delivery_dispatch_offers (delivery_id, courier_id, distance_km, expires_at)
  values (p_delivery_id, v_courier_id, v_distance, v_expires)
  returning id into v_offer_id;
  return query select v_offer_id, v_courier_id, v_distance, v_expires;
end;
$$;

create or replace function public.courier_respond_dispatch_offer(p_offer_id uuid, p_accept boolean)
returns boolean language plpgsql security definer set search_path = public
as $$
declare v_offer public.delivery_dispatch_offers%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  select * into v_offer from public.delivery_dispatch_offers where id = p_offer_id and courier_id = auth.uid() for update;
  if not found then raise exception 'dispatch_offer_not_accessible'; end if;
  if v_offer.status <> 'pending' or v_offer.expires_at <= now() then
    update public.delivery_dispatch_offers set status = 'expired', responded_at = coalesce(responded_at, now()) where id = p_offer_id;
    raise exception 'dispatch_offer_expired';
  end if;
  if p_accept then
    update public.deliveries set courier_id = auth.uid(), status = 'assigned', updated_at = now()
    where id = v_offer.delivery_id and status = 'waiting';
    if not found then raise exception 'delivery_not_assignable'; end if;
    update public.delivery_dispatch_offers set status = 'accepted', responded_at = now() where id = p_offer_id;
    update public.courier_presence set is_available = false, updated_at = now() where courier_id = auth.uid();
  else
    update public.delivery_dispatch_offers set status = 'rejected', responded_at = now() where id = p_offer_id;
  end if;
  return true;
end;
$$;

create or replace function public.courier_list_dispatch_offers()
returns table (id uuid, delivery_id uuid, distance_km numeric, offered_at timestamptz, expires_at timestamptz, delivery_address text)
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  return query
  select o.id, o.delivery_id, o.distance_km, o.offered_at, o.expires_at, d.delivery_address
  from public.delivery_dispatch_offers o join public.deliveries d on d.id = o.delivery_id
  where o.courier_id = auth.uid() and o.status = 'pending' and o.expires_at > now()
  order by o.expires_at asc;
end;
$$;

revoke all on function public.admin_logistics_queue() from public, anon, authenticated;
revoke all on function public.admin_auto_dispatch_delivery(uuid, numeric, integer) from public, anon, authenticated;
revoke all on function public.courier_respond_dispatch_offer(uuid, boolean) from public, anon, authenticated;
revoke all on function public.courier_list_dispatch_offers() from public, anon, authenticated;
grant execute on function public.admin_logistics_queue() to authenticated;
grant execute on function public.admin_auto_dispatch_delivery(uuid, numeric, integer) to authenticated;
grant execute on function public.courier_respond_dispatch_offer(uuid, boolean) to authenticated;
grant execute on function public.courier_list_dispatch_offers() to authenticated;
