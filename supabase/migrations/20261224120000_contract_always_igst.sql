-- "Always IGST" on a contract (owner 24-Dec, L&T Telangana and Goa): invoiced from Radiant's default GST
-- registration (Maharashtra) with IGST even where Radiant is registered in the client's own state.
-- The older 'igst' value (saved on hundreds of imported contracts) keeps its meaning: decided by state.
ALTER TABLE public.client_contracts DROP CONSTRAINT IF EXISTS client_contracts_gst_option_check;
ALTER TABLE public.client_contracts ADD CONSTRAINT client_contracts_gst_option_check
  CHECK (gst_option = ANY (ARRAY['csgst'::text, 'igst'::text, 'none'::text, 'igst_always'::text]));
