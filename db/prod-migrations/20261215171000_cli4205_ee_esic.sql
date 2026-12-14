-- Owner 15-Dec: CLI4205 charged employer ESIC with no employee ESIC. Add the employee 0.75% share as a twin
-- of the saved employer line (same wage base, master "EE ESIC 0.75% (Basic + DA)"). Deductions only — billing unchanged.
BEGIN;
CREATE TABLE public._bak_cli4205_ee_esic_20261215 AS
  SELECT cr.* FROM contract_resources cr JOIN client_contracts c ON c.id = cr.contract_id JOIN units u ON u.id = c.unit_id
   WHERE u.code = 'CLI4205' AND c.status = 'active';
ALTER TABLE public._bak_cli4205_ee_esic_20261215 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._bak_cli4205_ee_esic_20261215 FROM anon, authenticated;
UPDATE contract_resources cr
   SET deductions = cr.deductions || jsonb_build_array(
         (SELECT x FROM jsonb_array_elements(cr.employer_contributions) x WHERE x->>'name' = 'ER ESIC 3.25% (Basic+DA)' LIMIT 1) || jsonb_build_object('name', 'EE ESIC 0.75% (Basic+DA)', 'percentage', 0.75,
                                  'costComponentId', 'cc161330-0001-4001-8001-000000000001',
                                  'amount', round(((SELECT x->>'amount' FROM jsonb_array_elements(cr.employer_contributions) x WHERE x->>'name' = 'ER ESIC 3.25% (Basic+DA)' LIMIT 1))::numeric * 0.75 / 3.25, 2))),
       updated_at = now()
  FROM client_contracts c JOIN units u ON u.id = c.unit_id
 WHERE c.id = cr.contract_id AND u.code = 'CLI4205' AND c.status = 'active'
   AND cr.employer_contributions @? '$[*] ? (@.name == "ER ESIC 3.25% (Basic+DA)")'
   AND NOT cr.deductions @? '$[*] ? (@.name like_regex "(?i)esi")';
COMMIT;
