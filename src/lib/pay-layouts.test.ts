import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx-js-style";
import { NO_PERSON, buildPayLayoutData, deductionHead, dmy, earningHead, employerHead, formBRates, formBSplit, payLayoutSheets, payLayoutWorkbook, wageMonth, type PaySite } from "./pay-layouts";
import { mergePayRows, type RegisterPayRow } from "./site-registers";

const site: PaySite = { company: "Sample Guards Pvt Ltd", companyAddress: "Pune", epfReg: "EPF1", esiReg: "ESI1", clientCode: "CLI1", clientName: "Sample Client", siteName: "Plant A", siteAddress: "", principalName: "Sample Client", principalAddress: "", branchCode: "BR1", branchName: "Pune", gstPercent: 18, approvedDate: "", approvalInfo: "Draft" };
const guard = (over: Partial<RegisterPayRow> = {}): RegisterPayRow => ({
  candidateId: "a", employeeCode: "101", name: "Sample One", paidDays: 27, edDays: 2, gross: 12100.55, netPay: 10900.55, designation: "Security Guard",
  earnings: [{ name: "Basic", amount: 9000.25 }, { name: "D.A.", amount: 2000 }, { name: "Extra Duty", amount: 1100.3 }],
  deductions: [{ name: "EE EPF 12% (Basic, cap ₹15,000)", amount: 1080 }, { name: "Uniform", amount: 120 }],
  employer: [{ name: "ER EPF 12% (Basic)", amount: 1080 }, { name: "ER ESIC 3.25%", amount: 325 }],
  rateLines: [{ name: "Basic", amount: 9360.26 }, { name: "D.A.", amount: 2080 }], employerRates: [{ name: "ER EPF 12% (Basic)", amount: 1123.23 }],
  rate: 11440.26, fixedDuties: 26, shiftHours: 12, relieverDays: 0, ...over,
});
const build = (rows: RegisterPayRow[]) => buildPayLayoutData({ site, start: "2026-11-21", end: "2026-12-20", rows: mergePayRows(rows), people: new Map([["a", { ...NO_PERSON, joining: "2022-07-21" }]]), marks: [
  { candidate_id: "a", entry_date: "2026-11-22", code: "WO", ot_hours: 0 }, { candidate_id: "a", entry_date: "2026-11-23", code: "P", ot_hours: 1 }, { candidate_id: "a", entry_date: "2026-11-24", code: "PH", ot_hours: 0 }] });

describe("pay layouts", () => {
  it("names heads the way the registers print them", () => {
    expect(["EE EPF 12% (Basic)", "EE ESIC 0.75%", "Professional Tax", "MLWF", "Uniform"].map(deductionHead)).toEqual(["EPF", "ESI", "Professional Tax", "LWF", "Uniform"]);
    expect([earningHead("CCA"), earningHead("D.A.")]).toEqual(["CCA", "DA"]);
    expect(employerHead("ER EPF 12% (Basic)")).toBe("EPF Employer Contribution");
    expect(wageMonth("2026-12-20")).toBe("December 2026");
    expect(dmy("2022-07-21")).toBe("21-07-2022");
  });

  it("keeps every paisa and splits duties, overtime and marks", () => {
    const d = build([guard()]);
    const r = d.rows[0];
    expect([r.duties, r.otDays, r.otHours, r.weekOff, r.ph]).toEqual([25, 2, 24, 1, 1]);
    expect([r.overtime, r.gross, r.totalDed, r.net, r.totalEmployer]).toEqual([1100.3, 12100.55, 1200, 10900.55, 1405]);
    expect(d.mismatched).toEqual([]);
    expect([r.epfWages, r.esiWages]).toEqual([9000, 10000]);
  });

  it("flags a person whose lines do not add up instead of forcing them", () => {
    expect(build([guard({ gross: 12500 })]).mismatched).toEqual(["Sample One"]);
  });

  it("joins two posts of one person and shows the rate of the busier post", () => {
    const d = build([guard({ paidDays: 5, edDays: 0, rate: 1 }), guard({ paidDays: 22, edDays: 2, rate: 2, designation: "Gunman", relieverDays: 2 })]);
    expect(d.rows).toHaveLength(1);
    expect([d.rows[0].rate, d.rows[0].relieverDays, d.rows[0].otDays, d.rows[0].designation]).toEqual([2, 2, 0, "Security Guard / Gunman"]);
  });

  it("Form B heads always add back to gross and total deductions", () => {
    const d = build([guard()]);
    const b = formBSplit(d.rows[0]);
    expect(b.basic + b.da + b.hra + b.overtime + b.others).toBeCloseTo(b.total, 2);
    expect(b.pf + b.esic + b.society + b.tax + b.insurance + b.recoveries + b.dedOthers).toBeCloseTo(b.dedTotal, 2);
    expect(formBRates(d.rows)).toEqual([{ designation: "Security Guard", basic: 9360.26, da: 2080 }]);
  });

  it("every Excel register opens again with totals equal to the payroll", () => {
    const d = build([guard(), guard({ candidateId: "b", employeeCode: "102", name: "Sample Two", designation: "Supervisor" })]);
    for (const key of ["wageXlsx", "costXlsx", "deductionsXlsx", "invoiceXlsx", "designationXlsx"] as const) {
      const wb = XLSX.read(XLSX.write(payLayoutWorkbook(XLSX, key, d), { type: "array", bookType: "xlsx" }));
      const s = payLayoutSheets(key, d)[0];
      const head = s.aoa.findIndex((r) => r.includes("SI No"));
      const at = Math.max(s.aoa[head].indexOf("Net Pay"), s.aoa[head + 1]?.indexOf("Net Pay") ?? -1);
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: true });
      const total = rows.find((r) => r.includes(key === "designationXlsx" ? "Grand Total" : "Total") && typeof r[at] === "number" && rows.indexOf(r) > head + 1 && (key !== "designationXlsx" || r[19] === "Grand Total"));
      expect(total?.[at], key).toBe(21801.1);
    }
  });

  it("the MIS adds GST to pay cost, and leaves it blank when the contract cannot be read", () => {
    const cell = (gst: number | null) => {
      const s = payLayoutSheets("invoiceXlsx", { ...build([guard()]), site: { ...site, gstPercent: gst } })[0];
      return s.aoa[3][s.aoa[2].indexOf("Grand Total")];
    };
    expect(cell(18)).toBe(15936.55);
    expect(cell(0)).toBe(13505.55);
    expect(cell(null)).toBeNull();
  });
});
