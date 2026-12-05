-- Earlier uploads (retired "Uploaded sheets" store) can be removed from the Attendance card box,
-- under the same rule as attendance cards: Attendance edit + the unit visible to the user.
drop policy if exists att_uploads_delete on public.attendance_uploads;
create policy att_uploads_delete on public.attendance_uploads
  for delete to authenticated
  using (
    (select public.current_user_module_access('attendance'::text, 'edit'::text))
    and exists (select 1 from public.units u where u.id = attendance_uploads.unit_id)
  );

drop policy if exists att_uploads_obj_delete on storage.objects;
create policy att_uploads_obj_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'attendance-uploads'
    and (select public.current_user_module_access('attendance'::text, 'edit'::text))
  );
