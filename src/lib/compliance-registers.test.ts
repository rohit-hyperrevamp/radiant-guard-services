import { describe, expect, it } from "vitest";
import { nextStep, shiftYm } from "./compliance-board";
import { CLIENT_DOCS, DEFAULT_DOCS } from "./compliance-pack";
import { registerPdf, registerXlsx } from "./compliance-register-files";
import { applyEdits, buildRegister, carriedHead, editCount, figuresOf, leaveBook, REGISTER_DOCS, trimEdits, type RegisterInput } from "./compliance-registers";
import { NO_PERSON, buildPayLayoutData, type PaySite } from "./pay-layouts";
import type { RegisterPayRow } from "./site-registers";

const site: PaySite = { company: "Sample Guards Pvt Ltd", companyAddress: "Pune", epfReg: "EPF1", esiReg: "ESI1", clientCode: "CLI1", clientName: "Sample Client", siteName: "Plant A", siteAddress: "Satara", principalName: "Sample Client", principalAddress: "Satara", branch: "", branchCode: "", branchName: "", gstPercent: 18, approvedDate: "", approvalInfo: "" } as unknown as PaySite;
const guard = (id: string, over: Partial<RegisterPayRow> = {}): RegisterPayRow => ({
  candidateId: id, employeeCode: `10${id}`, name: `Sample ${id}`, paidDays: 27, edDays: 2, gross: 13100.55, netPay: 11900.55, designation: "Security Guard",
  earnings: [{ name: "Basic", amount: 9000.25 }, { name: "D.A.", amount: 2000 }, { name: "Bonus", amount: 1000 }, { name: "Extra Duty", amount: 1100.3 }],
  deductions: [{ name: "EE EPF 12% (Basic, cap ₹15,000)", amount: 1080 }, { name: "Damage recovery", amount: 120 }], employer: [], fixedDuties: 26, shiftHours: 12, relieverDays: 0, ...over,
});
const input = (rows = [guard("1"), guard("2", { edDays: 0, paidDays: 25, gross: 12000.25, netPay: 10920.25, earnings: [{ name: "Basic", amount: 9000.25 }, { name: "D.A.", amount: 2000 }, { name: "Bonus", amount: 1000 }], deductions: [{ name: "EE EPF 12%", amount: 1080 }] })]): RegisterInput => ({
  data: buildPayLayoutData({ site, start: "2026-10-26", end: "2026-11-25", rows, people: new Map([["1", { ...NO_PERSON, father: "Father One", gender: "Male", joining: "2022-07-21", dob: "1990-01-05" }]]), marks: [
    { candidate_id: "1", entry_date: "2026-10-26", code: "P", ot_hours: 0 }, { candidate_id: "1", entry_date: "2026-10-27", code: "P", ot_hours: 1 }, { candidate_id: "1", entry_date: "2026-11-01", code: "WO", ot_hours: 0 }, { candidate_id: "1", entry_date: "2026-11-02", code: "A", ot_hours: 0 }] }),
  state: "Maharashtra", people: new Map(),
});
const one = (doc: Parameters<typeof buildRegister>[0], i = input()) => buildRegister(doc, i)[0];

describe("client registers", () => {
  it("every register prints as PDF and Excel, empty ones with their Nil line", async () => {
    const i = { ...input(), leave: new Map([["1", Array.from({ length: 12 }, (_, m) => ({ days: m < 11 ? 25 : null, taken: 0, paid: 0 }))]]) };
    for (const doc of REGISTER_DOCS) {
      const regs = buildRegister(doc, i);
      expect(new TextDecoder().decode((await registerPdf(regs, { stamp: null })).slice(0, 5)), doc).toBe("%PDF-");
      expect((await registerXlsx(regs)).length, doc).toBeGreaterThan(3000);
    }
    for (const doc of ["fines", "advances", "accident", "maternity"] as const) { expect(one(doc).rows).toHaveLength(0); expect(one(doc).nil).toMatch(/nil|no /i); }
  }, 60_000);

  it("shows every guard, the paid wages to the paisa and only people with overtime", () => {
    const wage = one("wage_register");
    expect(wage.rows.filter((r) => !r.bold)).toHaveLength(2);
    expect(JSON.stringify(wage.rows)).toContain("13,100.55");
    expect(JSON.stringify(wage.rows.at(-1))).toContain("25,100.80");
    const ot = one("overtime").rows.filter((r) => !r.bold);
    expect(ot).toHaveLength(1);
    expect(JSON.stringify(ot)).toContain("1,100.30");
    expect(JSON.stringify(one("damage").rows)).toContain("120.00");
  });

  it("the bonus register repeats the payslip's bonus, never a percentage", () => {
    expect(one("bonus").rows.find((r) => r.id === "1")?.cells).toMatchObject({ wage: "11,000.25", bonus: "1,000.00", paid: "1,000.00" });
  });

  it("leave: one day for twenty worked, less what was taken or paid with the wages", () => {
    const b = leaveBook([{ days: 20, taken: 0, paid: 0 }, { days: 25, taken: 1, paid: 0 }, { days: 20, taken: 0, paid: 1 }]);
    expect(b.map((x) => x.earned)).toEqual([1, 1.25, 1]);
    expect([b[1].opening, b[1].closing]).toEqual([1, 1.25]);
    expect(b[2].closing).toBeLessThanOrEqual(1.25);
  });

  it("edits change open cells only; wages and attendance stay as in payroll", () => {
    const reg = one("wage_register"), gross = reg.cols.find((c) => !c.edit && c.align === "right")!.key;
    const out = applyEdits(reg, { head: { work: "Guarding", month: "Hacked" }, cells: { 1: { [gross]: "1" } } });
    expect(out.fields.find((f) => f.key === "work")?.value).toBe("Guarding");
    expect(out.fields.find((f) => f.key === "month")?.value).not.toBe("Hacked");
    expect(out.rows[0].cells[gross]).toBe(reg.rows[0].cells[gross]);
  });

  it("an added line prints, an empty one does not, and the same value is not stored", () => {
    const reg = one("accident"), edits = { head: { form: reg.fields[0].value, work: "New" }, added: [{ id: "a", cells: { name: "Sample 1" } }, { id: "b", cells: { name: " " } }] };
    expect(applyEdits(reg, edits).rows.map((r) => r.id)).toEqual(["a"]);
    const kept = trimEdits([reg], edits);
    expect(kept).toEqual({ head: { work: "New" }, added: [{ id: "a", cells: { name: "Sample 1" } }] });
    expect(editCount(kept)).toBe(2);
    expect(carriedHead([kept, { head: { paid_on: "01-12-2026" } }])).toEqual({ work: "New" });
  });

  it("changed wages are noticed after checking", () => {
    expect(figuresOf(input().data)).toBe(figuresOf(input().data));
    expect(figuresOf(input().data)).not.toBe(figuresOf(input([guard("1")]).data));
  });

  it("every register is offered once and the usual set is part of the list", () => {
    const keys = CLIENT_DOCS.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of [...REGISTER_DOCS, ...DEFAULT_DOCS]) expect(keys).toContain(k);
  });
});

describe("what is next for the month", () => {
  const b = { closed: null, waiting: 0, clients: 3, files_missing: [] as string[], summaries: {} as Record<string, string>, files: [] as string[], made: 0, sent: 0 };
  it("payroll, then summaries, then uploads, then client files, then sent", () => {
    expect(nextStep({ ...b, waiting: 2, closed: "x" })).toMatchObject({ to: "payroll", text: expect.stringContaining("2 clients") });
    expect(nextStep({ ...b, closed: "November is not over" })).toEqual({ to: "payroll", text: "November is not over" });
    expect(nextStep({ ...b, files_missing: ["pf_challan"] }).text).toMatch(/^Payroll is complete. Download/);
    expect(nextStep({ ...b, files_missing: ["pf_challan"], summaries: { pf: "x", esic: "x" } }).text).toMatch(/^Upload/);
    expect(nextStep({ ...b, made: 1 })).toMatchObject({ to: "monthly", text: "Generate the files of 2 clients." });
    expect(nextStep({ ...b, made: 3, sent: 2 }).text).toContain("1 client ");
    expect(nextStep({ ...b, made: 3, sent: 3 }).done).toBe(true);
  });
  it("moves over the year end", () => expect([shiftYm("2026-12", 1), shiftYm("2026-01", -1)]).toEqual(["2027-01", "2025-12"]));
});
