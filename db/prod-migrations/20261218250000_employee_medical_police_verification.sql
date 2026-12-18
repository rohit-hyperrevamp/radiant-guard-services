-- Medical fitness certificate and police verification per employee (owner 18-Dec).
-- Pages Payroll keeps these as scanned documents (dates, no typed number), so the number is optional.
alter table public.candidates
  add column if not exists medical_certificate_no text,
  add column if not exists medical_certificate_date date,
  add column if not exists medical_certificate_valid_till date,
  add column if not exists police_verification_no text,
  add column if not exists police_verification_date date,
  add column if not exists police_verification_valid_till date,
  add column if not exists pages_employee_id integer;
comment on column public.candidates.pages_employee_id is 'Pages Payroll internal employee id (source of imported details).';
