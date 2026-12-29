-- Run only against an isolated test database after all migrations.
begin;

do $$
declare
  v_user_id uuid := '00000000-0000-4000-8000-000000000003';
  v_subscription jsonb;
  v_order jsonb;
  v_grant public.credit_grants%rowtype;
begin
  if has_table_privilege('authenticated', 'public.plan_credit_settings', 'insert')
    or has_table_privilege('authenticated', 'public.plan_price_operations', 'select') then
    raise exception 'Plan settings are accessible to ordinary users';
  end if;
  insert into auth.users (id) values (v_user_id);
  insert into public.plan_credit_settings (product_key, effective_at, credits)
    values ('standard', '2099-01-15T00:00:00Z', 125);
  v_subscription := jsonb_build_object(
    'id', 'admin-test-sub', 'status', 'active',
    'customer', jsonb_build_object('external_id', v_user_id),
    'current_period_start', '2099-01-01T00:00:00Z',
    'current_period_end', '2099-03-01T00:00:00Z',
    'created_at', '2099-01-01T00:00:00Z',
    'modified_at', '2099-01-01T00:00:00Z',
    'cancel_at_period_end', false
  );
  v_order := jsonb_build_object(
    'id', 'admin-test-old-order', 'subscription_id', 'admin-test-sub', 'subscription', v_subscription,
    'customer', jsonb_build_object('external_id', v_user_id),
    'billing_reason', 'subscription_create', 'created_at', '2099-01-10T00:00:00Z',
    'app_current_subscription', v_subscription, 'app_current_product_key', 'standard',
    'app_current_pending_product_key', null
  );
  perform public.process_polar_webhook('admin-test-old', 'order.paid', v_order, 'standard', null);
  select * into strict v_grant from public.credit_grants where polar_order_id = 'admin-test-old-order';
  if v_grant.credits_granted <> 100 or v_grant.credits_remaining <> 100 then
    raise exception 'Delayed older order must use the previous credit setting';
  end if;
  v_order := v_order || '{"id":"admin-test-new-order","created_at":"2099-01-20T00:00:00Z"}'::jsonb;
  perform public.process_polar_webhook('admin-test-new', 'order.paid', v_order, 'standard', null);
  select * into strict v_grant from public.credit_grants where polar_order_id = 'admin-test-new-order';
  if v_grant.credits_granted <> 125 or v_grant.credits_remaining <> 125 then
    raise exception 'New order must use the updated credit setting';
  end if;
  if public.process_polar_webhook('admin-test-new-duplicate', 'order.paid', v_order, 'standard', null) <> 'order_already_granted' then
    raise exception 'An order was granted more than once';
  end if;
end;
$$;
rollback;
