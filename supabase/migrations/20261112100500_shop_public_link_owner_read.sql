create or replace function public.get_shop_public_link(p_shop_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner_id uuid;
  v_slug text;
  v_is_admin boolean := public.is_admin_user();
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;
  select s.owner_id into v_owner_id from public.shops s where s.id = p_shop_id;
  if v_owner_id is null then
    raise exception 'shop_not_found';
  end if;
  if v_owner_id <> auth.uid() and not v_is_admin then
    raise exception 'shop_owner_required';
  end if;
  select l.slug into v_slug from public.shop_public_slugs l where l.shop_id = p_shop_id and l.is_current;
  return jsonb_build_object('shop_id', p_shop_id, 'slug', v_slug);
end;
$$;
revoke all on function public.get_shop_public_link(uuid) from public;
grant execute on function public.get_shop_public_link(uuid) to authenticated;
