alter table public.generated_images
  drop constraint generated_images_aspect_ratio_check,
  add constraint generated_images_aspect_ratio_check
    check (aspect_ratio in ('1:1', '2:3', '3:2', '9:16', '16:9'));
