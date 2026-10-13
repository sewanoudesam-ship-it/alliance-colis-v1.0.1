-- Alliance Colis V1: guarded seller/courier/admin delivery transitions.
-- All writes are exposed through narrowly-scoped RPCs; direct client updates stay denied.

create or replace function public.seller_update_order_status(
  p_order_id uuid,
  p_status public.order_status
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_status public.order_status;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  if p_status not in ('preparing'::public.order_status, 'cancelled'::public.order_status) then
    raise exception 'seller_status_not_allowed';
  end if;

  if not exists (
    select 1
    from public.order_items oi
    join public.shops s on s.id = oi.shop_id
    where oi.order_id = p_order_id
      and s.owner_id = auth.uid()
  ) then
    raise exception 'order_not_accessible';
  end if;

  select status into current_status
  from public.orders
  where id = p_order_id
  for update;

  if current_status is null then
    raise exception 'order_not_found';
  end if;

  if p_status = 'preparing'::public.order_status
     and current_status not in ('paid'::public.order_status, 'preparing'::public.order_status) then
    raise exception 'order_transition_not_allowed';
  end if;

  if p_status = 'cancelled'::public.order_status
     and current_status not in ('pending'::public.order_status, 'payment_pending'::public.order_status, 'paid'::public.order_status, 'preparing'::public.order_status) then
    raise exception 'order_transition_not_allowed';
  end if;

  update public.orders
  set status = p_status, updated_at = now()
  where id = p_order_id;

  return true;
end;
$$;

create or replace function public.seller_mark_preparation_ready(p_preparation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  preparation_status public.preparation_status;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  if not exists (
    select 1 from public.shop_preparations sp
    join public.shops s on s.id = sp.shop_id
    where sp.id = p_preparation_id and s.owner_id = auth.uid()
  ) then
    raise exception 'preparation_not_accessible';
  end if;

  select status into preparation_status
  from public.shop_preparations
  where id = p_preparation_id
  for update;

  if preparation_status not in ('pending'::public.preparation_status, 'preparing'::public.preparation_status) then
    raise exception 'preparation_transition_not_allowed';
  end if;

  update public.shop_preparations
  set status = 'ready'::public.preparation_status,
      prepared_at = now(),
      updated_at = now()
  where id = p_preparation_id;

  return true;
end;
$$;

create or replace function public.courier_update_delivery_status(
  p_delivery_id uuid,
  p_status public.delivery_status
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_status public.delivery_status;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  select status into current_status
  from public.deliveries
  where id = p_delivery_id and courier_id = auth.uid()
  for update;

  if current_status is null then
    raise exception 'delivery_not_accessible';
  end if;

  if not (
    (current_status = 'assigned' and p_status = 'accepted') or
    (current_status = 'accepted' and p_status = 'picked_up') or
    (current_status = 'picked_up' and p_status = 'in_progress') or
    (current_status = 'in_progress' and p_status in ('delivered', 'failed'))
  ) then
    raise exception 'delivery_transition_not_allowed';
  end if;

  update public.deliveries
  set status = p_status,
      picked_up_at = case when p_status = 'picked_up' then now() else picked_up_at end,
      delivered_at = case when p_status = 'delivered' then now() else delivered_at end,
      updated_at = now()
  where id = p_delivery_id;

  return true;
end;
$$;

create or replace function public.admin_assign_delivery_courier(
  p_delivery_id uuid,
  p_courier_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin_user() then
    raise exception 'admin_required';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = p_courier_id
      and 'courier'::public.user_role = any(roles)
      and is_active = true
  ) then
    raise exception 'courier_not_eligible';
  end if;

  update public.deliveries
  set courier_id = p_courier_id,
      status = 'assigned'::public.delivery_status,
      updated_at = now()
  where id = p_delivery_id
    and status = 'waiting'::public.delivery_status;

  if not found then
    raise exception 'delivery_not_assignable';
  end if;

  return true;
end;
$$;

revoke all on function public.seller_update_order_status(uuid, public.order_status) from public, anon, authenticated;
revoke all on function public.seller_mark_preparation_ready(uuid) from public, anon, authenticated;
revoke all on function public.courier_update_delivery_status(uuid, public.delivery_status) from public, anon, authenticated;
revoke all on function public.admin_assign_delivery_courier(uuid, uuid) from public, anon, authenticated;
grant execute on function public.seller_update_order_status(uuid, public.order_status) to authenticated;
grant execute on function public.seller_mark_preparation_ready(uuid) to authenticated;
grant execute on function public.courier_update_delivery_status(uuid, public.delivery_status) to authenticated;
grant execute on function public.admin_assign_delivery_courier(uuid, uuid) to authenticated;

create policy seller_orders_select_related on public.orders
for select to authenticated
using (exists (
  select 1 from public.order_items oi
  join public.shops s on s.id = oi.shop_id
  where oi.order_id = orders.id and s.owner_id = auth.uid()
));

create policy seller_order_items_select_related on public.order_items
for select to authenticated
using (exists (
  select 1 from public.shops s
  where s.id = order_items.shop_id and s.owner_id = auth.uid()
));

create policy customer_deliveries_select_related on public.deliveries
for select to authenticated
using (exists (
  select 1 from public.orders o
  where o.id = deliveries.order_id and o.customer_id = auth.uid()
));

-- Preparation rows are readable by the owning seller/admin/customer; writes remain RPC-only.
create policy seller_preparations_select_related on public.shop_preparations
for select to authenticated
using (exists (
  select 1 from public.shops s
  where s.id = shop_preparations.shop_id and s.owner_id = auth.uid()
));
