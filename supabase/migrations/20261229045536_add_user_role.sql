create type public.user_role as enum ('user', 'admin');

alter table public.users
  add column role public.user_role not null default 'user';

do $$
begin
  if has_column_privilege('authenticated', 'public.users', 'role', 'UPDATE')
    or has_column_privilege('authenticated', 'public.users', 'role', 'INSERT')
    or has_column_privilege('anon', 'public.users', 'role', 'UPDATE')
    or has_column_privilege('anon', 'public.users', 'role', 'INSERT') then
    raise exception 'User roles must not be writable by application users';
  end if;
end;
$$;
