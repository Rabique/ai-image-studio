create table public.plan_credit_settings (
  product_key text not null check (product_key in ('start', 'standard', 'premium')),
  effective_at timestamptz not null default clock_timestamp(),
  credits integer not null check (credits between 1 and 1000000),
  changed_by uuid references public.users (id) on delete set null,
  primary key (product_key, effective_at)
);

insert into public.plan_credit_settings (product_key, effective_at, credits) values
  ('start', '-infinity', 20),
  ('standard', '-infinity', 100),
  ('premium', '-infinity', 150);

alter table public.plan_credit_settings enable row level security;
revoke all on public.plan_credit_settings from public, anon, authenticated;
grant select, insert on public.plan_credit_settings to service_role;

create table public.plan_price_operations (
  id uuid primary key default gen_random_uuid(),
  environment text not null check (environment in ('sandbox', 'production')),
  product_key text not null check (product_key in ('start', 'standard', 'premium')),
  requested_price integer not null check (requested_price >= 0),
  original_price_id text not null,
  initiated_by uuid references public.users (id) on delete set null,
  started_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  outcome text check (outcome in ('confirmed', 'reviewed'))
);
create unique index plan_price_operations_pending_idx
  on public.plan_price_operations (environment, product_key) where completed_at is null;
alter table public.plan_price_operations enable row level security;
revoke all on public.plan_price_operations from public, anon, authenticated;
grant select, insert, update on public.plan_price_operations to service_role;

create function public.apply_plan_credit_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_credits integer;
begin
  if new.product_key in ('start', 'standard', 'premium') then
    select credits into v_credits from public.plan_credit_settings
      where product_key = new.product_key and effective_at <= new.granted_at
      order by effective_at desc limit 1;
    if v_credits is null then raise exception 'Plan credit settings are missing'; end if;
    new.credits_granted := v_credits;
    new.credits_remaining := v_credits;
  end if;
  return new;
end;
$$;

revoke all on function public.apply_plan_credit_settings() from public, anon, authenticated, service_role;
create trigger credit_grants_apply_plan_settings
before insert on public.credit_grants
for each row execute function public.apply_plan_credit_settings();
