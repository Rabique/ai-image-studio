insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'generated-images',
  'generated-images',
  false,
  20971520,
  array['image/png', 'image/jpeg', 'image/webp']
);

create policy generated_images_storage_select_own
  on storage.objects for select to authenticated
  using (
    bucket_id = 'generated-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy generated_images_storage_insert_own
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'generated-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy generated_images_storage_delete_own
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'generated-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create table public.generated_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null unique,
  prompt text not null check (char_length(prompt) between 1 and 500),
  mode text not null check (mode in ('create', 'edit')),
  aspect_ratio text not null check (aspect_ratio in ('1:1', '2:3', '3:2', '16:9')),
  created_at timestamptz not null default now(),
  constraint generated_images_owner_path check (split_part(storage_path, '/', 1) = user_id::text)
);

create index generated_images_user_created_at_idx
  on public.generated_images (user_id, created_at desc);

alter table public.generated_images enable row level security;
revoke all on table public.generated_images from public, anon, authenticated;
grant select, insert on table public.generated_images to authenticated;

create policy generated_images_select_own
  on public.generated_images for select to authenticated
  using ((select auth.uid()) = user_id);

create policy generated_images_insert_own
  on public.generated_images for insert to authenticated
  with check ((select auth.uid()) = user_id);
