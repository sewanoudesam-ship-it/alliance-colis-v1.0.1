-- Alliance Colis V1: durable FeexPay payout attempts and idempotent finalization.
-- Additive only: no existing rows are deleted or rewritten.

create table if not exists public.feexpay_payout_attempts (
  id uuid primary key default gen_random_uuid(),
  withdrawal_request_id uuid not null references public.wallet_withdrawal_requests(id),
  provider text not null default 'feexpay' check (provider = 'feexpay'),
  provider_reference text,
  amount numeric not null check (amount > 0),
  network text not null,
  phone text not null,
  status text not null default 'processing' check (status in ('processing', 'successful', 'failed', 'reconciliation_pending')),
  request_payload jsonb not null default '{}'::jsonb,
  provider_response jsonb,
  last_error text,
  attempt_count integer not null default 1 check (attempt_count > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint feexpay_payout_attempts_request_unique unique (withdrawal_request_id)
);

create unique index if not exists feexpay_payout_attempts_provider_reference_unique
  on public.feexpay_payout_attempts(provider_reference)
  where provider_reference is not null;

create index if not exists feexpay_payout_attempts_status_idx
  on public.feexpay_payout_attempts(status, updated_at);

revoke all on public.feexpay_payout_attempts from public, anon, authenticated;
grant select, insert, update on public.feexpay_payout_attempts to service_role;

create or replace function public.start_feexpay_payout(p_request_id uuid)
returns table(
  attempt_id uuid,
  request_id uuid,
  status text,
  provider_reference text,
  amount numeric,
  network text,
  phone text,
  should_call_provider boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.wallet_withdrawal_requests;
  v_attempt public.feexpay_payout_attempts;
  v_role text := current_setting('request.jwt.claim.role', true);
begin
  if not public.is_admin_user() and coalesce(v_role, '') <> 'service_role' then
    raise exception 'admin_required';
  end if;

  select * into v_request
  from public.wallet_withdrawal_requests
  where id = p_request_id
  for update;
  if not found then raise exception 'withdrawal_not_found'; end if;

  select * into v_attempt
  from public.feexpay_payout_attempts
  where withdrawal_request_id = p_request_id
  for update;

  if found then
    return query select v_attempt.id, v_request.id, v_attempt.status,
      v_attempt.provider_reference, v_attempt.amount, v_attempt.network,
      v_attempt.phone, false;
    return;
  end if;

  if v_request.status <> 'pending' then
    raise exception 'withdrawal_not_pending';
  end if;

  insert into public.feexpay_payout_attempts(
    withdrawal_request_id, amount, network, phone, status, request_payload
  ) values (
    v_request.id, v_request.amount, v_request.network, v_request.phone,
    'processing', jsonb_build_object(
      'request_id', v_request.id,
      'network', v_request.network,
      'phone', v_request.phone,
      'amount', v_request.amount
    )
  ) returning * into v_attempt;

  update public.wallet_withdrawal_requests
  set status = 'processing', updated_at = now()
  where id = v_request.id;

  return query select v_attempt.id, v_request.id, v_attempt.status,
    v_attempt.provider_reference, v_attempt.amount, v_attempt.network,
    v_attempt.phone, true;
end;
$$;

revoke all on function public.start_feexpay_payout(uuid) from public, anon, authenticated;
grant execute on function public.start_feexpay_payout(uuid) to service_role;

create or replace function public.finalize_feexpay_payout(
  p_attempt_id uuid,
  p_status text,
  p_provider_reference text default null,
  p_provider_response jsonb default '{}'::jsonb,
  p_reason text default null,
  p_actor_id uuid default null
)
returns table(attempt_id uuid, request_id uuid, status text, refunded boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.feexpay_payout_attempts;
  v_request public.wallet_withdrawal_requests;
  v_status text := upper(trim(coalesce(p_status, '')));
  v_refunded boolean := false;
  v_actor uuid := coalesce(p_actor_id, auth.uid());
  v_role text := current_setting('request.jwt.claim.role', true);
begin
  if not public.is_admin_user() and coalesce(v_role, '') <> 'service_role' then
    raise exception 'admin_required';
  end if;

  select * into v_attempt
  from public.feexpay_payout_attempts
  where id = p_attempt_id
  for update;
  if not found then raise exception 'payout_attempt_not_found'; end if;

  select * into v_request
  from public.wallet_withdrawal_requests
  where id = v_attempt.withdrawal_request_id
  for update;
  if not found then raise exception 'withdrawal_not_found'; end if;

  if v_status in ('SUCCESS', 'SUCCESSFUL', 'PAID') then
    if nullif(trim(coalesce(p_provider_reference, v_attempt.provider_reference, '')), '') is null then
      raise exception 'provider_reference_required';
    end if;
    update public.feexpay_payout_attempts
    set status = 'successful',
        provider_reference = coalesce(nullif(trim(p_provider_reference), ''), provider_reference),
        provider_response = coalesce(p_provider_response, '{}'::jsonb),
        last_error = null,
        updated_at = now(),
        processed_at = now()
    where id = v_attempt.id;
    update public.wallet_withdrawal_requests
    set status = 'paid',
        provider_reference = coalesce(nullif(trim(p_provider_reference), ''), provider_reference),
        rejection_reason = null,
        processed_at = now(),
        updated_at = now()
    where id = v_request.id and status <> 'paid';
    insert into public.wallet_withdrawal_audit(request_id, admin_id, from_status, to_status, reason, provider_reference)
    values (v_request.id, v_actor, v_request.status, 'paid', null, coalesce(nullif(trim(p_provider_reference), ''), v_attempt.provider_reference));
    return query select v_attempt.id, v_request.id, 'successful'::text, false;
    return;
  end if;

  if v_status in ('FAILED', 'FAILURE') then
    update public.feexpay_payout_attempts
    set status = 'failed',
        provider_reference = coalesce(nullif(trim(p_provider_reference), ''), provider_reference),
        provider_response = coalesce(p_provider_response, '{}'::jsonb),
        last_error = nullif(trim(coalesce(p_reason, '')), ''),
        updated_at = now(),
        processed_at = now()
    where id = v_attempt.id;

    if not exists (
      select 1 from public.wallet_transactions
      where wallet_id = v_request.wallet_id
        and reference_id = v_request.id
        and type = 'credit'
    ) then
      perform public.credit_wallet(v_request.wallet_id, v_request.amount, 'Remboursement payout FeexPay échoué', v_request.id);
      v_refunded := true;
    end if;

    update public.wallet_withdrawal_requests
    set status = 'failed',
        rejection_reason = nullif(trim(coalesce(p_reason, '')), ''),
        provider_reference = coalesce(nullif(trim(p_provider_reference), ''), provider_reference),
        processed_at = now(),
        updated_at = now()
    where id = v_request.id and status <> 'paid';
    insert into public.wallet_withdrawal_audit(request_id, admin_id, from_status, to_status, reason, provider_reference)
    values (v_request.id, v_actor, v_request.status, 'failed', nullif(trim(coalesce(p_reason, '')), ''), coalesce(nullif(trim(p_provider_reference), ''), v_attempt.provider_reference));
    return query select v_attempt.id, v_request.id, 'failed'::text, v_refunded;
    return;
  end if;

  if v_status in ('PENDING', 'RECONCILIATION_PENDING', 'UNKNOWN') then
    update public.feexpay_payout_attempts
    set status = 'reconciliation_pending',
        provider_reference = coalesce(nullif(trim(p_provider_reference), ''), provider_reference),
        provider_response = coalesce(p_provider_response, '{}'::jsonb),
        last_error = nullif(trim(coalesce(p_reason, '')), ''),
        updated_at = now()
    where id = v_attempt.id;
    return query select v_attempt.id, v_request.id, 'reconciliation_pending'::text, false;
    return;
  end if;

  raise exception 'unsupported_payout_status';
end;
$$;

revoke all on function public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.finalize_feexpay_payout(uuid, text, text, jsonb, text, uuid) to service_role;
