import { describe, expect, it } from "vitest";
import type { SiteMoney } from "./month-check";
import { computeContractRateSegments } from "./payroll-rate-segments";
import { checkInvoiceLines, preApprovalCheck, type CheckInvoice, type CheckPayrollRow, type PreCheckInput } from "./pre-approval-check";

const dates = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
const formula = (name: string, formulaExpression: string, over: object = {}) => ({ name, amount: 0, calcType: "percentage", formulaMode: "advanced", formulaExpression, ...over });
const ESIC = { capAmount: 21000 };
const role = (basic: number, over: object = {}) => ({
  payrollDayBase: { method: "actual_days" },
  components: [{ name: "Basic", amount: basic, calcType: "fixed" }],
  benefits: [],
  deductions: [formula("EE EPF 12%", "min(basic, 15000) * 0.12"), formula("EE ESIC 0.75%", "gross * 0.0075", ESIC)],
  employerContributions: [formula("ER EPF 13%", "min(basic, 15000) * 0.13"), formula("ER ESIC 3.25%", "gross * 0.0325", ESIC)],
  ...over,
});
const totalsOf = (from: string, to: string) => {
  const n = dates.filter((d) => d >= from && d <= to).length;
  return { pDays: n, otHours: 0, otDays: 0, phDays: 0, otherPaidDays: 0, tDays: n };
};
/** A payroll line worked out by the real rate engine; one basic = one rate window, two = a rate change on the 16th. */
function person(id: string, name: string, basics: number[], over: object = {}): CheckPayrollRow {
  const windows = basics.length === 1 ? [[dates[0], dates[29]]] : [[dates[0], dates[14]], [dates[15], dates[29]]];
  const roles = basics.map((b) => role(b, over));
  const r = computeContractRateSegments({
    segments: windows.map(([from, to], i) => ({ from, to, resource: roles[i] as never })),
    periodDates: dates, options: { savedContractOnly: true } as never, totalsForWindow: totalsOf,
  });
  return {
    id, name, designation: "Sample Guard", totals: totalsOf(dates[0], dates[29]), wages: r.wages, rateBreakdown: r.breakdown,
    calculationIssues: r.issues, calculationBasis: "contract", hasContract: true, resource: roles[roles.length - 1],
  } as unknown as CheckPayrollRow;
}
const change = (r: CheckPayrollRow, side: "deductions" | "employerContributions", re: RegExp, amount: number): CheckPayrollRow => {
  const wages = { ...r.wages!, [side]: r.wages![side].map((l) => (re.test(l.name) ? { ...l, amount } : l)) };
  wages.totalDeductions = wages.deductions.reduce((n, l) => n + l.amount, 0);
  wages.netPay = wages.earnedGross - wages.totalDeductions;
  return { ...r, wages };
};
const money = (over: Partial<SiteMoney> = {}): SiteMoney => ({
  internal: false, markedDuties: 60, countedDuties: 60, leftOut: { people: 0, duties: 0, names: [] },
  payrollDuties: 60, payrollBlocked: null, unpaid: [], gaps: [], billedDuties: 60, otDuties: 0,
  rates: { perDay: [1000], monthly: [], ot: [] }, unbilled: [], amount: 60000, parts: [{ key: "main", label: "Main invoice", amount: 60000 }], ...over,
});
const two = () => [person("a", "Asha Sample", [16500]), person("b", "Ravi Sample", [14000])];
const check = (over: Partial<PreCheckInput> = {}) => preApprovalCheck({ stage: "payroll", money: money(), rows: two(), ...over });
const keys = (over: Partial<PreCheckInput> = {}) => check(over).items.map((i) => i.key);
const invoice = (over: Partial<CheckInvoice["lines"][number]> = {}, amount = 60000): CheckInvoice => ({
  targets: [{ part: "main", label: "", amount, extras: 0 }],
  lines: [{ part: "main", designation: "Sample Guard", duties: 60, amount: 60000, contractRate: 1000, tolerance: 0.35, billed: 60000, ...over }],
});

describe("check before you approve", () => {
  it("says one calm line when everything agrees", () => {
    expect(check()).toEqual({ items: [], note: null, summary: "Checked: 60 duties on the sheet, in payroll and on the invoice. PF, ESIC and totals agree." });
    expect(keys({ stage: "invoice", invoice: invoice() })).toEqual([]);
  });

  it("shows both numbers when duties differ, and the page that fixes it", () => {
    const lost = money({ payrollDuties: 60, gaps: [{ name: "Asha Sample", marked: 32, attendance: 32, payroll: 30 }], markedDuties: 62, countedDuties: 62, billedDuties: 60 });
    const items = check({ money: lost }).items;
    expect(items.map((i) => [i.key, i.fix])).toEqual([["payroll_duties", "payroll"], ["invoice_duties", "invoice"]]);
    expect(items[0].reason).toBe("Payroll leaves out 2 duties marked for Asha Sample. Sheet 62, payroll 60.");
    expect(items[1].reason).toContain("Sheet 62, invoice 60.");
    expect(check({ money: money({ payrollDuties: 58 }) }).items[0]).toMatchObject({ key: "stale", reason: "This page pays 60 duties, worked out again it is 58. Press Recalculate first." });
  });

  it("explains an extra Sunday the contract allows instead of warning", () => {
    const r = check({ money: money({ countedDuties: 61, billedDuties: 61 }) });
    expect(r.items).toEqual([]);
    expect(r.summary).toContain("60 duties on the sheet, 60 in payroll and 61 on the invoice");
    expect(r.note).toContain("holiday or Sunday rule");
  });

  it("accepts ₹0 ESIC above the limit and flags ESIC taken above it", () => {
    const high = person("c", "Meena Sample", [23000]);
    expect(high.wages!.deductions.find((l) => /ESIC/.test(l.name))?.amount).toBe(0);
    expect(keys({ rows: [high, two()[1]] })).toEqual([]);
    const taken = change(change(high, "deductions", /ESIC/, 172.5), "employerContributions", /ESIC/, 747.5);
    const [item] = check({ rows: [taken, two()[1]] }).items;
    expect(item).toMatchObject({ key: "limit", fix: "client" });
    expect(item.reason).toContain("23,000");
    expect(item.reason).toContain("21,000");
  });

  it("tests ESIC on the whole month when the rate changes inside it", () => {
    const month = person("c", "Meena Sample", [22000, 24000]);
    expect(keys({ rows: [month, two()[1]] })).toEqual([]);
    expect(keys({ rows: [change(change(month, "deductions", /ESIC/, 172.5), "employerContributions", /ESIC/, 747.5), two()[1]] })).toEqual(["limit"]);
  });

  it("reads an ESIC limit tested on the monthly Basic rate only", () => {
    const esi = { capAmount: 21000, esiLimitOn: ["basic"], esiLimitBasis: "payrate" };
    const r = person("c", "Meena Sample", [20000], {
      components: [{ name: "Basic", amount: 20000, calcType: "fixed" }, { name: "HRA", amount: 4000, calcType: "fixed" }],
      deductions: [formula("EE ESIC 0.75%", "gross * 0.0075", esi)], employerContributions: [formula("ER ESIC 3.25%", "gross * 0.0325", esi)],
    });
    expect(r.wages!.deductions[0].amount).toBe(180);
    expect(keys({ rows: [r, two()[1]] })).toEqual([]);
  });

  it("holds PF to one month's limit across two rate windows", () => {
    const month = person("a", "Asha Sample", [16000, 17000]);
    expect(month.wages!.deductions.find((l) => /EPF/.test(l.name))?.amount).toBe(1800);
    expect(keys({ rows: [month, two()[1]] })).toEqual([]);
    const [item] = check({ rows: [change(month, "deductions", /EPF/, 1980), two()[1]] }).items;
    expect(item.key).toBe("limit");
    expect(item.reason).toMatch(/1,980.*1,800/);
  });

  it("flags PF over the limit when one person has two duty lines", () => {
    const rows = [person("a", "Asha Sample", [14000]), person("a", "Asha Sample", [14000])];
    expect(check({ rows }).items.map((i) => i.key)).toEqual(["limit"]);
  });

  it("flags a line below the rule unless payroll noted why, and a missing side", () => {
    const low = change(two()[0], "deductions", /EPF/, 900);
    expect(keys({ rows: [low, two()[1]] })).toEqual(["statutory"]);
    const noted = { ...low, calculationIssues: [{ kind: "monthly_cap", side: "deductions", component: "All sites together", detail: "", blocking: false }] } as CheckPayrollRow;
    expect(keys({ rows: [noted, two()[1]] })).toEqual([]);
    const oneSide = person("a", "Asha Sample", [16500], { employerContributions: [formula("ER ESIC 3.25%", "gross * 0.0325", ESIC)] });
    expect(keys({ rows: [oneSide, two()[1]] })).toEqual(["one_side"]);
  });

  it("names people with no salary structure once, with the contract link", () => {
    const none = { ...two()[0], wages: null, rateBreakdown: [], calculationIssues: [{ kind: "missing_setting", side: "contract", component: "Sample Guard", detail: "No salary structure for this designation. Payroll pays only the salary structure.", blocking: true }] } as unknown as CheckPayrollRow;
    const m = money({ payrollDuties: 30, payrollBlocked: "Payroll blocked — Sample Guard: no salary", unpaid: [{ name: "Asha Sample", designation: "Sample Guard", duties: 30 }], gaps: [{ name: "Asha Sample", marked: 30, attendance: 30, payroll: 0 }] });
    expect(check({ money: m, rows: [none, two()[1]] }).items).toEqual([
      { key: "no_salary", title: "No salary to pay from", fix: "client", reason: "1 person (Asha Sample): 30 duties on the sheet, 0 paid, because Sample Guard has no salary structure on the contract." },
    ]);
  });

  it("lists attendance left out", () => {
    const [item] = check({ money: money({ markedDuties: 63, leftOut: { people: 1, duties: 3, names: ["Kiran Sample"] } }) }).items;
    expect(item).toMatchObject({ key: "left_out", fix: "attendance" });
    expect(item.reason).toContain("Kiran Sample");
    expect(item.reason).toContain("Sheet 63, counted 60.");
  });

  it("flags lines that do not add up to the net pay", () => {
    const r = two()[0];
    expect(keys({ rows: [{ ...r, wages: { ...r.wages!, netPay: r.wages!.netPay + 100 } }, two()[1]] })).toEqual(["pay_total"]);
  });

  it("checks the billed rate, the invoice total and an amount that changed since", () => {
    const at = (i: CheckInvoice) => keys({ stage: "invoice", invoice: i });
    expect(at(invoice({ amount: 57000, billed: 57000 }, 57000))).toEqual(["rate", "stale"]);
    expect(at(invoice({ contractRate: 0 }))).toEqual(["rate"]);
    expect(at(invoice({ billed: 59000 }))).toEqual(["invoice_total"]);
    expect(at(invoice({ contractRate: null }))).toEqual([]);
  });

  it("reads priced lines per duty even when the invoice shows hours", () => {
    const math = { dutySplit: null, billingLines: [{ kind: "", rate: 83.33, quantity: 360, amount: 29998.8, unitLabel: "hrs" }], unitLabel: "hrs", unitQuantity: 360, shiftHours: 12, actual: 29998.8, billingDays: 30, contracted: 30000 };
    const [line] = checkInvoiceLines([{ wages: {}, resource: {}, designation: "Sample Guard" }] as never, "main", () => math as never, false);
    expect(line).toMatchObject({ duties: 30, contractRate: 1000, billed: 29998.8 });
    expect(Math.abs(line.amount - 30000)).toBeLessThan(line.tolerance);
  });

  it("never claims a comparison it could not make", () => {
    expect(check({ money: null }).items[0].key).toBe("no_contract");
    const office = check({ money: null, office: true });
    expect(office.items).toEqual([]);
    expect(office.summary).toContain("60 duties in payroll");
    expect(check({ stage: "invoice", rows: null, invoice: invoice() }).summary).toContain("The invoice total agrees.");
  });
});
