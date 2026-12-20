-- Supabase review 20-Dec: each of these is an exact copy of another index on the same
-- table/columns that queries actually use; the copies had 0 scans. Dropping them saves
-- ~37 MB and one extra index write per row change. (Run outside a transaction.)
DROP INDEX CONCURRENTLY IF EXISTS public.idx_attendance_entries_unit_date;   -- = attendance_entries_unit_date_idx
DROP INDEX CONCURRENTLY IF EXISTS public.idx_candidate_units_unit_id;        -- = candidate_units_unit_idx
DROP INDEX CONCURRENTLY IF EXISTS public.idx_deductions_source_ref;          -- = deductions_source_ref_idx
DROP INDEX CONCURRENTLY IF EXISTS public.idx_fo_scope_candidate;             -- = field_officer_scope_candidate_idx
DROP INDEX CONCURRENTLY IF EXISTS public.idx_system_logs_created_at;         -- = system_logs_created_at_idx
