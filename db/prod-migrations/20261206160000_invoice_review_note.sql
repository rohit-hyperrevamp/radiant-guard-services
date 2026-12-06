-- Internal invoice review note per site + period (kept on the period's attendance sheet, next to the uploaded
-- real/Tally invoice). Shown highlighted on the invoice page so anyone opening a final invoice sees why it differs
-- from the client's real invoice (e.g. duties differ while rates and the attendance card agree). Never printed.
alter table public.attendance_sheets add column if not exists invoice_review_note text;
alter table public.attendance_sheets add column if not exists invoice_review_note_at timestamptz;
