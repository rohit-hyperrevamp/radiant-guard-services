-- Compare view saves the card's sequence and the sheet total in check_summary; the table had
-- insert/read/delete policies but none for UPDATE, so those saves were refused. Same right as
-- uploading/removing a card: Attendance edit, on a site the person can see.
drop policy if exists "attendance cards update" on public.attendance_card_copies;
create policy "attendance cards update" on public.attendance_card_copies
  for update to authenticated
  using ((select public.current_user_module_access('attendance'::text, 'edit'::text))
         and exists (select 1 from public.units u where u.id = attendance_card_copies.unit_id))
  with check ((select public.current_user_module_access('attendance'::text, 'edit'::text))
         and exists (select 1 from public.units u where u.id = attendance_card_copies.unit_id));
