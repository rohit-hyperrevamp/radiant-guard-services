-- Attendance card: anyone who may upload a card (Attendance edit) may also remove it, so a
-- wrong file can be taken off and replaced. Covers the row and the private file.
DROP POLICY IF EXISTS "attendance cards delete" ON public.attendance_card_copies;
CREATE POLICY "attendance cards delete" ON public.attendance_card_copies FOR DELETE TO authenticated
  USING ((SELECT public.current_user_module_access('attendance', 'edit'))
         AND EXISTS (SELECT 1 FROM public.units u WHERE u.id = attendance_card_copies.unit_id));
DROP POLICY IF EXISTS "attendance cards files delete" ON storage.objects;
CREATE POLICY "attendance cards files delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'attendance-cards' AND (SELECT public.current_user_module_access('attendance', 'edit')));
