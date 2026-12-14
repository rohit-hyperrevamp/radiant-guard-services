-- Owner 15-Dec (September focus): statutory fixes found in the processed September payslips.
-- 1) CLI273 (Aditi Tech, Gujarat): PT was a fixed ₹200, so people earning under ₹12,000 paid it.
--    Switch the PT line to the state slab (amount 0 = slab mode) and give the site its PT state.
-- 2) CLI4222 (L&T Kolhapur): employer ESIC tested coverage on full gross while employee ESIC used
--    Basic+DA (rate of wages) — make the employer line use the same coverage test.
-- Deductions/contribution conditions only: billing amounts stay as saved. Backups kept.
BEGIN;
CREATE TABLE public._bak_sep_statutory_20261215 AS
  SELECT cr.* FROM contract_resources cr JOIN client_contracts c ON c.id = cr.contract_id JOIN units u ON u.id = c.unit_id
   WHERE u.code IN ('CLI273', 'CLI4222') AND c.status = 'active';
CREATE TABLE public._bak_sep_statutory_units_20261215 AS SELECT * FROM units WHERE code = 'CLI273';
ALTER TABLE public._bak_sep_statutory_20261215 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public._bak_sep_statutory_units_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_sep_statutory_20261215, public._bak_sep_statutory_units_20261215 FROM anon, authenticated;

UPDATE contract_resources cr SET deductions = (
    SELECT jsonb_agg(CASE WHEN x->>'name' ~* 'professional\s*tax' THEN x || jsonb_build_object('amount', 0, 'state', 'Gujarat') ELSE x END ORDER BY o)
      FROM jsonb_array_elements(cr.deductions) WITH ORDINALITY AS t(x, o)), updated_at = now()
  FROM client_contracts c JOIN units u ON u.id = c.unit_id
 WHERE c.id = cr.contract_id AND u.code = 'CLI273' AND c.status = 'active'
   AND cr.deductions @? '$[*] ? (@.name like_regex "(?i)professional\\s*tax")';
UPDATE units SET pt_state = 'Gujarat' WHERE code = 'CLI273' AND coalesce(pt_state, '') = '';

UPDATE contract_resources cr SET employer_contributions = (
    SELECT jsonb_agg(CASE WHEN x->>'name' = 'ESIC' AND x->>'formulaExpression' = '(basic + da) * 0.0325'
                          THEN x || jsonb_build_object('esiLimitBasis', 'payrate', 'esiLimitOn', jsonb_build_array('basic', 'da')) ELSE x END ORDER BY o)
      FROM jsonb_array_elements(cr.employer_contributions) WITH ORDINALITY AS t(x, o)), updated_at = now()
  FROM client_contracts c JOIN units u ON u.id = c.unit_id
 WHERE c.id = cr.contract_id AND u.code = 'CLI4222' AND c.status = 'active';
COMMIT;
