-- Corrige le contrat entre création de livraison et auto-dispatch.
-- Les colis V1 partent de l'entrepôt actif (mode L1). Les anciennes
-- livraisons créées avant les colonnes d'origine sont rétro-renseignées
-- uniquement lorsque leur colis référence un entrepôt actif géolocalisé.

update public.deliveries d
set delivery_mode = 'L1',
    origin_warehouse_id = p.warehouse_id,
    pickup_latitude = w.latitude,
    pickup_longitude = w.longitude,
    updated_at = now()
from public.packages p
join public.warehouses w on w.id = p.warehouse_id
where d.package_id = p.id
  and d.delivery_mode is null
  and d.origin_warehouse_id is null
  and w.active = true
  and w.latitude is not null
  and w.longitude is not null;

create or replace function public.create_delivery_for_package(p_package_id uuid)
returns uuid
language plpgsql
set search_path = 'pg_catalog', 'public'
as $$
declare
  v_order_id uuid;
  v_package_warehouse_id uuid;
  v_active_warehouse_id uuid;
  v_pickup_address text;
  v_delivery_address text;
  v_delivery_fee numeric;
  v_pickup_lat double precision;
  v_pickup_lng double precision;
  v_delivery_id uuid;
  v_existing_package_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_package_id::text, 12023));

  select p.order_id, p.warehouse_id, w.address, w.latitude, w.longitude,
         o.delivery_address, o.delivery_fee
    into v_order_id, v_package_warehouse_id, v_pickup_address,
         v_pickup_lat, v_pickup_lng, v_delivery_address, v_delivery_fee
  from public.packages p
  join public.warehouses w on w.id = p.warehouse_id
  join public.orders o on o.id = p.order_id
  where p.id = p_package_id;

  if v_order_id is null then
    raise exception 'package or related order does not exist';
  end if;

  select w.id into v_active_warehouse_id
  from public.warehouses w
  where w.active = true
  order by w.created_at asc
  limit 1;

  if v_active_warehouse_id is null or v_package_warehouse_id <> v_active_warehouse_id then
    raise exception 'package warehouse is not the active Alliance Colis warehouse';
  end if;

  if v_pickup_lat is null or v_pickup_lng is null then
    raise exception 'active warehouse coordinates required';
  end if;

  if exists (
    select 1 from public.order_items oi
    where oi.order_id = v_order_id
      and (oi.shop_id is null or not exists (
        select 1 from public.shop_preparations sp
        where sp.order_id = oi.order_id
          and sp.shop_id = oi.shop_id
          and sp.warehouse_id = v_active_warehouse_id
          and sp.status = 'ready'::public.preparation_status
      ))
  ) then
    raise exception 'all shop preparations must be ready before delivery creation';
  end if;

  if exists (select 1 from public.deliveries d where d.order_id = v_order_id) then
    select d.id, d.package_id into v_delivery_id, v_existing_package_id
    from public.deliveries d
    where d.order_id = v_order_id;
    if v_existing_package_id is distinct from p_package_id then
      raise exception 'an incompatible delivery already exists for this order';
    end if;
    return v_delivery_id;
  end if;

  insert into public.deliveries (
    order_id, package_id, pickup_address, delivery_address, delivery_fee,
    delivery_mode, origin_warehouse_id, pickup_latitude, pickup_longitude
  )
  values (
    v_order_id, p_package_id, v_pickup_address, v_delivery_address, v_delivery_fee,
    'L1', v_package_warehouse_id, v_pickup_lat, v_pickup_lng
  )
  on conflict (order_id) do nothing
  returning id into v_delivery_id;

  if v_delivery_id is null then
    select d.id, d.package_id into v_delivery_id, v_existing_package_id
    from public.deliveries d
    where d.order_id = v_order_id;
    if v_existing_package_id is distinct from p_package_id then
      raise exception 'a concurrent delivery has an incompatible package';
    end if;
  end if;

  return v_delivery_id;
end;
$$;

create or replace function public.admin_auto_dispatch_delivery(
  p_delivery_id uuid,
  p_max_distance_km numeric default 25,
  p_offer_seconds integer default 45
)
returns table (offer_id uuid, courier_id uuid, distance_km numeric, expires_at timestamptz)
language plpgsql
security definer
set search_path = public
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

  select * into v_delivery
  from public.deliveries
  where id = p_delivery_id
  for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if v_delivery.status <> 'waiting' then raise exception 'delivery_not_waiting'; end if;

  if v_delivery.delivery_mode = 'L1' then
    select w.latitude, w.longitude into v_pickup_lat, v_pickup_lng
    from public.warehouses w
    where w.id = v_delivery.origin_warehouse_id
      and w.active = true
      and w.latitude is not null and w.longitude is not null;
  elsif v_delivery.delivery_mode = 'L2' then
    v_pickup_lat := v_delivery.pickup_latitude;
    v_pickup_lng := v_delivery.pickup_longitude;
  elsif v_delivery.delivery_mode = 'L3' then
    select s.shop_lat, s.shop_lng into v_pickup_lat, v_pickup_lng
    from public.shops s
    where s.id = v_delivery.origin_shop_id
      and s.shop_lat is not null and s.shop_lng is not null;
  else
    -- Compatibilité avec les livraisons V1 créées avant delivery_mode.
    select w.latitude, w.longitude into v_pickup_lat, v_pickup_lng
    from public.packages p
    join public.warehouses w on w.id = p.warehouse_id
    where p.id = v_delivery.package_id
      and w.active = true
      and w.latitude is not null and w.longitude is not null;
    if v_pickup_lat is not null and v_pickup_lng is not null then
      update public.deliveries
      set delivery_mode = 'L1',
          origin_warehouse_id = (select p.warehouse_id from public.packages p where p.id = v_delivery.package_id),
          pickup_latitude = v_pickup_lat,
          pickup_longitude = v_pickup_lng,
          updated_at = now()
      where id = v_delivery.id;
    else
      select s.shop_lat, s.shop_lng into v_pickup_lat, v_pickup_lng
      from public.order_items oi
      join public.shops s on s.id = oi.shop_id
      where oi.order_id = v_delivery.order_id
        and s.shop_lat is not null and s.shop_lng is not null
      limit 1;
    end if;
  end if;

  if v_pickup_lat is null or v_pickup_lng is null then
    raise exception 'pickup_coordinates_missing';
  end if;

  select cp.courier_id,
         round((6371 * acos(least(1, greatest(-1,
           cos(radians(v_pickup_lat)) * cos(radians(cp.latitude)) *
           cos(radians(cp.longitude) - radians(v_pickup_lng)) +
           sin(radians(v_pickup_lat)) * sin(radians(cp.latitude))
         ))))::numeric, 3)
    into v_courier_id, v_distance
  from public.courier_presence cp
  join public.profiles pr on pr.id = cp.courier_id
  where cp.is_online = true
    and cp.is_available = true
    and cp.latitude is not null and cp.longitude is not null
    and cp.last_seen_at >= now() - interval '2 minutes'
    and coalesce(cp.accuracy_m, 9999) <= 1000
    and pr.is_active = true
    and 'courier'::public.user_role = any(pr.roles)
    and not exists (
      select 1 from public.deliveries busy
      where busy.courier_id = cp.courier_id
        and busy.status in ('assigned','accepted','picked_up','in_progress')
    )
    and not exists (
      select 1 from public.delivery_dispatch_offers pending
      where pending.courier_id = cp.courier_id
        and pending.status = 'pending'
        and pending.expires_at > now()
    )
  order by v_distance asc, cp.last_seen_at desc
  limit 1;

  if v_courier_id is null or v_distance > p_max_distance_km then
    raise exception 'no_eligible_courier_nearby';
  end if;

  v_expires := now() + make_interval(secs => p_offer_seconds);
  insert into public.delivery_dispatch_offers (delivery_id, courier_id, distance_km, expires_at)
  values (p_delivery_id, v_courier_id, v_distance, v_expires)
  returning id into v_offer_id;

  return query select v_offer_id, v_courier_id, v_distance, v_expires;
end;
$$;

revoke all on function public.admin_auto_dispatch_delivery(uuid, numeric, integer) from public, anon, authenticated;
grant execute on function public.admin_auto_dispatch_delivery(uuid, numeric, integer) to authenticated;
