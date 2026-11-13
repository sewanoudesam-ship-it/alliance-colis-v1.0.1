begin;

-- Le vendeur peut demander une validation uniquement si un fichier courant
-- existe. La publication reste exclusivement réservée à l'administration.
create or replace function public.submit_digital_product_for_review(p_product_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_owner_id uuid;
  v_status text;
begin
  select owner_id, status
    into v_owner_id, v_status
  from public.digital_products
  where id = p_product_id;

  if v_owner_id is null or v_owner_id <> auth.uid() then
    return false;
  end if;

  if v_status not in ('draft', 'rejected') then
    return false;
  end if;

  if not exists (
    select 1
    from public.digital_product_files
    where product_id = p_product_id
      and is_current is true
  ) then
    return false;
  end if;

  update public.digital_products
     set status = 'pending_review', updated_at = now()
   where id = p_product_id
     and owner_id = auth.uid()
     and status in ('draft', 'rejected');

  if not found then
    return false;
  end if;

  insert into public.digital_product_status_audit (
    product_id, actor_id, previous_status, new_status, reason
  ) values (
    p_product_id, auth.uid(), v_status, 'pending_review',
    'Produit soumis par le vendeur pour validation humaine.'
  );

  return true;
end;
$$;

revoke all on function public.submit_digital_product_for_review(uuid) from public, anon;
grant execute on function public.submit_digital_product_for_review(uuid) to authenticated;

commit;
