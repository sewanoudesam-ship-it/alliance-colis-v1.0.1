-- Keep trigger credentials out of trigger definitions.
-- Required Vault secrets:
--   alliance_web_push_trigger_token
--   alliance_fulfillment_trigger_token

create or replace function public.trigger_send_web_push()
returns trigger
language plpgsql
security definer
set search_path = public, vault, net, pg_temp
as $$
declare
  trigger_token text;
  payload jsonb;
begin
  select decrypted_secret into trigger_token
  from vault.decrypted_secrets
  where name = 'alliance_web_push_trigger_token'
  limit 1;

  if trigger_token is null or length(trim(trigger_token)) = 0 then
    raise warning 'web push trigger secret is not configured';
    return new;
  end if;

  payload := jsonb_build_object(
    'schema', tg_table_schema,
    'table', tg_table_name,
    'type', tg_op,
    'record', to_jsonb(new),
    'old_record', null
  );

  perform net.http_post(
    url := 'https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/send-web-push',
    body := payload,
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-trigger-token', trigger_token),
    timeout_milliseconds := 5000
  );

  return new;
end;
$$;

create or replace function public.trigger_automatic_order_fulfillment()
returns trigger
language plpgsql
security definer
set search_path = public, vault, net, pg_temp
as $$
declare
  trigger_token text;
  payload jsonb;
begin
  select decrypted_secret into trigger_token
  from vault.decrypted_secrets
  where name = 'alliance_fulfillment_trigger_token'
  limit 1;

  if trigger_token is null or length(trim(trigger_token)) = 0 then
    raise warning 'fulfillment trigger secret is not configured';
    return new;
  end if;

  payload := jsonb_build_object(
    'schema', tg_table_schema,
    'table', tg_table_name,
    'type', tg_op,
    'record', to_jsonb(new),
    'old_record', to_jsonb(old)
  );

  perform net.http_post(
    url := 'https://cyhegnomrlzdbeepfnia.supabase.co/functions/v1/automatic-order-fulfillment',
    body := payload,
    params := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-trigger-token', trigger_token),
    timeout_milliseconds := 5000
  );

  return new;
end;
$$;

drop trigger if exists notifications_web_push_insert on public.notifications;
create trigger notifications_web_push_insert
after insert on public.notifications
for each row execute function public.trigger_send_web_push();

drop trigger if exists automatic_order_fulfillment_shop_preparation_ready on public.shop_preparations;
create trigger automatic_order_fulfillment_shop_preparation_ready
after update on public.shop_preparations
for each row execute function public.trigger_automatic_order_fulfillment();

revoke all on function public.trigger_send_web_push() from public, anon, authenticated;
revoke all on function public.trigger_automatic_order_fulfillment() from public, anon, authenticated;
