-- How the Extra Duty line is shown on the invoice: per day (Duty x day rate) or per hour (hours x hourly rate).
-- Presentation only - the amount is identical either way. NULL = default (per day; contract roles with a genuine
-- hourly ED rate keep their hourly line).
ALTER TABLE public.client_contracts ADD COLUMN IF NOT EXISTS invoice_ed_unit text;
ALTER TABLE public.client_contracts DROP CONSTRAINT IF EXISTS client_contracts_invoice_ed_unit_chk;
ALTER TABLE public.client_contracts ADD CONSTRAINT client_contracts_invoice_ed_unit_chk
  CHECK (invoice_ed_unit IS NULL OR invoice_ed_unit = ANY (ARRAY['days','hours']));
COMMENT ON COLUMN public.client_contracts.invoice_ed_unit IS 'Invoice Extra Duty line unit: days | hours | NULL (default days; hourly ED roles stay hourly). Display only.';
