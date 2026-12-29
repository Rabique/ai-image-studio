alter table public.user_subscriptions
  add column sync_revision bigint not null default 0;

create function public.increment_subscription_sync_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.sync_revision := old.sync_revision + 1;
  return new;
end;
$$;

create trigger user_subscriptions_sync_revision
before update on public.user_subscriptions
for each row execute function public.increment_subscription_sync_revision();

create function public.get_polar_subscription_sync_target(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription public.user_subscriptions%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;
  select * into v_subscription from public.user_subscriptions
    where user_id = p_user_id
    order by current_period_end desc, updated_at desc
    limit 1;
  if not found then return null; end if;
  return pg_catalog.jsonb_build_object(
    'id', v_subscription.polar_subscription_id,
    'revision', v_subscription.sync_revision::text
  );
end;
$$;

alter function public.process_polar_webhook(text, text, jsonb, text, text)
  rename to process_polar_webhook_ordered;
revoke all on function public.process_polar_webhook_ordered(text, text, jsonb, text, text)
  from public, anon, authenticated, service_role;

create function public.process_polar_webhook(
  p_webhook_id text, p_event_type text, p_event_data jsonb,
  p_product_key text, p_pending_product_key text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current jsonb;
  v_id text;
  v_version timestamptz;
  v_existing public.user_subscriptions%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;
  if p_event_type = 'subscription.updated' then
    v_current := p_event_data;
  elsif p_event_type = 'order.paid' and p_product_key is distinct from 'topup' then
    v_current := p_event_data -> 'app_current_subscription';
  end if;
  if v_current is not null then
    v_id := v_current ->> 'id';
    v_version := coalesce(
      nullif(v_current ->> 'modified_at', '')::timestamptz,
      nullif(v_current ->> 'created_at', '')::timestamptz
    );
    if v_id is not null then
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext('polar-subscription'), pg_catalog.hashtext(v_id)
      );
      select * into v_existing from public.user_subscriptions where polar_subscription_id = v_id;
      if found and v_version = v_existing.polar_modified_at then
        if p_event_type = 'subscription.updated' then
          p_pending_product_key := v_existing.pending_product_key;
        else
          p_event_data := pg_catalog.jsonb_set(
            p_event_data, '{app_current_pending_product_key}',
            coalesce(pg_catalog.to_jsonb(v_existing.pending_product_key), 'null'::jsonb)
          );
        end if;
      end if;
    end if;
  end if;
  return public.process_polar_webhook_ordered(
    p_webhook_id, p_event_type, p_event_data, p_product_key, p_pending_product_key
  );
end;
$$;

create function public.reconcile_polar_subscription(
  p_user_id uuid, p_revision text, p_subscription jsonb,
  p_product_key text, p_pending_product_key text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.user_subscriptions%rowtype;
  v_id text := nullif(p_subscription ->> 'id', '');
  v_version timestamptz;
  v_result text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;
  if v_id is null or p_product_key is null or p_product_key not in ('start', 'standard', 'premium')
    or (p_pending_product_key is not null and p_pending_product_key not in ('start', 'standard', 'premium')) then
    raise exception 'Invalid Polar subscription';
  end if;
  v_version := coalesce(
    nullif(p_subscription ->> 'modified_at', '')::timestamptz,
    nullif(p_subscription ->> 'created_at', '')::timestamptz
  );
  if v_version is null or p_subscription ->> 'status' is null
    or p_subscription ->> 'current_period_start' is null
    or p_subscription ->> 'current_period_end' is null
    or p_subscription ->> 'cancel_at_period_end' is null then
    raise exception 'Incomplete Polar subscription';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('polar-subscription'), pg_catalog.hashtext(v_id)
  );
  select * into v_existing from public.user_subscriptions
    where polar_subscription_id = v_id and user_id = p_user_id;
  if not found or v_existing.sync_revision::text is distinct from p_revision then
    return 'retry';
  end if;
  if v_existing.polar_modified_at is not null and v_version < v_existing.polar_modified_at then
    return 'retry';
  end if;
  if v_version = v_existing.polar_modified_at then
    if p_product_key is distinct from v_existing.product_key
      or p_subscription ->> 'status' is distinct from v_existing.status
      or (p_subscription ->> 'current_period_start')::timestamptz is distinct from v_existing.current_period_start
      or (p_subscription ->> 'current_period_end')::timestamptz is distinct from v_existing.current_period_end
      or (p_subscription ->> 'cancel_at_period_end')::boolean is distinct from v_existing.cancel_at_period_end then
      raise exception 'Conflicting Polar subscription snapshots have the same modification time';
    end if;
    if p_pending_product_key is distinct from v_existing.pending_product_key then
      update public.user_subscriptions set pending_product_key = p_pending_product_key,
        updated_at = pg_catalog.now() where polar_subscription_id = v_id;
    end if;
    return 'reconciled';
  end if;

  v_result := public.process_polar_webhook_ordered(
    'reconcile:' || pg_catalog.gen_random_uuid()::text,
    'subscription.updated', p_subscription, p_product_key, p_pending_product_key
  );
  if v_result <> 'subscription_updated' then
    raise exception 'Polar subscription was not reconciled: %', v_result;
  end if;
  return 'reconciled';
end;
$$;

revoke all on function public.increment_subscription_sync_revision() from public, anon, authenticated;
revoke all on function public.get_polar_subscription_sync_target(uuid) from public, anon, authenticated;
revoke all on function public.reconcile_polar_subscription(uuid, text, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.process_polar_webhook(text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.get_polar_subscription_sync_target(uuid) to service_role;
grant execute on function public.reconcile_polar_subscription(uuid, text, jsonb, text, text) to service_role;
grant execute on function public.process_polar_webhook(text, text, jsonb, text, text) to service_role;
