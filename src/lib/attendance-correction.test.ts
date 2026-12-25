import { describe, expect, it } from "vitest";
import { applyChanges, billDiff, guardDuties, lineTotals, openChoices, payDiff, settledText, withChange, withPreviewFeed, type ChangedDay, type DutyRules, type MusterEntry } from "./attendance-correction";

const line = { candidate_id: "g1", designation_id: "d1", shift_hours: 12, is_reliever: false };
const entry = (date: string, code = "P", ot = 0, over: Partial<MusterEntry> = {}): MusterEntry => ({ ...line, entry_date: date, code, ot_hours: ot, ...over });
const saved = [entry("2026-11-01"), entry("2026-11-02"), entry("2026-11-03", "P", 1)];
const rules: DutyRules = {
  dates: ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"],
  codes: [{ code: "P", counts_as_present: true, is_paid: true, day_value: 1 }, { code: "A", counts_as_present: false, is_paid: false, day_value: 0 }, { code: "HD", counts_as_present: true, is_paid: true, day_value: 0.5 }],
  ph: null, phDayValue: 0, phExcluded: [], phExcludedDays: [], woAsPresent: false,
};

describe("changed days", () => {
  it("keeps the approved value beside the new one and drops a day put back", () => {
    let c = withChange([], saved, line, "2026-11-01", { code: "A" });
    expect(c).toEqual([{ ...line, date: "2026-11-01", before_code: "P", before_ed: 0, code: "A", ed: 0 }]);
    c = withChange(c, saved, line, "2026-11-01", { ed: 1 });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ before_code: "P", code: "A", ed: 1 });
    c = withChange(withChange(c, saved, line, "2026-11-01", { ed: 0 }), saved, line, "2026-11-01", { code: "P" });
    expect(c).toEqual([]);
  });
  it("treats a reliever line and another duty length as other lines", () => {
    const c = withChange(withChange([], saved, { ...line, is_reliever: true }, "2026-11-01", { ed: 1 }), saved, { ...line, shift_hours: 8 }, "2026-11-01", { code: "P" });
    expect(c.map((x) => x.before_code)).toEqual(["", ""]);
    expect(applyChanges(saved, c)).toHaveLength(5);
  });
  it("applies changes without touching the approved rows", () => {
    const c: ChangedDay[] = [{ ...line, date: "2026-11-01", before_code: "P", before_ed: 0, code: "", ed: 0 }, { ...line, date: "2026-11-04", before_code: "", before_ed: 0, code: "P", ed: 0 }];
    const after = applyChanges(saved, c);
    expect(after.map((e) => e.entry_date)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
    expect(saved).toHaveLength(3);
    // A second correction starts from the corrected muster.
    expect(withChange([], after, line, "2026-11-04", { code: "A" })[0]).toMatchObject({ before_code: "P", code: "A" });
  });
});

describe("duties", () => {
  it("shows before, after and difference only for changed guards", () => {
    const other = entry("2026-11-01", "P", 0, { candidate_id: "g2" });
    const c = withChange(withChange([], saved, line, "2026-11-01", { code: "HD" }), saved, line, "2026-11-03", { ed: 0 });
    expect(guardDuties([...saved, other], applyChanges([...saved, other], c), c, rules)).toEqual([{ candidate_id: "g1", before: 4, after: 2.5, diff: -1.5 }]);
    expect(lineTotals(saved, rules).get("g1|d1|12|0")).toMatchObject({ present: 3, ed: 1, total: 4 });
  });
  it("a guard who was not on the sheet starts from 0", () => {
    const c = withChange([], saved, { ...line, candidate_id: "g3" }, "2026-11-01", { code: "P" });
    expect(guardDuties(saved, applyChanges(saved, c), c, rules)).toEqual([{ candidate_id: "g3", before: 0, after: 1, diff: 1 }]);
  });
});

describe("money", () => {
  it("keeps up and down to the paisa", () => {
    expect(billDiff(40000.105, 39000.1)).toEqual({ before: 40000.11, after: 39000.1, diff: -1000.01 });
    const amt = (net: number) => ({ gross: net + 100, ded: 100, net, er: 10 });
    const d = payDiff(new Map([["g1", amt(20000)], ["g2", amt(10000)], ["g9", amt(5)]]), new Map([["g1", amt(18500.5)], ["g2", amt(10000)], ["g3", amt(700)]]), ["g1", "g2", "g3", "g1"]);
    expect(d.lines.map((l) => [l.candidate_id, l.net])).toEqual([["g1", -1499.5], ["g3", 700]]);
    expect(d.net).toBe(-799.5);
  });
  it("asks a person whenever money goes back, never decides itself", () => {
    const pay = payDiff(new Map([["g1", { gross: 10, ded: 0, net: 10, er: 0 }]]), new Map(), ["g1"]);
    const base = { invoiceNo: "X/1", paid: true, bill: billDiff(10, 9), pay, clientChoice: null, guardChoices: {} };
    expect(openChoices(base)).toHaveLength(2);
    expect(openChoices({ ...base, clientChoice: "next_invoice", guardChoices: { g1: "leave" } })).toEqual([]);
    expect(openChoices({ ...base, invoiceNo: null, paid: false })).toEqual([]);
    expect(openChoices({ ...base, bill: null, pay: null })).toHaveLength(2);
    expect(openChoices({ ...base, bill: billDiff(5, 5), pay: { lines: [], net: 0, employer: 0 } })).toEqual([]);
  });
  it("says what was done with the money", () => {
    const c = { status: "approved", client_choice: "regenerate" as const, invoices: [{ invoice_no: "X/1" }], invoice_now: null, payroll_paid: true, pay_posted: false, arrears: null };
    expect(settledText(c, String)?.client).toContain("generate it again");
    expect(settledText({ ...c, invoice_now: "X/1" }, String)?.client).toContain("made again");
    expect(settledText({ ...c, client_choice: "next_invoice", arrears: { status: "pending", start: null, end: null, invoice_no: null } }, String)?.client).toContain("waits");
    expect(settledText({ ...c, status: "draft" }, String)).toBeNull();
  });
});

describe("leave it", () => {
  it("repeats the paid payslip, so a later correction is measured from what he really got", async () => {
    const { keepPaidPayslips } = await import("./attendance-correction");
    const row = (id: string, net: number) => ({ candidateId: id, employeeCode: id, name: id, deductions: [], employerContributions: [], additions: [], recoveries: [] as { id: string; amount: number }[], netPay: net });
    const paid = [{ candidate_id: "g1", employee_code: "g1", full_name: "g1", paid_days: 26, ed_days: 0, gross: 21000, net_pay: 20000, earnings: [], deductions: [], employer_contributions: [], additions: [], recoveries: [{ id: "d1", amount: 5 }] }];
    const out = keepPaidPayslips([row("g1", 18500), row("g2", 9000)], paid, new Set(["g1"]));
    expect(out.map((r) => [r.candidateId, r.netPay])).toEqual([["g2", 9000], ["g1", 20000]]);
    expect(out[1].recoveries).toEqual([{ id: "d1", amount: 5 }]);
    const same = [row("g1", 1)];
    expect(keepPaidPayslips(same, paid, new Set())).toBe(same);
  });
});

describe("one pot of duties over all sites", () => {
  it("puts the corrected days in the feed and frees this site from its old payslip", () => {
    const row = (unitId: string, chosenOt = false) => ({ candidateId: "g1", unitId, date: "2026-11-01", designationId: "d1", shift: 12, code: "P", ot: 0, isReliever: false, origCode: null, origOt: null, chosenOt });
    const feed = { sites: [], lines: [], rows: [row("u1", true), row("u2")], paid: [{ candidateId: "g1", unitId: "u1", ot: 0, monthly: true }, { candidateId: "g1", unitId: "u2", ot: 0, monthly: false }] };
    const out = withPreviewFeed(feed, "u1", { print: "", before: [], changed: [], side: [], people: [], links: [], after: [entry("2026-11-02", "", 1, { rule_applied: true, rule_orig_code: "P", rule_orig_ot: 0 }), entry("2026-11-03", "")] });
    expect(out.rows.map((r) => [r.unitId, r.date, r.origCode, r.chosenOt])).toEqual([["u2", "2026-11-01", null, false], ["u1", "2026-11-02", "P", true]]);
    expect(out.paid!.map((p) => p.amending)).toEqual([true, undefined]);
  });
});
