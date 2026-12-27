-- "?" help search: optional facts about a training video. Columns only, nothing is changed or removed;
-- the app reads them when they exist and works without them.
alter table public.training_modules
  add column if not exists problems text[],
  add column if not exists module_key text,
  add column if not exists page_path text;

comment on column public.training_modules.problems is 'Everyday problems this video solves, one per item, in English, Hindi and Hindi typed in English letters.';
comment on column public.training_modules.module_key is 'Access Control module it teaches, e.g. payroll, invoice, my_attendance (see HELP_TOPICS in src/lib/help-topics.ts).';
comment on column public.training_modules.page_path is 'Page it belongs to, e.g. /admin/payroll.';
