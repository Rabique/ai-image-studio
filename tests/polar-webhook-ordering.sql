-- Run only against an isolated test database after applying the billing migrations.
begin;

do $$
declare
  v_user_id uuid := '00000000-0000-4000-8000-000000000001';
  v_second_user_id uuid := '00000000-0000-4000-8000-000000000002';
  v_base jsonb;
  v_resumed jsonb;
  v_canceled jsonb;
  v_order jsonb;
  v_result text;
  v_subscription public.user_subscriptions%rowtype;
  v_grant public.credit_grants%rowtype;
  v_revision text;
begin
  if has_function_privilege('service_role', 'public.process_polar_webhook_legacy(text,text,jsonb,text,text)', 'execute')
    or not has_function_privilege('service_role', 'public.process_polar_webhook(text,text,jsonb,text,text)', 'execute') then
    raise exception 'Webhook ordering can be bypassed by service_role';
  end if;
  insert into auth.users (id) values (v_user_id);
  v_base := jsonb_build_object(
    'id', 'test-subscription', 'status', 'active',
    'customer', jsonb_build_object('external_id', v_user_id),
    'current_period_start', '2099-01-01T00:00:00Z',
    'current_period_end', '2099-02-01T00:00:00Z',
    'created_at', '2026-01-01T00:00:00Z',
    'modified_at', '2026-01-02T00:00:00Z',
    'cancel_at_period_end', true
  );
  v_resumed := v_base || '{"modified_at":"2026-01-04T00:00:00Z","cancel_at_period_end":false}'::jsonb;
  v_canceled := v_resumed || '{"modified_at":"2026-01-05T00:00:00Z","status":"canceled"}'::jsonb;

  perform public.process_polar_webhook('test-1', 'subscription.updated', v_base, 'premium', null);
  perform public.process_polar_webhook('test-2', 'subscription.updated', v_resumed, 'premium', null);
  v_result := public.process_polar_webhook(
    'test-3', 'subscription.updated',
    v_base || '{"modified_at":"2026-01-03T00:00:00Z","status":"canceled"}'::jsonb,
    'premium', null
  );
  select * into strict v_subscription from public.user_subscriptions where polar_subscription_id = 'test-subscription';
  if v_result <> 'ignored_stale_subscription' or v_subscription.status <> 'active'
    or v_subscription.cancel_at_period_end then
    raise exception 'An older cancellation overwrote the resumed subscription';
  end if;

  v_order := jsonb_build_object(
    'id', 'test-order-1', 'subscription_id', 'test-subscription', 'subscription', v_base,
    'customer', jsonb_build_object('external_id', v_user_id),
    'billing_reason', 'subscription_create', 'created_at', '2099-01-02T00:00:00Z',
    'app_current_subscription', v_resumed, 'app_current_product_key', 'premium',
    'app_current_pending_product_key', null
  );
  v_result := public.process_polar_webhook('test-4', 'order.paid', v_order, 'premium', null);
  select * into strict v_subscription from public.user_subscriptions where polar_subscription_id = 'test-subscription';
  select * into strict v_grant from public.credit_grants where polar_order_id = 'test-order-1';
  if v_result <> 'granted' or v_subscription.cancel_at_period_end or v_grant.credits_remaining <> 150
    or v_grant.expires_at <> '2099-02-01T00:00:00Z'::timestamptz then
    raise exception 'A delayed paid order altered the subscription or credit grant';
  end if;
  if public.process_polar_webhook('test-4', 'order.paid', v_order, 'premium', null) <> 'duplicate'
    or public.process_polar_webhook('test-5', 'order.paid', v_order, 'premium', null) <> 'order_already_granted' then
    raise exception 'A duplicate payment was not handled idempotently';
  end if;

  perform public.process_polar_webhook('test-6', 'subscription.updated', v_canceled, 'premium', null);
  perform public.process_polar_webhook('test-7', 'subscription.updated', v_resumed, 'premium', null);
  v_order := v_order || jsonb_build_object('id', 'test-order-2', 'app_current_subscription', v_canceled);
  perform public.process_polar_webhook('test-8', 'order.paid', v_order, 'premium', null);
  select * into strict v_subscription from public.user_subscriptions where polar_subscription_id = 'test-subscription';
  select * into strict v_grant from public.credit_grants where polar_order_id = 'test-order-2';
  if v_subscription.status <> 'canceled' or v_grant.expires_at > now() then
    raise exception 'A delayed event restored access after cancellation';
  end if;

  begin
    perform public.process_polar_webhook(
      'test-9', 'subscription.updated', v_canceled || '{"status":"active"}'::jsonb, 'premium', null
    );
    raise exception 'A conflicting snapshot was accepted';
  exception when raise_exception then
    if sqlerrm = 'A conflicting snapshot was accepted' then raise; end if;
  end;

  insert into auth.users (id) values (v_second_user_id);
  v_order := jsonb_build_object(
    'id', 'test-order-3', 'subscription_id', 'test-subscription-2',
    'subscription', v_base || '{"id":"test-subscription-2"}'::jsonb,
    'customer', jsonb_build_object('external_id', v_second_user_id),
    'billing_reason', 'subscription_cycle', 'created_at', '2099-01-02T00:00:00Z',
    'app_current_subscription', v_resumed || '{"id":"test-subscription-2"}'::jsonb,
    'app_current_product_key', 'premium', 'app_current_pending_product_key', null
  );
  perform public.process_polar_webhook('test-10', 'order.paid', v_order, 'standard', null);
  select * into strict v_subscription from public.user_subscriptions where polar_subscription_id = 'test-subscription-2';
  select * into strict v_grant from public.credit_grants where polar_order_id = 'test-order-3';
  if v_subscription.product_key <> 'premium' or v_grant.product_key <> 'standard' or v_grant.credits_remaining <> 100 then
    raise exception 'Current subscription and paid order products were confused';
  end if;

  select sync_revision::text into v_revision from public.user_subscriptions
    where polar_subscription_id = 'test-subscription-2';
  v_result := public.reconcile_polar_subscription(
    v_second_user_id, v_revision, v_resumed || '{"id":"test-subscription-2"}'::jsonb,
    'premium', 'standard'
  );
  if v_result <> 'reconciled' then raise exception 'Pending plan was not reconciled'; end if;
  if public.reconcile_polar_subscription(
    v_second_user_id, v_revision, v_resumed || '{"id":"test-subscription-2"}'::jsonb,
    'premium', null
  ) <> 'retry' then raise exception 'Stale synchronization was accepted'; end if;
  select sync_revision::text into v_revision from public.user_subscriptions
    where polar_subscription_id = 'test-subscription-2';
  if public.reconcile_polar_subscription(
    v_user_id, v_revision, v_resumed || '{"id":"test-subscription-2"}'::jsonb,
    'premium', null
  ) <> 'retry' then raise exception 'Another user reconciled the subscription'; end if;
  begin
    perform public.reconcile_polar_subscription(
      v_second_user_id, v_revision,
      v_resumed || '{"id":"test-subscription-2","status":"canceled"}'::jsonb, 'premium', null
    );
    raise exception 'An equal-version status conflict was accepted';
  exception when raise_exception then
    if sqlerrm = 'An equal-version status conflict was accepted' then raise; end if;
  end;
  perform public.process_polar_webhook(
    'test-pending-stale', 'subscription.updated',
    v_resumed || '{"id":"test-subscription-2"}'::jsonb, 'premium', null
  );
  select * into strict v_subscription from public.user_subscriptions where polar_subscription_id = 'test-subscription-2';
  if v_subscription.pending_product_key <> 'standard' then
    raise exception 'Equal-version webhook overwrote a reconciled pending plan';
  end if;
  v_order := v_order || '{"id":"test-order-pending"}'::jsonb;
  if public.process_polar_webhook('test-order-pending', 'order.paid', v_order, 'standard', null) <> 'granted' then
    raise exception 'Equal-version paid order was not processed';
  end if;
  select * into strict v_subscription from public.user_subscriptions where polar_subscription_id = 'test-subscription-2';
  if v_subscription.pending_product_key <> 'standard' then
    raise exception 'Equal-version paid order overwrote a reconciled pending plan';
  end if;

  v_order := jsonb_build_object(
    'id', 'test-topup', 'customer', jsonb_build_object('external_id', v_second_user_id),
    'billing_reason', 'purchase', 'created_at', now()
  );
  if public.process_polar_webhook('test-11', 'order.paid', v_order, 'topup', null) <> 'granted' then
    raise exception 'Top-up credit handling changed';
  end if;
  if public.process_polar_webhook(
    'test-12', 'order.refunded', '{"id":"test-topup","status":"refunded"}'::jsonb, 'topup', null
  ) <> 'refund_revoked_unused_credits' then
    raise exception 'Top-up refund handling changed';
  end if;
end;
$$;

rollback;
