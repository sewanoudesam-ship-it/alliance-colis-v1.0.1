-- Autorise le propriétaire à modifier uniquement la position GPS de sa boutique.
-- Le statut, le propriétaire et les champs administratifs restent inchangés.

create or replace function public.seller_update_shop_location(
  p_shop_id uuid,
  p_shop_lat double precision,
  p_shop_lng double precision
)
returns public.shops
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_shop public.shops;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;
  if p_shop_lat is null or p_shop_lng is null
     or p_shop_lat not between -90 and 90
     or p_shop_lng not between -180 and 180 then
    raise exception 'invalid_shop_coordinates';
  end if;

  update public.shops
  set shop_lat = p_shop_lat,
      shop_lng = p_shop_lng,
      updated_at = now()
  where id = p_shop_id
    and owner_id = auth.uid()
    and status <> 'suspended'::public.shop_status
  returning * into v_shop;

  if not found then
    raise exception 'shop_update_not_allowed';
  end if;
  return v_shop;
end;
$$;

revoke all on function public.seller_update_shop_location(uuid, double precision, double precision) from public, anon;
grant execute on function public.seller_update_shop_location(uuid, double precision, double precision) to authenticated;
