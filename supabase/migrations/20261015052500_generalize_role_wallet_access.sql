-- Use one authenticated, role-aware wallet accessor for seller/courier/admin dashboards.
-- It never creates customer wallets and never changes system wallets.

create or replace function public.get_or_create_role_wallet()
returns table(
  id uuid,
  user_id uuid,
  wallet_type text,
  balance numeric,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_wallet_type text;
  v_wallet public.wallets%rowtype;
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  select case
    when 'admin'::public.user_role = any(p.roles) then 'admin'
    when 'seller'::public.user_role = any(p.roles) then 'seller'
    when 'courier'::public.user_role = any(p.roles) then 'courier'
    else null
  end
  into v_wallet_type
  from public.profiles p
  where p.id = v_user_id and p.is_active = true;

  if v_wallet_type is null then
    raise exception 'wallet_role_required';
  end if;

  select w.* into v_wallet
  from public.wallets w
  where w.user_id = v_user_id
  for update;

  if not found then
    insert into public.wallets(user_id, wallet_type, balance)
    values (v_user_id, v_wallet_type, 0)
    returning * into v_wallet;
  elsif v_wallet.wallet_type <> v_wallet_type then
    raise exception 'wallet_role_mismatch';
  end if;

  return query select v_wallet.id, v_wallet.user_id, v_wallet.wallet_type,
    v_wallet.balance, v_wallet.created_at, v_wallet.updated_at;
end;
$$;

revoke all on function public.get_or_create_role_wallet() from public, anon;
grant execute on function public.get_or_create_role_wallet() to authenticated;
