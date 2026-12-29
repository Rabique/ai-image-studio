alter table public.user_subscriptions add column polar_modified_at timestamptz;

alter function public.process_polar_webhook(text, text, jsonb, text, text)
  rename to process_polar_webhook_legacy;
revoke all on function public.process_polar_webhook_legacy(text, text, jsonb, text, text)
  from public, anon, authenticated, service_role;

create function public.process_polar_webhook(
  p_webhook_id text,
  p_event_type text,
  p_event_data jsonb,
  p_product_key text,
  p_pending_product_key text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription_id text;
  v_subscription jsonb;
  v_current jsonb;
  v_current_product text;
  v_current_pending text;
  v_existing public.user_subscriptions%rowtype;
  v_version timestamptz;
  v_result text;
  v_order_id text;
  v_user_id uuid;
  v_billing_reason text;
  v_granted_at timestamptz;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_credits integer;
  v_high_limit integer;
  v_expiry timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;
  if p_webhook_id is null or p_event_type is null then
    raise exception 'Webhook identity and event type are required';
  end if;

  if p_event_type = 'subscription.updated' then
    v_subscription_id := nullif(p_event_data ->> 'id', '');
    v_version := coalesce(
      nullif(p_event_data ->> 'modified_at', '')::timestamptz,
      nullif(p_event_data ->> 'created_at', '')::timestamptz
    );
    if v_subscription_id is null or v_version is null then
      raise exception 'Subscription identity and modification time are required';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('polar-subscription'), pg_catalog.hashtext(v_subscription_id)
    );
    select * into v_existing from public.user_subscriptions
      where polar_subscription_id = v_subscription_id;
    if found and v_existing.polar_modified_at is not null and v_version < v_existing.polar_modified_at then
      insert into public.polar_webhook_events (webhook_id, event_type, result, processed_at)
        values (p_webhook_id, p_event_type, 'ignored_stale_subscription', pg_catalog.now())
        on conflict (webhook_id) do nothing;
      if not found then return 'duplicate'; end if;
      return 'ignored_stale_subscription';
    end if;
    if found and v_version = v_existing.polar_modified_at and (
      coalesce(p_product_key, v_existing.product_key) is distinct from v_existing.product_key
      or p_pending_product_key is distinct from v_existing.pending_product_key
      or p_event_data ->> 'status' is distinct from v_existing.status
      or (p_event_data ->> 'current_period_start')::timestamptz is distinct from v_existing.current_period_start
      or (p_event_data ->> 'current_period_end')::timestamptz is distinct from v_existing.current_period_end
      or (p_event_data ->> 'cancel_at_period_end')::boolean is distinct from v_existing.cancel_at_period_end
    ) then
      raise exception 'Conflicting Polar subscription snapshots have the same modification time';
    end if;

    v_result := public.process_polar_webhook_legacy(
      p_webhook_id, p_event_type, p_event_data, p_product_key, p_pending_product_key
    );
    if v_result = 'subscription_updated' then
      update public.user_subscriptions
        set polar_modified_at = v_version
        where polar_subscription_id = v_subscription_id;
    end if;
    return v_result;
  end if;

  if p_event_type <> 'order.paid' or p_product_key = 'topup' then
    return public.process_polar_webhook_legacy(
      p_webhook_id, p_event_type, p_event_data, p_product_key, p_pending_product_key
    );
  end if;

  v_subscription := coalesce(p_event_data -> 'subscription', '{}'::jsonb);
  v_subscription_id := coalesce(
    nullif(p_event_data ->> 'subscription_id', ''),
    nullif(v_subscription ->> 'id', '')
  );
  if v_subscription_id is null then
    raise exception 'Subscription ID is missing from paid subscription order';
  end if;
  v_current := p_event_data -> 'app_current_subscription';
  v_current_product := p_event_data ->> 'app_current_product_key';
  v_current_pending := p_event_data ->> 'app_current_pending_product_key';
  v_version := coalesce(
    nullif(v_current ->> 'modified_at', '')::timestamptz,
    nullif(v_current ->> 'created_at', '')::timestamptz
  );
  if v_current ->> 'id' is distinct from v_subscription_id or v_version is null
    or v_current_product is null or v_current_product not in ('start', 'standard', 'premium')
    or v_current ->> 'status' is null or v_current ->> 'current_period_start' is null
    or v_current ->> 'current_period_end' is null or v_current ->> 'cancel_at_period_end' is null
    or (v_current_pending is not null and v_current_pending not in ('start', 'standard', 'premium')) then
    raise exception 'Current Polar subscription is missing or invalid';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('polar-subscription'), pg_catalog.hashtext(v_subscription_id)
  );
  insert into public.polar_webhook_events (webhook_id, event_type)
    values (p_webhook_id, p_event_type) on conflict (webhook_id) do nothing;
  if not found then return 'duplicate'; end if;

  v_order_id := nullif(p_event_data ->> 'id', '');
  if v_order_id is null then raise exception 'Paid order ID is missing'; end if;
  if exists (select 1 from public.credit_grants where polar_order_id = v_order_id) then
    v_result := 'order_already_granted';
  else
    select * into v_existing from public.user_subscriptions
      where polar_subscription_id = v_subscription_id;
    v_user_id := coalesce(
      v_existing.user_id,
      nullif(coalesce(p_event_data -> 'customer' ->> 'external_id', p_event_data -> 'metadata' ->> 'app_user_id'), '')::uuid
    );
    if v_user_id is null then raise exception 'Could not map paid Polar order to an application user'; end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('generation-credit-reservation'), pg_catalog.hashtext(v_user_id::text)
    );

    v_billing_reason := p_event_data ->> 'billing_reason';
    v_granted_at := coalesce(nullif(p_event_data ->> 'created_at', '')::timestamptz, pg_catalog.now());
    case p_product_key
      when 'start' then v_credits := 20; v_high_limit := 0;
      when 'standard' then v_credits := 100; v_high_limit := 0;
      when 'premium' then v_credits := 150; v_high_limit := 5;
      else raise exception 'Paid order product is not mapped to a configured product';
    end case;
    if v_billing_reason is distinct from 'subscription_create'
      and v_billing_reason is distinct from 'subscription_cycle' then
      v_result := 'ignored_billing_reason';
    else
      v_period_start := coalesce(
        nullif(v_subscription ->> 'current_period_start', '')::timestamptz, v_existing.current_period_start
      );
      v_period_end := coalesce(
        nullif(v_subscription ->> 'current_period_end', '')::timestamptz, v_existing.current_period_end
      );
      if v_period_start is null or v_period_end is null or v_period_end <= v_granted_at then
        raise exception 'Subscription period is missing or invalid on paid order';
      end if;

      if v_existing.polar_subscription_id is null then
        insert into public.user_subscriptions (
          polar_subscription_id, user_id, product_key, pending_product_key, status, current_period_start,
          current_period_end, cancel_at_period_end, polar_modified_at, updated_at
        ) values (
          v_subscription_id, v_user_id, v_current_product, v_current_pending, v_current ->> 'status',
          (v_current ->> 'current_period_start')::timestamptz, (v_current ->> 'current_period_end')::timestamptz,
          (v_current ->> 'cancel_at_period_end')::boolean, v_version, pg_catalog.now()
        );
      elsif v_version = v_existing.polar_modified_at and (
        v_current_product is distinct from v_existing.product_key
        or v_current_pending is distinct from v_existing.pending_product_key
        or v_current ->> 'status' is distinct from v_existing.status
        or (v_current ->> 'current_period_start')::timestamptz is distinct from v_existing.current_period_start
        or (v_current ->> 'current_period_end')::timestamptz is distinct from v_existing.current_period_end
        or (v_current ->> 'cancel_at_period_end')::boolean is distinct from v_existing.cancel_at_period_end
      ) then
        raise exception 'Conflicting Polar subscription snapshots have the same modification time';
      elsif v_existing.polar_modified_at is null or v_version > v_existing.polar_modified_at then
        update public.user_subscriptions
          set product_key = v_current_product, pending_product_key = v_current_pending,
              status = v_current ->> 'status',
              current_period_start = (v_current ->> 'current_period_start')::timestamptz,
              current_period_end = (v_current ->> 'current_period_end')::timestamptz,
              cancel_at_period_end = (v_current ->> 'cancel_at_period_end')::boolean,
              polar_modified_at = v_version, updated_at = pg_catalog.now()
          where polar_subscription_id = v_subscription_id;
      end if;

      select * into v_existing from public.user_subscriptions where polar_subscription_id = v_subscription_id;
      v_expiry := v_period_end;
      if v_existing.status in ('past_due', 'canceled', 'paused', 'unpaid', 'trial_ended', 'incomplete_expired') then
        update public.credit_grants
          set expires_at = least(coalesce(expires_at, pg_catalog.now()), pg_catalog.now()),
              updated_at = pg_catalog.now()
          where polar_subscription_id = v_subscription_id
            and (expires_at is null or expires_at > pg_catalog.now());
        v_expiry := least(v_expiry, pg_catalog.now());
      end if;
      insert into public.credit_grants (
        user_id, polar_order_id, polar_subscription_id, product_key,
        credits_granted, credits_remaining, high_limit, high_used, granted_at, expires_at
      ) values (
        v_user_id, v_order_id, v_subscription_id, p_product_key,
        v_credits, v_credits, v_high_limit, 0, v_granted_at, v_expiry
      );
      v_result := 'granted';
    end if;
  end if;

  update public.polar_webhook_events
    set order_id = v_order_id, result = v_result, processed_at = pg_catalog.now()
    where webhook_id = p_webhook_id;
  return v_result;
end;
$$;

revoke all on function public.process_polar_webhook(text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.process_polar_webhook(text, text, jsonb, text, text) to service_role;

create function public.billing_subscription_ordering_ready()
returns boolean
language sql
security definer
set search_path = ''
as $$ select auth.role() = 'service_role' $$;
revoke all on function public.billing_subscription_ordering_ready() from public, anon, authenticated;
grant execute on function public.billing_subscription_ordering_ready() to service_role;
