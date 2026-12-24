create table public.credit_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  polar_order_id text not null unique,
  polar_subscription_id text,
  product_key text not null check (product_key in ('start', 'standard', 'premium', 'topup')),
  credits_granted integer not null check (credits_granted > 0),
  credits_remaining integer not null check (credits_remaining >= 0 and credits_remaining <= credits_granted),
  high_limit integer not null default 0 check (high_limit >= 0),
  high_used integer not null default 0 check (high_used >= 0 and high_used <= high_limit),
  granted_at timestamptz not null,
  expires_at timestamptz,
  refund_status text not null default 'none'
    check (refund_status in ('none', 'revoked', 'manual_review')),
  refunded_at timestamptz,
  updated_at timestamptz not null default now()
);

create index credit_grants_user_fifo_idx
  on public.credit_grants (user_id, granted_at, id)
  where credits_remaining > 0;

create index credit_grants_subscription_idx
  on public.credit_grants (polar_subscription_id)
  where polar_subscription_id is not null;

create table public.user_subscriptions (
  polar_subscription_id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  product_key text not null check (product_key in ('start', 'standard', 'premium')),
  pending_product_key text check (pending_product_key in ('start', 'standard', 'premium')),
  status text not null,
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);

create unique index user_subscriptions_one_current_per_user_idx
  on public.user_subscriptions (user_id)
  where status in ('trialing', 'active', 'past_due');

create index user_subscriptions_user_period_idx
  on public.user_subscriptions (user_id, current_period_end desc);

create table public.generation_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  quality text not null check (quality in ('low', 'medium', 'high')),
  credits_reserved integer not null check (credits_reserved > 0),
  allocations jsonb not null,
  high_grant_id uuid references public.credit_grants (id) on delete set null,
  status text not null default 'reserved' check (status in ('reserved', 'succeeded', 'released')),
  created_at timestamptz not null default now(),
  lease_expires_at timestamptz not null default (now() + interval '15 minutes'),
  finished_at timestamptz
);

create index generation_credit_reservations_expiry_idx
  on public.generation_credit_reservations (user_id, lease_expires_at)
  where status = 'reserved';

create table public.polar_webhook_events (
  webhook_id text primary key,
  event_type text not null,
  order_id text,
  result text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table public.credit_grants enable row level security;
alter table public.user_subscriptions enable row level security;
alter table public.generation_credit_reservations enable row level security;
alter table public.polar_webhook_events enable row level security;

revoke all on table public.credit_grants from public, anon, authenticated;
revoke all on table public.user_subscriptions from public, anon, authenticated;
revoke all on table public.generation_credit_reservations from public, anon, authenticated;
revoke all on table public.polar_webhook_events from public, anon, authenticated;

grant all on table public.credit_grants to service_role;
grant all on table public.user_subscriptions to service_role;
grant all on table public.generation_credit_reservations to service_role;
grant all on table public.polar_webhook_events to service_role;

create or replace function public.release_generation_credit_reservation(p_reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation public.generation_credit_reservations%rowtype;
  v_allocation jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;

  select * into v_reservation
    from public.generation_credit_reservations
    where id = p_reservation_id
    for update;

  if not found or v_reservation.status <> 'reserved' then
    return false;
  end if;

  for v_allocation in
    select value from pg_catalog.jsonb_array_elements(v_reservation.allocations)
  loop
    update public.credit_grants
      set credits_remaining = least(
            credits_granted,
            credits_remaining + (v_allocation ->> 'credits')::integer
          ),
          updated_at = pg_catalog.now()
      where id = (v_allocation ->> 'grant_id')::uuid
        and user_id = v_reservation.user_id
        and refund_status = 'none';
  end loop;

  if v_reservation.high_grant_id is not null then
    update public.credit_grants
      set high_used = greatest(0, high_used - 1),
          updated_at = pg_catalog.now()
      where id = v_reservation.high_grant_id
        and user_id = v_reservation.user_id;
  end if;

  update public.generation_credit_reservations
    set status = 'released', finished_at = pg_catalog.now()
    where id = v_reservation.id;

  return true;
end;
$$;

create or replace function public.reserve_generation_credits(p_user_id uuid, p_quality text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cost integer;
  v_balance integer;
  v_remaining integer;
  v_take integer;
  v_grant record;
  v_expired record;
  v_high_grant_id uuid;
  v_reservation_id uuid;
  v_allocations jsonb := '[]'::jsonb;
  v_high_remaining integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;

  if p_user_id is null then
    return pg_catalog.jsonb_build_object('status', 'unauthenticated');
  end if;

  v_cost := case p_quality
    when 'low' then 1
    when 'medium' then 2
    when 'high' then 5
    else null
  end;
  if v_cost is null then
    return pg_catalog.jsonb_build_object('status', 'invalid_quality');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('generation-credit-reservation'),
    pg_catalog.hashtext(p_user_id::text)
  );

  for v_expired in
    select id
      from public.generation_credit_reservations
      where user_id = p_user_id
        and status = 'reserved'
        and lease_expires_at <= pg_catalog.now()
      for update
  loop
    perform public.release_generation_credit_reservation(v_expired.id);
  end loop;

  select coalesce(sum(credits_remaining), 0)::integer
    into v_balance
    from public.credit_grants
    where user_id = p_user_id
      and credits_remaining > 0
      and refund_status = 'none'
      and (expires_at is null or expires_at > pg_catalog.now());

  if v_balance < v_cost then
    return pg_catalog.jsonb_build_object(
      'status', 'insufficient_credits',
      'balance', v_balance,
      'required', v_cost
    );
  end if;

  if p_quality = 'high' then
    select id into v_high_grant_id
      from public.credit_grants
      where user_id = p_user_id
        and high_used < high_limit
        and refund_status = 'none'
        and (expires_at is null or expires_at > pg_catalog.now())
      order by granted_at, id
      limit 1
      for update;

    if v_high_grant_id is null then
      return pg_catalog.jsonb_build_object('status', 'high_limit', 'high_remaining', 0);
    end if;
  end if;

  v_remaining := v_cost;
  for v_grant in
    select id, credits_remaining
      from public.credit_grants
      where user_id = p_user_id
        and credits_remaining > 0
        and refund_status = 'none'
        and (expires_at is null or expires_at > pg_catalog.now())
      order by granted_at, id
      for update
  loop
    exit when v_remaining = 0;
    v_take := least(v_remaining, v_grant.credits_remaining);

    update public.credit_grants
      set credits_remaining = credits_remaining - v_take,
          updated_at = pg_catalog.now()
      where id = v_grant.id;

    v_allocations := v_allocations || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('grant_id', v_grant.id, 'credits', v_take)
    );
    v_remaining := v_remaining - v_take;
  end loop;

  if v_remaining <> 0 then
    raise exception 'Credit balance changed during reservation';
  end if;

  if v_high_grant_id is not null then
    update public.credit_grants
      set high_used = high_used + 1,
          updated_at = pg_catalog.now()
      where id = v_high_grant_id;
  end if;

  insert into public.generation_credit_reservations (
    user_id, quality, credits_reserved, allocations, high_grant_id
  )
  values (p_user_id, p_quality, v_cost, v_allocations, v_high_grant_id)
  returning id into v_reservation_id;

  select coalesce(sum(high_limit - high_used), 0)::integer
    into v_high_remaining
    from public.credit_grants
    where user_id = p_user_id
      and refund_status = 'none'
      and (expires_at is null or expires_at > pg_catalog.now());

  return pg_catalog.jsonb_build_object(
    'status', 'reserved',
    'id', v_reservation_id,
    'credits', v_cost,
    'high_remaining', v_high_remaining
  );
end;
$$;

create or replace function public.record_generated_image_with_credits(
  p_reservation_id uuid,
  p_image jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation public.generation_credit_reservations%rowtype;
  v_user_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;

  select * into v_reservation
    from public.generation_credit_reservations
    where id = p_reservation_id
    for update;

  if not found
    or v_reservation.status <> 'reserved'
    or v_reservation.lease_expires_at <= pg_catalog.now()
  then
    return false;
  end if;

  v_user_id := (p_image ->> 'user_id')::uuid;
  if v_user_id is distinct from v_reservation.user_id
    or p_image ->> 'quality' is distinct from v_reservation.quality
    or p_image ->> 'storage_provider' is distinct from 'r2'
  then
    raise exception 'Image metadata does not match the credit reservation';
  end if;

  insert into public.generated_images (
    id, user_id, storage_path, prompt, mode, aspect_ratio, storage_provider,
    provider_output_url, prediction_id, resolution, quality, content_type, size_bytes
  )
  values (
    (p_image ->> 'id')::uuid,
    v_user_id,
    p_image ->> 'storage_path',
    p_image ->> 'prompt',
    p_image ->> 'mode',
    p_image ->> 'aspect_ratio',
    p_image ->> 'storage_provider',
    p_image ->> 'provider_output_url',
    p_image ->> 'prediction_id',
    p_image ->> 'resolution',
    p_image ->> 'quality',
    p_image ->> 'content_type',
    (p_image ->> 'size_bytes')::bigint
  );

  update public.generation_credit_reservations
    set status = 'succeeded', finished_at = pg_catalog.now()
    where id = v_reservation.id;

  return true;
end;
$$;

create or replace function public.get_billing_summary(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance integer;
  v_high_remaining integer;
  v_subscription public.user_subscriptions%rowtype;
  v_has_subscription boolean := false;
  v_expired record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;
  if p_user_id is null then
    raise exception 'User ID is required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('generation-credit-reservation'),
    pg_catalog.hashtext(p_user_id::text)
  );

  for v_expired in
    select id
      from public.generation_credit_reservations
      where user_id = p_user_id
        and status = 'reserved'
        and lease_expires_at <= pg_catalog.now()
      for update
  loop
    perform public.release_generation_credit_reservation(v_expired.id);
  end loop;

  select coalesce(sum(credits_remaining), 0)::integer
    into v_balance
    from public.credit_grants
    where user_id = p_user_id
      and credits_remaining > 0
      and refund_status = 'none'
      and (expires_at is null or expires_at > pg_catalog.now());

  select coalesce(sum(high_limit - high_used), 0)::integer
    into v_high_remaining
    from public.credit_grants
    where user_id = p_user_id
      and refund_status = 'none'
      and (expires_at is null or expires_at > pg_catalog.now());

  select * into v_subscription
    from public.user_subscriptions
    where user_id = p_user_id
    order by current_period_end desc, updated_at desc
    limit 1;
  v_has_subscription := found;

  return pg_catalog.jsonb_build_object(
    'balance', v_balance,
    'high_remaining', v_high_remaining,
    'plan', case
      when v_has_subscription
        and v_subscription.status in ('trialing', 'active')
        and v_subscription.current_period_end > pg_catalog.now()
      then v_subscription.product_key
      else null
    end,
    'subscription_status', case when v_has_subscription then v_subscription.status else null end,
    'current_period_end', case when v_has_subscription then v_subscription.current_period_end else null end,
    'cancel_at_period_end', case when v_has_subscription then v_subscription.cancel_at_period_end else false end,
    'pending_plan', case when v_has_subscription then v_subscription.pending_product_key else null end
  );
end;
$$;

create or replace function public.get_current_subscription_for_user(p_user_id uuid)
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

  select * into v_subscription
    from public.user_subscriptions
    where user_id = p_user_id
      and status in ('trialing', 'active', 'past_due')
      and current_period_end > pg_catalog.now()
    order by current_period_end desc, updated_at desc
    limit 1;

  if not found then
    return null;
  end if;

  return pg_catalog.jsonb_build_object(
    'polar_subscription_id', v_subscription.polar_subscription_id,
    'product_key', v_subscription.product_key,
    'pending_product_key', v_subscription.pending_product_key,
    'status', v_subscription.status,
    'current_period_end', v_subscription.current_period_end,
    'cancel_at_period_end', v_subscription.cancel_at_period_end
  );
end;
$$;

create or replace function public.process_polar_webhook(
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
  v_user_id uuid;
  v_known_user_id uuid;
  v_order_id text;
  v_subscription_id text;
  v_subscription jsonb;
  v_product_key text := p_product_key;
  v_pending_product_key text := p_pending_product_key;
  v_credits integer;
  v_high_limit integer;
  v_granted_at timestamptz;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_status text;
  v_billing_reason text;
  v_result text;
  v_grant public.credit_grants%rowtype;
  v_known_subscription public.user_subscriptions%rowtype;
  v_event_inserted boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;
  if p_webhook_id is null or p_event_type is null then
    raise exception 'Webhook identity and event type are required';
  end if;

  insert into public.polar_webhook_events (webhook_id, event_type)
    values (p_webhook_id, p_event_type)
    on conflict (webhook_id) do nothing;
  v_event_inserted := found;
  if not v_event_inserted then
    return 'duplicate';
  end if;

  if p_event_type = 'order.paid' then
    v_order_id := p_event_data ->> 'id';
    if v_order_id is null then
      raise exception 'Paid order ID is missing';
    end if;

    if exists (select 1 from public.credit_grants where polar_order_id = v_order_id) then
      v_result := 'order_already_granted';
    else
      v_subscription := coalesce(p_event_data -> 'subscription', '{}'::jsonb);
      v_subscription_id := coalesce(
        nullif(p_event_data ->> 'subscription_id', ''),
        nullif(v_subscription ->> 'id', '')
      );

      if v_subscription_id is not null then
        select user_id into v_known_user_id
          from public.user_subscriptions
          where polar_subscription_id = v_subscription_id;
      end if;

      v_user_id := coalesce(
        v_known_user_id,
        nullif(
          coalesce(
            p_event_data -> 'customer' ->> 'external_id',
            p_event_data -> 'metadata' ->> 'app_user_id'
          ),
          ''
        )::uuid
      );
      if v_user_id is null then
        raise exception 'Could not map paid Polar order to an application user';
      end if;

      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext('generation-credit-reservation'),
        pg_catalog.hashtext(v_user_id::text)
      );

      v_billing_reason := p_event_data ->> 'billing_reason';
      v_granted_at := coalesce(
        nullif(p_event_data ->> 'created_at', '')::timestamptz,
        pg_catalog.now()
      );

      case v_product_key
        when 'start' then
          v_credits := 20;
          v_high_limit := 0;
          if v_billing_reason is distinct from 'subscription_create'
            and v_billing_reason is distinct from 'subscription_cycle'
          then
            v_credits := null;
          end if;
        when 'standard' then
          v_credits := 100;
          v_high_limit := 0;
          if v_billing_reason is distinct from 'subscription_create'
            and v_billing_reason is distinct from 'subscription_cycle'
          then
            v_credits := null;
          end if;
        when 'premium' then
          v_credits := 150;
          v_high_limit := 5;
          if v_billing_reason is distinct from 'subscription_create'
            and v_billing_reason is distinct from 'subscription_cycle'
          then
            v_credits := null;
          end if;
        when 'topup' then
          v_credits := 50;
          v_high_limit := 5;
          if v_billing_reason is distinct from 'purchase' then
            v_credits := null;
          end if;
        else
          raise exception 'Paid order product is not mapped to a configured product';
      end case;

      if v_credits is null then
        v_result := 'ignored_billing_reason';
      else
        if v_product_key <> 'topup' then
          if v_subscription_id is null then
            raise exception 'Subscription ID is missing from paid subscription order';
          end if;

          select * into v_known_subscription
            from public.user_subscriptions
            where polar_subscription_id = v_subscription_id;

          v_period_start := coalesce(
            nullif(v_subscription ->> 'current_period_start', '')::timestamptz,
            v_known_subscription.current_period_start
          );
          v_period_end := coalesce(
            nullif(v_subscription ->> 'current_period_end', '')::timestamptz,
            v_known_subscription.current_period_end
          );
          v_status := coalesce(
            nullif(v_subscription ->> 'status', ''),
            v_known_subscription.status,
            'active'
          );
          if v_period_start is null or v_period_end is null or v_period_end <= v_granted_at then
            raise exception 'Subscription period is missing or invalid on paid order';
          end if;

          insert into public.user_subscriptions (
            polar_subscription_id, user_id, product_key, status,
            current_period_start, current_period_end, cancel_at_period_end, updated_at
          )
          values (
            v_subscription_id, v_user_id, v_product_key, v_status,
            v_period_start, v_period_end,
            coalesce((v_subscription ->> 'cancel_at_period_end')::boolean, false),
            pg_catalog.now()
          )
          on conflict (polar_subscription_id) do update
            set user_id = excluded.user_id,
                product_key = excluded.product_key,
                status = excluded.status,
                current_period_start = excluded.current_period_start,
                current_period_end = excluded.current_period_end,
                cancel_at_period_end = excluded.cancel_at_period_end,
                updated_at = excluded.updated_at;
        else
          v_period_end := null;
        end if;

        insert into public.credit_grants (
          user_id, polar_order_id, polar_subscription_id, product_key,
          credits_granted, credits_remaining, high_limit, high_used,
          granted_at, expires_at
        )
        values (
          v_user_id, v_order_id,
          case when v_product_key = 'topup' then null else v_subscription_id end,
          v_product_key, v_credits, v_credits, v_high_limit, 0,
          v_granted_at, v_period_end
        );
        v_result := 'granted';
      end if;
    end if;

  elsif p_event_type = 'order.refunded' then
    v_order_id := p_event_data ->> 'id';
    if v_order_id is null then
      raise exception 'Refunded order ID is missing';
    end if;

    select * into v_grant
      from public.credit_grants
      where polar_order_id = v_order_id
      for update;
    if not found then
      raise exception 'Refunded order has no matching credit grant';
    end if;

    if p_event_data ->> 'status' = 'refunded'
      and pg_catalog.now() <= v_grant.granted_at + interval '7 days'
      and v_grant.credits_remaining = v_grant.credits_granted
      and v_grant.high_used = 0
    then
      update public.credit_grants
        set credits_remaining = 0,
            high_used = high_limit,
            refund_status = 'revoked',
            refunded_at = pg_catalog.now(),
            updated_at = pg_catalog.now()
        where id = v_grant.id;
      v_result := 'refund_revoked_unused_credits';
    else
      update public.credit_grants
        set credits_remaining = 0,
            high_used = high_limit,
            refund_status = 'manual_review',
            refunded_at = pg_catalog.now(),
            updated_at = pg_catalog.now()
        where id = v_grant.id;
      v_result := 'refund_requires_manual_review';
    end if;

  elsif p_event_type = 'subscription.updated' then
    v_subscription_id := p_event_data ->> 'id';
    if v_subscription_id is null then
      raise exception 'Subscription ID is missing';
    end if;

    if coalesce(p_event_data ->> 'status', '') = 'incomplete' then
      v_result := 'ignored_incomplete_subscription';
    else
      select user_id into v_known_user_id
        from public.user_subscriptions
        where polar_subscription_id = v_subscription_id;

      v_user_id := coalesce(
        v_known_user_id,
        nullif(
          coalesce(
            p_event_data -> 'customer' ->> 'external_id',
            p_event_data -> 'metadata' ->> 'app_user_id'
          ),
          ''
        )::uuid
      );
      if v_user_id is null then
        raise exception 'Could not map Polar subscription to an application user';
      end if;

      if v_product_key is null and v_known_user_id is not null then
        select product_key into v_product_key
          from public.user_subscriptions
          where polar_subscription_id = v_subscription_id;
      end if;
      if v_product_key not in ('start', 'standard', 'premium') then
        raise exception 'Subscription product is not mapped to a configured plan';
      end if;

      v_period_start := nullif(p_event_data ->> 'current_period_start', '')::timestamptz;
      v_period_end := nullif(p_event_data ->> 'current_period_end', '')::timestamptz;
      v_status := coalesce(nullif(p_event_data ->> 'status', ''), 'incomplete');
      if v_period_start is null or v_period_end is null then
        raise exception 'Subscription period is missing';
      end if;

      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext('generation-credit-reservation'),
        pg_catalog.hashtext(v_user_id::text)
      );

      insert into public.user_subscriptions (
        polar_subscription_id, user_id, product_key, pending_product_key,
        status, current_period_start, current_period_end, cancel_at_period_end, updated_at
      )
      values (
        v_subscription_id, v_user_id, v_product_key,
        case when v_pending_product_key in ('start', 'standard', 'premium') then v_pending_product_key else null end,
        v_status, v_period_start, v_period_end,
        coalesce((p_event_data ->> 'cancel_at_period_end')::boolean, false),
        pg_catalog.now()
      )
      on conflict (polar_subscription_id) do update
        set user_id = excluded.user_id,
            product_key = excluded.product_key,
            pending_product_key = excluded.pending_product_key,
            status = excluded.status,
            current_period_start = excluded.current_period_start,
            current_period_end = excluded.current_period_end,
            cancel_at_period_end = excluded.cancel_at_period_end,
            updated_at = excluded.updated_at;

      if v_status in ('past_due', 'canceled', 'paused', 'unpaid', 'trial_ended', 'incomplete_expired') then
        update public.credit_grants
          set expires_at = least(coalesce(expires_at, pg_catalog.now()), pg_catalog.now()),
              updated_at = pg_catalog.now()
          where polar_subscription_id = v_subscription_id
            and (expires_at is null or expires_at > pg_catalog.now());
      end if;

      v_result := 'subscription_updated';
    end if;
  else
    v_result := 'ignored_event';
  end if;

  update public.polar_webhook_events
    set order_id = v_order_id,
        result = v_result,
        processed_at = pg_catalog.now()
    where webhook_id = p_webhook_id;

  return v_result;
end;
$$;

revoke all on function public.release_generation_credit_reservation(uuid) from public, anon, authenticated;
revoke all on function public.reserve_generation_credits(uuid, text) from public, anon, authenticated;
revoke all on function public.record_generated_image_with_credits(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.get_billing_summary(uuid) from public, anon, authenticated;
revoke all on function public.get_current_subscription_for_user(uuid) from public, anon, authenticated;
revoke all on function public.process_polar_webhook(text, text, jsonb, text, text) from public, anon, authenticated;

grant execute on function public.release_generation_credit_reservation(uuid) to service_role;
grant execute on function public.reserve_generation_credits(uuid, text) to service_role;
grant execute on function public.record_generated_image_with_credits(uuid, jsonb) to service_role;
grant execute on function public.get_billing_summary(uuid) to service_role;
grant execute on function public.get_current_subscription_for_user(uuid) to service_role;
grant execute on function public.process_polar_webhook(text, text, jsonb, text, text) to service_role;
