-- Run only against an isolated test database after applying all migrations.
begin;

select set_config('request.jwt.claim.role', 'service_role', true);

do $$
declare
  v_user_id uuid := gen_random_uuid();
  v_other_user_id uuid := gen_random_uuid();
  v_request_id uuid := gen_random_uuid();
  v_order jsonb;
  v_refund jsonb;
  v_failed boolean;
begin
  if has_table_privilege('authenticated', 'public.payment_history', 'SELECT')
    or has_table_privilege('authenticated', 'public.refund_requests', 'INSERT')
    or has_function_privilege('authenticated', 'public.sync_polar_billing_snapshot(text,text,jsonb)', 'EXECUTE') then
    raise exception 'Billing history is exposed to authenticated users';
  end if;

  insert into auth.users (id) values (v_user_id), (v_other_user_id);
  v_order := jsonb_build_object(
    'id', 'test-order', 'created_at', '2026-01-01T00:00:00Z',
    'modified_at', '2026-01-02T00:00:00Z', 'customer_id', 'customer',
    'customer', jsonb_build_object('external_id', v_user_id),
    'metadata', jsonb_build_object('app_user_id', v_user_id),
    'product_id', 'product', 'product', jsonb_build_object('name', 'Top-up'),
    'subscription_id', null, 'billing_reason', 'purchase', 'status', 'paid', 'paid', true,
    'currency', 'krw', 'subtotal_amount', 10000, 'discount_amount', 0,
    'net_amount', 10000, 'tax_amount', 0, 'total_amount', 10000, 'due_amount', 10000,
    'refunded_amount', 0, 'refunded_tax_amount', 0
  );
  if public.sync_polar_billing_snapshot('sandbox', 'order', v_order) <> 'synced'
    or public.sync_polar_billing_snapshot('sandbox', 'order', v_order) <> 'synced' then
    raise exception 'Order synchronization is not idempotent';
  end if;
  if not exists (
    select 1 from public.payment_history
    where polar_order_id = 'test-order' and user_id = v_user_id and total_amount = 10000
  ) then raise exception 'Order details were not saved'; end if;

  perform public.sync_polar_billing_snapshot('sandbox', 'order',
    v_order || '{"modified_at":"2026-01-03T00:00:00Z","status":"partially_refunded","refunded_amount":3000}'::jsonb);
  if public.sync_polar_billing_snapshot('sandbox', 'order', v_order) <> 'stale'
    or (select status from public.payment_history where polar_order_id = 'test-order') <> 'partially_refunded' then
    raise exception 'An older order snapshot overwrote the latest state';
  end if;
  v_failed := false;
  begin
    perform public.sync_polar_billing_snapshot('sandbox', 'order',
      v_order || '{"modified_at":"2026-01-03T00:00:00Z","status":"paid","refunded_amount":0}'::jsonb);
  exception when raise_exception then v_failed := true;
  end;
  if not v_failed then raise exception 'Conflicting order snapshots were accepted'; end if;

  insert into public.refund_requests (id, polar_environment, polar_order_id, user_id, reason)
    values (v_request_id, 'sandbox', 'test-order', v_user_id, 'Test request');
  v_refund := jsonb_build_object(
    'id', 'test-refund', 'order_id', 'test-order', 'created_at', '2026-01-04T00:00:00Z',
    'modified_at', '2026-01-04T00:00:00Z', 'status', 'pending',
    'reason', 'customer_request', 'currency', 'krw', 'amount', 3000, 'tax_amount', 0,
    'metadata', jsonb_build_object('refund_request_id', v_request_id)
  );
  perform public.sync_polar_billing_snapshot('sandbox', 'refund', v_refund);
  perform public.sync_polar_billing_snapshot('sandbox', 'refund',
    v_refund || '{"modified_at":"2026-01-05T00:00:00Z","status":"succeeded"}'::jsonb);
  if public.sync_polar_billing_snapshot('sandbox', 'refund', v_refund) <> 'stale'
    or not exists (
      select 1 from public.polar_refunds
      where polar_refund_id = 'test-refund' and refund_request_id = v_request_id and status = 'succeeded'
    )
    or (select status from public.refund_requests where id = v_request_id) <> 'pending' then
    raise exception 'Refund state or request linkage is incorrect';
  end if;
  perform public.sync_polar_billing_snapshot('sandbox', 'refund',
    v_refund || '{"id":"test-refund-2","metadata":{},"amount":2000}'::jsonb);
  if (select count(*) from public.polar_refunds where polar_order_id = 'test-order') <> 2 then
    raise exception 'Multiple partial refunds were not preserved';
  end if;
  v_failed := false;
  begin
    perform public.sync_polar_billing_snapshot('sandbox', 'refund',
      v_refund || '{"id":"wrong-order-refund","order_id":"different-order"}'::jsonb);
  exception when raise_exception then v_failed := true;
  end;
  if not v_failed then raise exception 'A refund was linked to the wrong order'; end if;

  v_failed := false;
  begin
    insert into public.refund_requests (polar_environment, polar_order_id, user_id, reason)
      values ('sandbox', 'test-order', v_other_user_id, 'Wrong owner');
    set constraints all immediate;
  exception when foreign_key_violation then v_failed := true;
  end;
  if not v_failed then raise exception 'A request was assigned to the wrong user'; end if;

  delete from auth.users where id = v_user_id;
  set constraints all immediate;
  if not exists (
    select 1 from public.payment_history where polar_order_id = 'test-order' and user_id is null
  ) or not exists (
    select 1 from public.refund_requests where id = v_request_id and user_id is null
  ) then raise exception 'Deleting a user did not preserve anonymized billing records'; end if;
end;
$$;

rollback;
