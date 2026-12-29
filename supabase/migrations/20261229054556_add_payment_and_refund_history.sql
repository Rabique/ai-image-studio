create table public.payment_history (
  polar_environment text not null check (polar_environment in ('sandbox', 'production')),
  polar_order_id text not null,
  user_id uuid references public.users (id) on delete set null,
  polar_customer_id text not null,
  polar_subscription_id text,
  polar_product_id text,
  product_name text,
  billing_reason text not null,
  status text not null,
  paid boolean not null,
  currency text not null,
  subtotal_amount bigint not null,
  discount_amount bigint not null,
  net_amount bigint not null,
  tax_amount bigint not null,
  total_amount bigint not null,
  due_amount bigint not null,
  refunded_amount bigint not null,
  refunded_tax_amount bigint not null,
  provider_created_at timestamptz not null,
  provider_updated_at timestamptz not null,
  synced_at timestamptz not null default now(),
  primary key (polar_environment, polar_order_id),
  unique (polar_environment, polar_order_id, user_id)
);

create index payment_history_user_created_idx
  on public.payment_history (user_id, provider_created_at desc);
create index payment_history_created_idx
  on public.payment_history (provider_created_at desc);

create table public.refund_requests (
  id uuid primary key default gen_random_uuid(),
  polar_environment text not null,
  polar_order_id text not null,
  user_id uuid references public.users (id) on delete set null,
  reason text not null check (char_length(trim(reason)) between 1 and 2000),
  requested_amount bigint check (requested_amount > 0),
  status text not null default 'pending'
    check (status in ('pending', 'reviewing', 'approved', 'rejected', 'canceled')),
  resolution_note text,
  resolved_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (polar_environment, polar_order_id)
    references public.payment_history (polar_environment, polar_order_id),
  foreign key (polar_environment, polar_order_id, user_id)
    references public.payment_history (polar_environment, polar_order_id, user_id)
    deferrable initially deferred
);

create index refund_requests_status_created_idx
  on public.refund_requests (status, created_at desc);
create index refund_requests_user_created_idx
  on public.refund_requests (user_id, created_at desc);

create table public.polar_refunds (
  polar_environment text not null check (polar_environment in ('sandbox', 'production')),
  polar_refund_id text not null,
  polar_order_id text not null,
  refund_request_id uuid references public.refund_requests (id) on delete set null,
  status text not null,
  reason text not null,
  currency text not null,
  amount bigint not null,
  tax_amount bigint not null,
  provider_created_at timestamptz not null,
  provider_updated_at timestamptz not null,
  synced_at timestamptz not null default now(),
  primary key (polar_environment, polar_refund_id)
);

create index polar_refunds_order_idx
  on public.polar_refunds (polar_environment, polar_order_id);
create index polar_refunds_request_idx
  on public.polar_refunds (refund_request_id)
  where refund_request_id is not null;

alter table public.payment_history enable row level security;
alter table public.refund_requests enable row level security;
alter table public.polar_refunds enable row level security;

revoke all on public.payment_history, public.refund_requests, public.polar_refunds
  from public, anon, authenticated;
grant all on public.payment_history, public.refund_requests, public.polar_refunds to service_role;

create function public.sync_polar_billing_snapshot(
  p_environment text,
  p_kind text,
  p_data jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text;
  v_order_id text;
  v_user_id uuid;
  v_external_id text;
  v_metadata_user_id text;
  v_request_id uuid;
  v_created_at timestamptz;
  v_updated_at timestamptz;
  v_existing_order public.payment_history%rowtype;
  v_existing_refund public.polar_refunds%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;
  if p_environment not in ('sandbox', 'production') or p_environment is null
    or p_kind not in ('order', 'refund') or p_kind is null
    or jsonb_typeof(p_data) is distinct from 'object' then
    raise exception 'Invalid Polar billing snapshot';
  end if;

  v_id := nullif(p_data ->> 'id', '');
  v_created_at := nullif(p_data ->> 'created_at', '')::timestamptz;
  v_updated_at := coalesce(nullif(p_data ->> 'modified_at', '')::timestamptz, v_created_at);
  if v_id is null or v_created_at is null or v_updated_at is null then
    raise exception 'Polar billing snapshot identity or timestamp is missing';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('polar-billing-' || p_kind),
    pg_catalog.hashtext(p_environment || ':' || v_id)
  );

  if p_kind = 'order' then
    v_external_id := nullif(p_data -> 'customer' ->> 'external_id', '');
    v_metadata_user_id := nullif(p_data -> 'metadata' ->> 'app_user_id', '');
    if v_external_id is not null and v_metadata_user_id is not null
      and v_external_id <> v_metadata_user_id then
      raise exception 'Polar customer and order user identities disagree';
    end if;
    v_external_id := coalesce(v_external_id, v_metadata_user_id);
    if v_external_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select id into v_user_id from public.users where id = v_external_id::uuid;
    end if;

    select * into v_existing_order from public.payment_history
      where polar_environment = p_environment and polar_order_id = v_id;
    if found and v_updated_at < v_existing_order.provider_updated_at then return 'stale'; end if;
    if found and v_existing_order.user_id is not null and v_user_id is not null
      and v_existing_order.user_id <> v_user_id then
      raise exception 'Polar order user identity changed';
    end if;
    if found and v_updated_at = v_existing_order.provider_updated_at
      and (v_existing_order.polar_customer_id, v_existing_order.polar_subscription_id,
        v_existing_order.polar_product_id, v_existing_order.product_name, v_existing_order.billing_reason,
        v_existing_order.status, v_existing_order.paid, v_existing_order.currency,
        v_existing_order.subtotal_amount, v_existing_order.discount_amount, v_existing_order.net_amount,
        v_existing_order.tax_amount, v_existing_order.total_amount, v_existing_order.due_amount,
        v_existing_order.refunded_amount, v_existing_order.refunded_tax_amount, v_existing_order.provider_created_at)
        is distinct from (nullif(p_data ->> 'customer_id', ''), nullif(p_data ->> 'subscription_id', ''),
          nullif(p_data ->> 'product_id', ''), nullif(p_data -> 'product' ->> 'name', ''),
          nullif(p_data ->> 'billing_reason', ''), p_data ->> 'status', (p_data ->> 'paid')::boolean,
          p_data ->> 'currency', (p_data ->> 'subtotal_amount')::bigint,
          (p_data ->> 'discount_amount')::bigint, (p_data ->> 'net_amount')::bigint,
          (p_data ->> 'tax_amount')::bigint, (p_data ->> 'total_amount')::bigint,
          (p_data ->> 'due_amount')::bigint, (p_data ->> 'refunded_amount')::bigint,
          (p_data ->> 'refunded_tax_amount')::bigint, v_created_at) then
      raise exception 'Conflicting Polar order snapshots have the same timestamp';
    end if;

    insert into public.payment_history (
      polar_environment, polar_order_id, user_id, polar_customer_id, polar_subscription_id,
      polar_product_id, product_name, billing_reason, status, paid, currency,
      subtotal_amount, discount_amount, net_amount, tax_amount, total_amount, due_amount,
      refunded_amount, refunded_tax_amount, provider_created_at, provider_updated_at
    ) values (
      p_environment, v_id, v_user_id, nullif(p_data ->> 'customer_id', ''),
      nullif(p_data ->> 'subscription_id', ''), nullif(p_data ->> 'product_id', ''),
      nullif(p_data -> 'product' ->> 'name', ''), nullif(p_data ->> 'billing_reason', ''),
      nullif(p_data ->> 'status', ''), (p_data ->> 'paid')::boolean, nullif(p_data ->> 'currency', ''),
      (p_data ->> 'subtotal_amount')::bigint, (p_data ->> 'discount_amount')::bigint,
      (p_data ->> 'net_amount')::bigint, (p_data ->> 'tax_amount')::bigint,
      (p_data ->> 'total_amount')::bigint, (p_data ->> 'due_amount')::bigint,
      (p_data ->> 'refunded_amount')::bigint, (p_data ->> 'refunded_tax_amount')::bigint,
      v_created_at, v_updated_at
    )
    on conflict (polar_environment, polar_order_id) do update set
      user_id = coalesce(excluded.user_id, payment_history.user_id),
      polar_customer_id = excluded.polar_customer_id,
      polar_subscription_id = excluded.polar_subscription_id,
      polar_product_id = excluded.polar_product_id,
      product_name = excluded.product_name,
      billing_reason = excluded.billing_reason,
      status = excluded.status,
      paid = excluded.paid,
      currency = excluded.currency,
      subtotal_amount = excluded.subtotal_amount,
      discount_amount = excluded.discount_amount,
      net_amount = excluded.net_amount,
      tax_amount = excluded.tax_amount,
      total_amount = excluded.total_amount,
      due_amount = excluded.due_amount,
      refunded_amount = excluded.refunded_amount,
      refunded_tax_amount = excluded.refunded_tax_amount,
      provider_created_at = excluded.provider_created_at,
      provider_updated_at = excluded.provider_updated_at,
      synced_at = pg_catalog.now();
  else
    v_order_id := nullif(p_data ->> 'order_id', '');
    if v_order_id is null then raise exception 'Refund order ID is missing'; end if;
    if nullif(p_data -> 'metadata' ->> 'refund_request_id', '') is not null then
      v_request_id := (p_data -> 'metadata' ->> 'refund_request_id')::uuid;
      if not exists (
        select 1 from public.refund_requests
        where id = v_request_id and polar_environment = p_environment and polar_order_id = v_order_id
      ) then
        raise exception 'Refund request does not match the Polar order';
      end if;
    end if;
    select * into v_existing_refund from public.polar_refunds
      where polar_environment = p_environment and polar_refund_id = v_id;
    if found and v_updated_at < v_existing_refund.provider_updated_at then return 'stale'; end if;
    if found and (v_existing_refund.polar_order_id <> v_order_id
      or (v_existing_refund.refund_request_id is not null and v_request_id is not null
        and v_existing_refund.refund_request_id <> v_request_id)) then
      raise exception 'Polar refund order or request identity changed';
    end if;
    if found and v_updated_at = v_existing_refund.provider_updated_at
      and (v_existing_refund.status, v_existing_refund.reason, v_existing_refund.currency,
        v_existing_refund.amount, v_existing_refund.tax_amount, v_existing_refund.provider_created_at)
        is distinct from (p_data ->> 'status', p_data ->> 'reason', p_data ->> 'currency',
          (p_data ->> 'amount')::bigint, (p_data ->> 'tax_amount')::bigint, v_created_at) then
      raise exception 'Conflicting Polar refund snapshots have the same timestamp';
    end if;
    insert into public.polar_refunds (
      polar_environment, polar_refund_id, polar_order_id, refund_request_id,
      status, reason, currency, amount, tax_amount, provider_created_at, provider_updated_at
    ) values (
      p_environment, v_id, v_order_id, v_request_id,
      nullif(p_data ->> 'status', ''), nullif(p_data ->> 'reason', ''),
      nullif(p_data ->> 'currency', ''), (p_data ->> 'amount')::bigint,
      (p_data ->> 'tax_amount')::bigint, v_created_at, v_updated_at
    )
    on conflict (polar_environment, polar_refund_id) do update set
      polar_order_id = excluded.polar_order_id,
      refund_request_id = coalesce(excluded.refund_request_id, polar_refunds.refund_request_id),
      status = excluded.status,
      reason = excluded.reason,
      currency = excluded.currency,
      amount = excluded.amount,
      tax_amount = excluded.tax_amount,
      provider_created_at = excluded.provider_created_at,
      provider_updated_at = excluded.provider_updated_at,
      synced_at = pg_catalog.now();
  end if;
  return 'synced';
end;
$$;

revoke all on function public.sync_polar_billing_snapshot(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.sync_polar_billing_snapshot(text, text, jsonb) to service_role;
