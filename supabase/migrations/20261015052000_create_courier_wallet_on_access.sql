-- Alliance Colis V1: ensure an active courier has one personal wallet.
-- The function is intentionally narrow: it only serves the authenticated
-- courier and never creates or alters system/admin wallets.

create or replace function public.get_or_create_courier_wallet()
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
  v_wallet public.wallets%rowtype;
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.id = v_user_id
      and p.is_active = true
      and 'courier'::public.user_role = any(p.roles)
  ) then
    raise exception 'courier_required';
  end if;

  select w.*
  into v_wallet
  from public.wallets w
  where w.user_id = v_user_id
  for update;

  if not found then
    insert into public.wallets(user_id, wallet_type, balance)
    values (v_user_id, 'courier', 0)
    returning * into v_wallet;
  elsif v_wallet.wallet_type <> 'courier' then
    raise exception 'wallet_role_mismatch';
  end if;

  return query
  select v_wallet.id, v_wallet.user_id, v_wallet.wallet_type,
         v_wallet.balance, v_wallet.created_at, v_wallet.updated_at;
end;
$$;

revoke all on function public.get_or_create_courier_wallet() from public, anon;
grant execute on function public.get_or_create_courier_wallet() to authenticated;
