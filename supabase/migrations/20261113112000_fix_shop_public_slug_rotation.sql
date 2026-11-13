-- Alliance Colis — Correctif de rotation du lien public boutique.
-- L'ancien code insérait le nouveau slug avant de retirer l'ancien statut
-- courant, ce qui violait l'index unique (un slug courant par boutique).
-- Les anciennes URL restent conservées comme redirections.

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

  -- Retirer l'ancien lien avant de créer le nouveau : cela respecte
  -- l'index unique partiel shop_public_slugs_one_current_per_shop.
  if v_current_slug is not null then
    update public.shop_public_slugs
    set is_current = false, retired_at = now()
    where slug = v_current_slug and shop_id = p_shop_id and is_current;
  end if;

  insert into public.shop_public_slugs (slug, shop_id, is_current)
  values (v_slug, p_shop_id, true);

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

revoke all on function public.set_shop_public_slug(uuid, text) from public;
grant execute on function public.set_shop_public_slug(uuid, text) to authenticated;
