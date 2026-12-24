-- Invoice stage on other people's open screens: a final invoice generated or reopened reaches the
-- registers and dashboards (batched, at most one refresh every 30 s). About 1,400 rows a month;
-- each viewer still receives only rows the table's own access rules allow.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                  WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'final_invoice_units') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.final_invoice_units;
  END IF;
END $$;
