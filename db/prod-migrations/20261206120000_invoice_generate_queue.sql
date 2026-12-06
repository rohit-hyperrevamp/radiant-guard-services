-- Bulk final-invoice queue: sites checked against the client's real (Radiant/Tally) invoice and found equal.
-- The page /admin/invoice-bulk-generate recomputes each site live in the user's own session and only issues a final
-- invoice when the live taxable value still equals expected_taxable (within tolerance); generation itself goes through
-- the normal generate_final_invoice RPC, so numbering, permissions and invoice locks are unchanged.
create table if not exists public.invoice_generate_queue (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  expected_taxable numeric not null,
  source text,
  note text,
  generated_invoice_nos text,
  generated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (unit_id, period_start, period_end)
);

alter table public.invoice_generate_queue enable row level security;

drop policy if exists invoice_generate_queue_read on public.invoice_generate_queue;
create policy invoice_generate_queue_read on public.invoice_generate_queue
  for select to authenticated using (public.current_user_is_super_admin());

drop policy if exists invoice_generate_queue_mark on public.invoice_generate_queue;
create policy invoice_generate_queue_mark on public.invoice_generate_queue
  for update to authenticated using (public.current_user_is_super_admin()) with check (public.current_user_is_super_admin());

drop trigger if exists zz_audit on public.invoice_generate_queue;
create trigger zz_audit after insert or update or delete on public.invoice_generate_queue
  for each row execute function public.audit_row_change('Invoicing');
