-- Un coursier engagé dans une mission ne doit jamais apparaître disponible
-- pour un nouveau dispatch, même si le client continue d'envoyer is_available=true.

update public.courier_presence cp
set is_available = false,
    updated_at = now()
where cp.is_available = true
  and exists (
    select 1
    from public.deliveries d
    where d.courier_id = cp.courier_id
      and d.status::text in ('accepted', 'picked_up', 'in_progress')
  );

create or replace function public.courier_update_presence(
  p_is_online boolean,
  p_is_available boolean default false,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy_m double precision default null,
  p_delivery_id uuid default null
)
returns public.courier_presence
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_presence public.courier_presence;
  v_effective_available boolean;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_user_id
      and p.is_active = true
      and 'courier'::public.user_role = any(p.roles)
  ) then raise exception 'active courier role required'; end if;

  if p_is_online then
    if p_latitude is null or p_longitude is null then raise exception 'coordinates are required while online'; end if;
    if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then raise exception 'invalid GPS coordinates'; end if;
    if p_accuracy_m is null or p_accuracy_m < 0 then raise exception 'valid GPS accuracy is required'; end if;
  end if;

  if p_delivery_id is not null and not exists (
    select 1 from public.deliveries d
    where d.id = p_delivery_id
      and d.courier_id = v_user_id
      and d.status::text in ('accepted', 'picked_up', 'in_progress')
  ) then raise exception 'delivery is not assigned to the active courier'; end if;

  v_effective_available := p_is_online
    and p_is_available
    and not exists (
      select 1 from public.deliveries d
      where d.courier_id = v_user_id
        and d.status::text in ('accepted', 'picked_up', 'in_progress')
    );

  insert into public.courier_presence (
    courier_id, is_online, is_available, latitude, longitude,
    accuracy_m, last_seen_at, updated_at
  ) values (
    v_user_id, p_is_online, v_effective_available,
    case when p_is_online then p_latitude else null end,
    case when p_is_online then p_longitude else null end,
    case when p_is_online then p_accuracy_m else null end,
    now(), now()
  )
  on conflict (courier_id) do update set
    is_online = excluded.is_online,
    is_available = excluded.is_available,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    accuracy_m = excluded.accuracy_m,
    last_seen_at = excluded.last_seen_at,
    updated_at = excluded.updated_at
  returning * into v_presence;

  return v_presence;
end;
$$;

revoke all on function public.courier_update_presence(boolean, boolean, double precision, double precision, double precision, uuid) from public, anon;
grant execute on function public.courier_update_presence(boolean, boolean, double precision, double precision, double precision, uuid) to authenticated;
