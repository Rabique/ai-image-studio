alter table public.users
  alter column role drop default,
  alter column role drop not null;
