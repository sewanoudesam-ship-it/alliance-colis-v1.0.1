-- Alliance Colis V1: customer-controlled delivery confirmation with one QR bearer token.
-- This migration is already present in the production project under version
-- 20261015035227. It is committed here to keep the repository reproducible.

create table if not exists public.delivery_confirmation_tokens (
  delivery_id uuid primary key references public.deliveries(id) on delete cascade,
  token_hash text not null unique,
  token_value text not null,
  created_at timestamptz not null default now(),
  used_at timestamptz null
);

alter table public.deliveries
  add column if not exists confirmed_by uuid references auth.users(id),
  add column if not exists confirmed_at timestamptz,
  add column if not exists confirmation_method text,
  add column if not exists confirmation_token_issued_at timestamptz;

alter table public.delivery_confirmation_tokens enable row level security;

revoke all on table public.delivery_confirmation_tokens from public, anon, authenticated;

drop policy if exists delivery_confirmation_tokens_no_client_access on public.delivery_confirmation_tokens;
create policy delivery_confirmation_tokens_no_client_access
  on public.delivery_confirmation_tokens
  for all
  to public, anon, authenticated
  using (false)
  with check (false);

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
    from public.deliveries d
    where d.id = p_delivery_id
      and d.courier_id = auth.uid()
      and d.status::text in ('accepted', 'picked_up', 'in_progress')
  ) then
    raise exception 'delivery_not_accessible';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.delivery_confirmation_tokens(delivery_id, token_hash, token_value)
  values (
    p_delivery_id,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_token
  )
  on conflict (delivery_id) do nothing;

  update public.deliveries
  set confirmation_token_issued_at = coalesce(confirmation_token_issued_at, now()),
      updated_at = now()
  where id = p_delivery_id;

  return query
  select d.id, d.order_id, t.token_value, d.status
  from public.deliveries d
  join public.delivery_confirmation_tokens t on t.delivery_id = d.id
  where d.id = p_delivery_id;
end;
$$;

create or replace function public.customer_confirm_delivery(
  p_delivery_id uuid,
  p_token text default null,
  p_method text default 'manual'
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_order_id uuid;
  v_status public.delivery_status;
  v_token_hash text;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  if p_method not in ('qr', 'manual') then
    raise exception 'invalid_confirmation_method';
  end if;

  select d.order_id, d.status
  into v_order_id, v_status
  from public.deliveries d
  join public.orders o on o.id = d.order_id and o.customer_id = auth.uid()
  where d.id = p_delivery_id
  for update;

  if v_order_id is null then
    raise exception 'delivery_not_accessible';
  end if;

  if v_status = 'delivered'::public.delivery_status then
    return true;
  end if;

  if v_status not in ('accepted'::public.delivery_status, 'picked_up'::public.delivery_status, 'in_progress'::public.delivery_status) then
    raise exception 'delivery_not_confirmable';
  end if;

  if p_method = 'qr' then
    if p_token is null or length(p_token) < 32 then
      raise exception 'confirmation_token_required';
    end if;

    v_token_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');

    if not exists (
      select 1
      from public.delivery_confirmation_tokens t
      where t.delivery_id = p_delivery_id
        and t.token_hash = v_token_hash
        and t.used_at is null
    ) then
      raise exception 'invalid_confirmation_token';
    end if;
  end if;

  update public.deliveries
  set status = 'delivered'::public.delivery_status,
      delivered_at = now(),
      confirmed_by = auth.uid(),
      confirmed_at = now(),
      confirmation_method = p_method,
      updated_at = now()
  where id = p_delivery_id;

  update public.delivery_confirmation_tokens
  set used_at = now()
  where delivery_id = p_delivery_id
    and used_at is null;

  update public.orders
  set status = 'delivered'::public.order_status,
      updated_at = now()
  where id = v_order_id;

  return true;
end;
$$;

revoke all on function public.courier_get_delivery_confirmation_qr(uuid) from public, anon, authenticated;
revoke all on function public.customer_confirm_delivery(uuid, text, text) from public, anon, authenticated;
grant execute on function public.courier_get_delivery_confirmation_qr(uuid) to authenticated;
grant execute on function public.customer_confirm_delivery(uuid, text, text) to authenticated;
