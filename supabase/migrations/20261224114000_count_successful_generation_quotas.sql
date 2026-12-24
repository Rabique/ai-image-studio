drop function public.reserve_image_generation(uuid);

alter table public.image_generation_attempts
  add column status text not null default 'reserved'
    check (status in ('reserved', 'succeeded')),
  add column lease_expires_at timestamptz not null default (now() + interval '10 minutes'),
  add column completed_at timestamptz;

create or replace function public.reserve_image_generation(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := pg_catalog.date_trunc('day', pg_catalog.now() at time zone 'UTC') at time zone 'UTC';
  v_attempt_id bigint;
  v_user_count integer;
  v_global_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;

  if p_user_id is null then
    return pg_catalog.jsonb_build_object('status', 'unauthenticated');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('image-generation-daily-quota'), 0);

  delete from public.image_generation_attempts
    where attempted_at < v_day_start
      or (status = 'reserved' and lease_expires_at <= pg_catalog.now());

  select count(*)::integer into v_global_count
    from public.image_generation_attempts
    where attempted_at >= v_day_start
      and (status = 'succeeded' or (status = 'reserved' and lease_expires_at > pg_catalog.now()));
  if v_global_count >= 50 then
    return pg_catalog.jsonb_build_object('status', 'global_limit');
  end if;

  select count(*)::integer into v_user_count
    from public.image_generation_attempts
    where user_id = p_user_id
      and attempted_at >= v_day_start
      and (status = 'succeeded' or (status = 'reserved' and lease_expires_at > pg_catalog.now()));
  if v_user_count >= 5 then
    return pg_catalog.jsonb_build_object('status', 'user_limit');
  end if;

  insert into public.image_generation_attempts (user_id)
    values (p_user_id)
    returning id into v_attempt_id;
  return pg_catalog.jsonb_build_object('status', 'reserved', 'id', v_attempt_id::text);
end;
$$;

create or replace function public.finish_image_generation(p_attempt_id bigint, p_succeeded boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role is required';
  end if;

  if p_succeeded then
    update public.image_generation_attempts
      set status = 'succeeded', completed_at = pg_catalog.now()
      where id = p_attempt_id and status = 'reserved' and lease_expires_at > pg_catalog.now();
    return found;
  end if;

  delete from public.image_generation_attempts where id = p_attempt_id;
  return found;
end;
$$;

revoke all on function public.reserve_image_generation(uuid) from public, anon, authenticated;
grant execute on function public.reserve_image_generation(uuid) to service_role;
revoke all on function public.finish_image_generation(bigint, boolean) from public, anon, authenticated;
grant execute on function public.finish_image_generation(bigint, boolean) to service_role;
