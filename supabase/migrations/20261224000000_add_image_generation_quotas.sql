create table public.image_generation_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index image_generation_attempts_attempted_at_idx
  on public.image_generation_attempts (attempted_at);

create index image_generation_attempts_user_attempted_at_idx
  on public.image_generation_attempts (user_id, attempted_at);

alter table public.image_generation_attempts enable row level security;
revoke all on table public.image_generation_attempts from public, anon, authenticated;

create or replace function public.reserve_image_generation(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := pg_catalog.date_trunc('day', pg_catalog.now() at time zone 'UTC') at time zone 'UTC';
  v_user_count integer;
  v_global_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;

  if p_user_id is null then
    return 'unauthenticated';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('image-generation-daily-quota'), 0);

  delete from public.image_generation_attempts
    where attempted_at < v_day_start;

  select count(*)::integer into v_global_count
    from public.image_generation_attempts
    where attempted_at >= v_day_start;
  if v_global_count >= 50 then
    return 'global_limit';
  end if;

  select count(*)::integer into v_user_count
    from public.image_generation_attempts
    where user_id = p_user_id and attempted_at >= v_day_start;
  if v_user_count >= 5 then
    return 'user_limit';
  end if;

  insert into public.image_generation_attempts (user_id) values (p_user_id);
  return 'reserved';
end;
$$;

revoke all on function public.reserve_image_generation(uuid) from public, anon, authenticated;
grant execute on function public.reserve_image_generation(uuid) to service_role;
