import { describe, expect, it } from "vitest";
import { computePayrollUnitRows, type PayrollUnitSource } from "./payroll-engine";
import { computeInvoiceUnit, invoiceUnitTaxable, type InvoiceGlobals, type InvoiceUnitData } from "./invoice-engine";
import { DEFAULT_SPLIT } from "./invoice-split";
import { weeklyOffPaidOn, weeklyOffRules } from "./weekly-off-paid";
import { contractResourceToRow, mapContractResourceRow } from "./contract-lines";
import { keepOldRate, rolePatch } from "./contract-role-change";
import { leavesWeeklyOffsOut } from "@/components/contracts/ResourceFormDialog";

// Owner 28-Dec: every role has its own "Weekly off (WO) is paid" switch for billing and for salary, both off by default.
const days = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
const OFF = new Set(["2026-09-06", "2026-09-13", "2026-09-20", "2026-09-27"]);
const codes = [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }, { code: "WO", counts_as_present: false, is_paid: false, day_value: 1 }];
const card = { components: [{ name: "Basic", amount: 30000 }], benefits: [], deductions: [], employer_contributions: [], payroll_day_base_id: "d30", billing_day_base_id: "d30", shift_hours: 8,
  salary_structure: { components: [{ name: "Basic", amount: 30000 }], benefits: [], deductions: [], employer_contributions: [] } };
// 26 Present + 4 weekly offs; ₹1,000 a day on both sides. `worked`: the first weekly off was worked (WO + 1 OT).
const entries = (did = "guard", id = "g1", worked = false) => days.map((d) => ({ candidate_id: id, designation_id: did, entry_date: d, code: OFF.has(d) ? "WO" : "P", ot_hours: worked && d === "2026-09-06" ? 1 : 0, shift_hours: 8, is_reliever: false }));
const person = (id = "g1", did = "guard") => ({ id, employee_code: id, full_name: id, designation_id: did });
type Setup = { role?: object; revisions?: object[]; whole?: boolean; worked?: boolean; second?: object };

const pay = async ({ role = {}, revisions = [], whole = false, worked, second }: Setup) => {
  const src = {
    primary: [person(), ...(second ? [person("g2", "sup")] : [])], secondary: [], linkIds: [], attendedIds: [], people: new Map(), designations: new Map([["guard", "Security Guard"], ["sup", "Supervisor"]]),
    entries: [...entries("guard", "g1", worked), ...(second ? entries("sup", "g2") : [])], codes, periodContract: { id: "c1", is_internal: false },
    resources: [{ id: "r1", designation_id: "guard", ot_basis: "components", ot_multiplier: 1, ...card, ...role }, ...(second ? [{ id: "r2", designation_id: "sup", ot_basis: "components", ot_multiplier: 1, ...card, ...second }] : [])],
    rateRevisions: revisions, additions: [], deductions: [], priorAttendance: async () => [], addTypes: [], pdbs: [{ id: "d30", method: "actual_days" }], hydrate: () => { throw new Error("no"); },
    postingShifts: [], employeeWages: [], otherSitePt: new Map(), ptAllocated: new Map(), lwfSites: new Map(),
  } as unknown as PayrollUnitSource;
  const rows = await computePayrollUnitRows({ unitId: "u1", start: days[0]!, end: days[29]!, periodDates: days, ptState: null, ptPincode: null, epfCapEnabled: true, esiRoundUp: false, woAsPresent: whole, unitPh: null, phConfig: null, ptSlabs: [], pincodeRanges: [], lwfRows: [] }, src);
  return rows.map((r) => [r.totals.tDays, r.wages?.earnedGross]);
};
const globals = { codes, pdbs: [{ id: "d30", method: "actual_days" }], bdbs: [{ id: "d30", method: "actual_days" }], designationNames: new Map([["guard", "Security Guard"], ["sup", "Supervisor"]]), masters: new Map(), publicHolidays: [], phTypeIds: new Set(), ptSlabs: [], pincodeRanges: [], lwfRows: [] } as unknown as InvoiceGlobals;
const bill = ({ role = {}, revisions = [], whole = false, worked }: Setup) => {
  const data = {
    unitId: "u1", start: days[0]!, end: days[29]!, unitCode: "C", customerName: "C", epfCapEnabled: true, ptState: null, ptPincode: null, unitPh: null, woAsPresent: whole, exactDayRate: false,
    primary: [person()], links: [], secondary: [], leavers: [], entries: entries("guard", "g1", worked), periodContract: { id: "c1", billing_type_id: null }, billingMode: "man_days",
    resources: [{ id: "r1", designation_id: "guard", quantity: 1, ot_basis: "components", ot_multiplier: 1, ...card, ...role }], revisions, additions: [], deductions: [],
  } as unknown as InvoiceUnitData;
  const result = computeInvoiceUnit(data, globals);
  return [result.rows.reduce((t, r) => t + r.totals.tDays, 0), invoiceUnitTaxable(result, { unitId: "u1", unitCode: "C", customerName: "C", invoiceSplit: DEFAULT_SPLIT, exactDayRate: false }, []).taxable];
};
const rev = (id: string, from: string | null, to: string | null, over: object) => ({ id, resource_id: "r1", status: to ? "expired" : "approved", effective_from: from, effective_to: to, ...card, ...over });

describe("weekly off paid: one switch for billing, one for salary", () => {
  it("off by default: 26 days on both sides, exactly as before", async () => {
    expect(await pay({})).toEqual([[26, 26000]]);
    expect(bill({})).toEqual([26, 26000]);
  });
  it("billing on, salary off: the client pays 30 days, the guard 26", async () => {
    const role = { billing_wo_paid: true, salary_wo_paid: false };
    expect(bill({ role })).toEqual([30, 30000]);
    expect(await pay({ role })).toEqual([[26, 26000]]);
  });
  it("salary on, billing off: the guard gets 30 days, the client pays 26", async () => {
    const role = { billing_wo_paid: false, salary_wo_paid: true };
    expect(bill({ role })).toEqual([26, 26000]);
    expect(await pay({ role })).toEqual([[30, 30000]]);
  });
  it("the contract-wide switch still covers both sides, and is never added twice", async () => {
    expect([bill({ whole: true }), await pay({ whole: true })]).toEqual([[30, 30000], [[30, 30000]]]);
    const role = { billing_wo_paid: true, salary_wo_paid: true };
    expect([bill({ whole: true, role }), await pay({ whole: true, role })]).toEqual([[30, 30000], [[30, 30000]]]);
  });
  it("only that designation: the supervisor beside the guard stays at 26", async () => {
    expect(await pay({ role: { salary_wo_paid: true }, second: {} })).toEqual([[30, 30000], [26, 26000]]);
  });
  it("a worked weekly off keeps its overtime on top", async () => {
    const role = { billing_wo_paid: true, salary_wo_paid: true };
    expect((await pay({ role, worked: true }))[0]![0]).toBe(31);
    expect(bill({ role, worked: true })[0]).toBe(31);
  });
  it("dated with the rate: on from 16 September pays only the two weekly offs after it; a rate without it uses the role's", async () => {
    const revisions = [rev("old", null, "2026-09-15", { billing_wo_paid: false, salary_wo_paid: false }), rev("new", "2026-09-16", null, { billing_wo_paid: true, salary_wo_paid: true })];
    const role = { billing_wo_paid: true, salary_wo_paid: true };
    expect(await pay({ role, revisions })).toEqual([[28, 28000]]);
    expect(bill({ role, revisions })).toEqual([28, 28000]);
    const plain = [rev("one", "2026-01-01", null, { billing_wo_paid: null, salary_wo_paid: null })];
    expect([bill({ role, revisions: plain }), await pay({ role, revisions: plain })]).toEqual([[30, 30000], [[30, 30000]]]);
  });
});

describe("weekly off rules for the sheet", () => {
  const roles = [{ id: "a", designation_id: "guard", shift_hours: 8, salary_wo_paid: true, billing_wo_paid: false }, { id: "b", designation_id: "guard", shift_hours: 12, salary_wo_paid: false, billing_wo_paid: false }];
  it("follows the side, the duty length and the designation's other spelling", () => {
    const salary = weeklyOffRules(roles, [], days[0]!, days[29]!, "salary");
    const on = (did: string, shift: number) => weeklyOffPaidOn(salary, did, shift, days[5]!, (id) => ({ guard: "Lady Security Guard", other: "Lady Guard", hk: "Housekeeping" })[id]);
    expect([on("guard", 8), on("guard", 12), on("guard", 0), on("other", 8), on("hk", 8)]).toEqual([true, false, true, true, false]);
    expect(weeklyOffRules(roles, [], days[0]!, days[29]!, "billing")).toEqual([]);
  });
});

describe("saving the switches", () => {
  const role = (over: object = {}) => mapContractResourceRow({ id: "r1", designation_id: "g", quantity: 1, shift_hours: 8, components: [], salary_structure: {}, billing_wo_paid: false, salary_wo_paid: false, ...over });
  it("asks from when it starts, and 'from the next invoice' keeps the old setting", () => {
    expect(rolePatch(role(), role({ billing_wo_paid: true }))).toEqual({ billing_wo_paid: true });
    expect(rolePatch(role(), keepOldRate(role(), role({ salary_wo_paid: true })))).toBeNull();
  });
  it("a screen that did not read them never writes them", () => {
    const row = contractResourceToRow(mapContractResourceRow({ id: "r1", designation_id: "g", quantity: 1, shift_hours: 8, components: [] }));
    expect("billing_wo_paid" in row || "salary_wo_paid" in row).toBe(false);
  });
  it("warns only for day rules that already leave weekly offs out", () => {
    expect([{ method: "actual_minus_days", fixedDays: 4 }, { method: "fixed_days", fixedDays: 26 }, { method: "fixed_days", fixedDays: 30 }, { method: "actual_days" }, undefined].map(leavesWeeklyOffsOut)).toEqual([true, true, false, false, false]);
  });
});
