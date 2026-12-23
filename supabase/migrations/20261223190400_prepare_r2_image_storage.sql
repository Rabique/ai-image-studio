alter table public.generated_images
  add column storage_provider text not null default 'supabase'
    check (storage_provider in ('supabase', 'r2')),
  add column provider_output_url text,
  add column prediction_id text,
  add column resolution text,
  add column seed bigint,
  add column quality text,
  add column content_type text,
  add column size_bytes bigint check (size_bytes > 0);
