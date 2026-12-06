import { describe, expect, it } from "vitest";
import { attendanceSheetShowsPerson, isFieldOfficerDesignationName } from "@/lib/attendance";

// CLI4143 Sep-2026: a Field Officer (role field_officer) had 25 P on a Security
// Guard line. The invoice billed them (only Field Officer lines are left off),
// but the sheet hid the whole person, so the sheet said 299 and the invoice 324.
const names: Record<string, string> = { sg: "Security Guard", fo: "Field Officer", sup: "Security Supervisor" };
const desig = (id: string) => names[id];
const p = (designation_id: string, code = "P", ot_hours = 0) => ({ designation_id, code, ot_hours });

describe("attendance sheet shows every line payroll and the invoice count", () => {
  it("shows a back-office person with billable attendance at a client site", () => {
    expect(attendanceSheetShowsPerson({ isNonBillable: true, unitIsNonBillable: false, entries: [p("sg"), p("sg")], designationName: desig })).toBe(true);
    expect(attendanceSheetShowsPerson({ isNonBillable: true, unitIsNonBillable: false, entries: [p("sup", "", 4)], designationName: desig })).toBe(true);
  });
  it("keeps Field Officer lines off client musters, matching the invoice and payroll rule", () => {
    expect(attendanceSheetShowsPerson({ isNonBillable: true, unitIsNonBillable: false, entries: [p("fo"), p("fo")], designationName: desig })).toBe(false);
    expect(isFieldOfficerDesignationName("Field Officer")).toBe(true);
    expect(isFieldOfficerDesignationName("Field-Officer")).toBe(true);
    expect(isFieldOfficerDesignationName("Security Guard")).toBe(false);
  });
  it("ignores empty cells and always shows billable staff and the home unit", () => {
    expect(attendanceSheetShowsPerson({ isNonBillable: true, unitIsNonBillable: false, entries: [p("sg", "", 0)], designationName: desig })).toBe(false);
    expect(attendanceSheetShowsPerson({ isNonBillable: false, unitIsNonBillable: false, entries: [], designationName: desig })).toBe(true);
    expect(attendanceSheetShowsPerson({ isNonBillable: true, unitIsNonBillable: true, entries: [p("fo")], designationName: desig })).toBe(true);
  });
  it("the invoice and payroll engines use the same Field Officer test", async () => {
    const fs = await import("node:fs");
    for (const f of ["src/lib/invoice-engine.ts", "src/lib/payroll-engine.ts"]) {
      const src = fs.readFileSync(f, "utf8");
      expect(src).toContain("isFieldOfficerDesignationName(");
      expect(src).not.toMatch(/\/field\[\\s-\]\*officer\/i\.test/);
    }
  });
});
