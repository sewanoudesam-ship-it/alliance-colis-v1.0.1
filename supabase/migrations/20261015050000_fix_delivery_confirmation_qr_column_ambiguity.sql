-- Fix PostgreSQL ambiguity between the RETURNS TABLE delivery_id output
-- variable and the delivery_confirmation_tokens.delivery_id constraint target.

create or replace function public.courier_get_delivery_confirmation_qr(p_delivery_id uuid)
returns table(delivery_id uuid, order_id uuid, token text, status public.delivery_status)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_token text;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  if not exists (
    select 1
    from public.deliveries as d
    where d.id = p_delivery_id
      and d.courier_id = auth.uid()
      and d.status::text in ('accepted', 'picked_up', 'in_progress')
  ) then
    raise exception 'delivery_not_accessible';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.delivery_confirmation_tokens as token_row
    (delivery_id, token_hash, token_value)
  values (
    p_delivery_id,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_token
  )
  on conflict on constraint delivery_confirmation_tokens_pkey do nothing;

  update public.deliveries as d
  set confirmation_token_issued_at = coalesce(d.confirmation_token_issued_at, now()),
      updated_at = now()
  where d.id = p_delivery_id;

  return query
  select d.id, d.order_id, t.token_value, d.status
  from public.deliveries as d
  join public.delivery_confirmation_tokens as t on t.delivery_id = d.id
  where d.id = p_delivery_id;
end;
$$;

revoke all on function public.courier_get_delivery_confirmation_qr(uuid) from public, anon, authenticated;
grant execute on function public.courier_get_delivery_confirmation_qr(uuid) to authenticated;
