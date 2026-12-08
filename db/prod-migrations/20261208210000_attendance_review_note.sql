-- Internal attendance review note per site + period (kept on the period's attendance sheet), shown under the
-- Attendance card on the attendance, payroll and invoice pages: why the portal attendance differs from the
-- client's card / real invoice, or what still needs checking. Never printed or billed.
alter table public.attendance_sheets add column if not exists attendance_review_note text;
alter table public.attendance_sheets add column if not exists attendance_review_note_at timestamptz;
