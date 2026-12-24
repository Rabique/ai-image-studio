alter table public.generated_images
  add column if not exists storage_provider text not null default 'supabase'
    check (storage_provider in ('supabase', 'r2')),
  add column if not exists provider_output_url text,
  add column if not exists prediction_id text,
  add column if not exists resolution text,
  add column if not exists seed bigint,
  add column if not exists quality text,
  add column if not exists content_type text,
  add column if not exists size_bytes bigint check (size_bytes > 0);
