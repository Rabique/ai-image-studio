-- Run only against an isolated test database after applying the user role migration.
begin;

select set_config('test.user_id', gen_random_uuid()::text, true);
insert into auth.users (id) values (current_setting('test.user_id')::uuid);

do $$
begin
  if (select role from public.users where id = current_setting('test.user_id')::uuid) is distinct from 'user'::public.user_role then
    raise exception 'New users must have the user role';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', current_setting('test.user_id'), true);
set local role authenticated;

do $$
declare
  affected integer;
begin
  begin
    update public.users set role = 'admin' where id = current_setting('test.user_id')::uuid;
    raise exception 'Authenticated users can modify their own role';
  exception when insufficient_privilege then
    null;
  end;

  update public.users set full_name = 'Updated name' where id = current_setting('test.user_id')::uuid;
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'Authenticated users can no longer update their profile';
  end if;
end;
$$;

reset role;
update public.users set role = 'admin' where id = current_setting('test.user_id')::uuid;
update auth.users set raw_user_meta_data = '{"full_name":"Updated from auth"}'::jsonb
where id = current_setting('test.user_id')::uuid;

do $$
begin
  if (select role from public.users where id = current_setting('test.user_id')::uuid) is distinct from 'admin'::public.user_role then
    raise exception 'Auth profile synchronization must preserve the admin role';
  end if;
end;
$$;

rollback;
