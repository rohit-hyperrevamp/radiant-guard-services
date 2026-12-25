import { it } from "vitest";
import * as XLSX from "xlsx-js-style";
import { computePayrollUnitRows, type PayrollUnitSource } from "./payroll-engine";
import { withSalaryCopyOfBilling } from "./salary-structure";
import { evaluateExpression, validateExpression } from "./formula-engine";
import { buildBankLines, bankTotal, bankFileAoa } from "./bank-file";
import { computeInvoiceUnit, invoiceUnitTaxable } from "./invoice-engine";
import { DEFAULT_SPLIT } from "./invoice-split";
import { applyRecoveries } from "./employee-recoveries";
import { finalInvoiceGrandTotal, taxSplit } from "./gst-tax";
import { paymentStatus } from "./invoice-payments";
import { appendFileSync } from "node:fs"; const log = (n: string, v: unknown) => appendFileSync("/private/tmp/claude-501/s/745718559810/scratchpad/zz.out", n + " => " + JSON.stringify(v) + "\n");
const range = (a: string, b: string) => { const o: string[] = []; for (let t = Date.parse(a); t <= Date.parse(b); t += 864e5) o.push(new Date(t).toISOString().slice(0, 10)); return o; };
const PF = (n: string, x: object = {}) => ({ name: n, amount: 1800, formulaMode: "advanced", formulaExpression: "min(basic,15000)*0.12", ...x });
const res = (id: string, did: string, basic: number, o: any = {}) => ({ id, designation_id: did, quantity: 1, shift_hours: 8, components: [{ name: "Basic", amount: basic, includeInOt: true }], benefits: [], deductions: [], employer_contributions: [], payroll_day_base_id: "d26", billing_day_base_id: "d26", ot_basis: "components", ot_multiplier: 1, ...o });
const e = (d: string, did = "g", code = "P", ot = 0, sh = 8) => ({ candidate_id: "p", designation_id: did, entry_date: d, code, ot_hours: ot, shift_hours: sh });
const src = (entries: any[], resources: any[], o: any = {}): PayrollUnitSource => ({
  primary: [{ id: "p", employee_code: "T1", full_name: "Test", designation_id: "g", ...(o.person ?? {}) }], secondary: [], linkIds: [], attendedIds: [], people: new Map(), designations: new Map([["g", "Security Guard"], ["s", "Supervisor"]]),
  entries, codes: [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }, { code: "HD", counts_as_present: true, is_paid: true, day_value: 0.5 }, { code: "A", counts_as_present: false, is_paid: false, day_value: 0 }],
  periodContract: { id: "k", is_internal: false }, resources: resources.map(withSalaryCopyOfBilling), rateRevisions: (o.revs ?? []).map(withSalaryCopyOfBilling), additions: o.adds ?? [], deductions: o.deds ?? [], recoveries: o.recs ?? [],
  priorAttendance: async () => [], addTypes: [], pdbs: [{ id: "d26", method: "fixed_days", fixed_days: 26 }, { id: "act", method: "actual_days" }], hydrate: (x: any) => x, postingShifts: [], employeeWages: [], otherSitePt: new Map(), ptAllocated: new Map() } as any);
const run = async (n: string, a: string, b: string, s: PayrollUnitSource, unitId = "site") => {
  try {
    const r = await computePayrollUnitRows({ unitId, start: a, end: b, periodDates: range(a, b), ptState: null, ptPincode: null, epfCapEnabled: true, esiRoundUp: false, woAsPresent: false, unitPh: null, phConfig: null, ptSlabs: [], pincodeRanges: [], lwfRows: [] } as any, s);
    log(n, r.map((x: any) => ({ des: x.designation, p: x.totals.pDays, ot: x.totals.otDays, gross: x.wages?.earnedGross, ded: x.wages?.deductions?.map((d: any) => [d.name, d.amount]), er: x.wages?.employerContributions?.map((d: any) => [d.name, d.amount]), add: x.wages?.additions, net: x.wages?.netPay, short: x.wages?.shortfall, rec: x.recoveries, iss: x.calculationIssues.map((i: any) => i.detail.slice(0, 90)) })));
    return r;
  } catch (x) { log(n, "THROW " + (x as Error).message); }
};
const R = res("r1", "g", 26000);
const add = (o: any = {}) => ({ candidate_id: "p", addition_name: "Incentive", source_kind: "manual", amount: 1000, installments: 1, addition_date: "2026-11-05", counts_for_esi: true, ...o });
import { tallyBillingSheet, buildTallyVoucherRows } from "./tally-billing"; import { applyEmployeeAdditions } from "./payroll-calc";
it("z", async () => {
  await run("LEAVE 10 Nov", "2026-11-01", "2026-11-30", src(range("2026-11-01", "2026-11-20").map((d) => e(d)), [R], { person: { status: "inactive", is_enabled: false, exit_date: "2026-11-10", offboarded_at: "2026-11-10", last_working_date: "2026-11-10", offboarding_details: { last_working_date: "2026-11-10", lastWorkingDate: "2026-11-10", effectiveDate: "2026-11-10" } } }));
  const ws: any = (() => { const rows = buildTallyVoucherRows({ unit: { code: "C", name: "=1+1 & Co", billing_state: "Gujarat" }, companyState: "Gujarat", periodStart: "2026-11-01", periodEnd: "2026-11-30", serviceTypeName: "Security", lines: [{ qty: 26, rate: 1000.33, amount: 26008.58, monthly: 26000, branch: "=cmd", designation: "Guard", shiftHours: 8, headCount: 1, kind: "P Days", unitLabel: "Duty" }], roundToRupee: true } as any); return tallyBillingSheet(rows); })();
  log("tally", Object.entries(ws).filter(([, c]: any) => c && typeof c === "object" && (/^=|cmd/.test(String(c.v)) || c.f || typeof c.v === "number")).map(([k, c]: any) => [k, c.t, c.v, c.f]).slice(0, 25));
  const circ = src([e("2026-11-01")], [res("r", "g", 26000, { components: [{ name: "Basic", amount: 26000 }, { name: "Aaa", amount: 260, formulaMode: "advanced", formulaExpression: "bbb*0.5" }, { name: "Bbb", amount: 520, formulaMode: "advanced", formulaExpression: "aaa*0.5" }] })]);
  const r: any = await run("circ", "2026-11-01", "2026-11-30", circ); log("circ comps", r[0].wages.components.map((c: any) => [c.name, c.amount]));
});
