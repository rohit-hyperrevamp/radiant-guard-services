import { describe, expect, it } from "vitest";
import { buildEcrRows, buildEsicRows, ecrText, filingDueDate, headAmount, roundEcrRows, type FilingPerson } from "./compliance-filing";

const people = new Map<string, FilingPerson>([
  ["a", { id: "a", full_name: "Ravi Kumar", employee_code: "1001", uan: "1012 3456 7890", esic_number: "3112345678" }],
  ["b", { id: "b", full_name: "Asha", employee_code: "1002", uan: "", esic_number: "" }],
]);

describe("compliance filing", () => {
  it("due dates: EPF/ESIC 15th of next month, LWF only for June and December", () => {
    expect(filingDueDate("epf", "2026-09")).toBe("2026-10-15");
    expect(filingDueDate("esic", "2026-12")).toBe("2027-01-15");
    expect(filingDueDate("lwf", "2026-09")).toBeNull();
    expect(filingDueDate("lwf", "2026-06")).toBe("2026-07-15");
    expect(filingDueDate("pt", "2026-09")).toBeNull();
  });

  it("EPF amount skips admin and EDLI charges", () => {
    expect(
      headAmount(
        [
          { name: "ER EPF 12% (Basic+DA, cap 15000)", amount: 1800 },
          { name: "EPF Admin 1% (Basic+DA, cap 15000)", amount: 150 },
          { name: "ER ESI 3.25%", amount: 352 },
        ],
        "epf",
      ),
    ).toBe(1800);
  });

  it("ECR reads wages back from the posted 12%, caps EPS at 15,000, adds two sites for one person", () => {
    const rows = buildEcrRows(
      "2026-09",
      [
        { candidate_id: "a", paid_days: 20, gross: 15000, deductions: [{ name: "EE EPF 12%", amount: 1440 }], employer_contributions: [] },
        { candidate_id: "a", paid_days: 6, gross: 6000, deductions: [{ name: "PF", amount: 360 }], employer_contributions: [] },
        { candidate_id: "b", paid_days: 30, gross: 9000, deductions: [{ name: "PF", amount: 1080 }], employer_contributions: [] },
      ],
      people,
    );
    const a = rows.find((r) => r.candidateId === "a")!;
    expect(a).toMatchObject({ uan: "101234567890", epfWages: 15000, epsWages: 15000, eeShare: 1800, epsShare: 1249.5, erShare: 550.5, ncpDays: 4, grossWages: 21000 });
    expect(rows.find((r) => r.candidateId === "b")!.problems).toContain("UAN missing");
    // only complete rows go into the upload file
    expect(ecrText(rows)).toBe("101234567890#~#RAVI KUMAR#~#21000#~#15000#~#15000#~#15000#~#1800#~#1249.5#~#550.5#~#4#~#0");
  });

  it("whole rupees for the EPFO file: every amount rounded, shares still add up, exact rows untouched", () => {
    const rows = buildEcrRows(
      "2026-09",
      [{ candidate_id: "a", paid_days: 26, gross: 14210.45, deductions: [{ name: "PF", amount: 1457.55 }], employer_contributions: [] }],
      people,
    );
    const [r] = roundEcrRows(rows);
    expect(r).toMatchObject({ grossWages: 14210, epfWages: 12146, epsWages: 12146, edliWages: 12146, eeShare: 1458, epsShare: 1012, erShare: 446 });
    expect(r.epsShare + r.erShare).toBe(r.eeShare);
    expect(ecrText([r])).not.toContain(".");
    expect(rows[0].eeShare).toBe(1457.55);
    expect(roundEcrRows([{ ...rows[0], epsShare: 1249.5 }])[0].epsShare).toBe(1250);
  });

  it("an amended payroll is filed once, at its latest version", () => {
    const slip = (version: number, pf: number, esi: number) => ({
      payroll_run_id: "r1", candidate_id: "a", version, paid_days: 26, gross: 15000,
      deductions: [{ name: "PF", amount: pf }], employer_contributions: [{ name: "ER ESIC 3.25%", amount: esi }],
    });
    const snaps = [slip(1, 1800, 520), slip(2, 1200, 325)];
    expect(buildEcrRows("2026-09", snaps, people)[0]).toMatchObject({ eeShare: 1200, epfWages: 10000, ncpDays: 4 });
    expect(buildEsicRows(snaps, people)[0]).toMatchObject({ erShare: 325, wages: 10000, days: 26 });
    // a second site of the same person still adds up
    expect(buildEcrRows("2026-09", [...snaps, { ...slip(1, 300, 0), payroll_run_id: "r2" }], people)[0].eeShare).toBe(1500);
  });

  it("ESIC wages come from the employer 3.25% share", () => {
    const rows = buildEsicRows(
      [{ candidate_id: "a", paid_days: 26, gross: 16000, deductions: [{ name: "EE ESI 0.75%", amount: 120 }], employer_contributions: [{ name: "ER ESI 3.25%", amount: 520 }] }],
      people,
    );
    expect(rows[0]).toMatchObject({ ipNumber: "3112345678", days: 26, wages: 16000, eeShare: 120, erShare: 520, problems: [] });
  });

  it("a person rehired under a new ID in the month is one line; two people sharing a wrong number stay two", () => {
    const two = new Map<string, FilingPerson>([
      ["old", { id: "old", full_name: "Ravi Kumar", employee_code: "1001", uan: "101234567890", esic_number: "3112345678" }],
      ["new", { id: "new", full_name: "RAVI  KUMAR", employee_code: "9001", uan: "101234567890", esic_number: "3112345678" }],
      ["x", { id: "x", full_name: "Asha", employee_code: "1002", uan: "101234567890", esic_number: "3112345678" }],
    ]);
    const s = (id: string) => ({ candidate_id: id, paid_days: 13, gross: 9000, deductions: [{ name: "PF", amount: 1080 }, { name: "ESIC", amount: 67.5 }], employer_contributions: [{ name: "ER ESIC 3.25%", amount: 292.5 }] });
    const ecr = buildEcrRows("2026-12", [s("old"), s("new"), s("x")], two);
    expect(ecr.map((r) => [r.eeShare, r.ncpDays])).toEqual([[1080, 18], [2160, 5]]);
    expect(buildEsicRows([s("old"), s("new"), s("x")], two).map((r) => r.days).sort()).toEqual([13, 26]);
  });
});
