-- Training guides in English (default) and Hindi: one row, two files. The reader toggles English / हिंदी.
alter table public.training_modules
  add column if not exists title_hi text,
  add column if not exists description_hi text,
  add column if not exists file_path_hi text,
  add column if not exists file_name_hi text;

drop policy if exists training_files_role_read on storage.objects;
create policy training_files_role_read on storage.objects for select to authenticated
  using (bucket_id = 'training' and exists (
    select 1 from public.training_modules m
    where (m.file_path = objects.name or m.file_path_hi = objects.name) and m.is_active
      and (select public.is_current_employee_active())));
