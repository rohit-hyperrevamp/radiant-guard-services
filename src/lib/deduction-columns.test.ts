import { describe, expect, it } from "vitest";
import { deductionColumnHeader, ledgerItemName } from "@/lib/pay-item-names";
import { recoveryDue, recoveryLineName } from "@/lib/employee-recoveries";

const debt = (code: string, item: string, amount: number, installments = 1) => ({
  id: `${code}-${item}`, candidate_id: code, deduction_name: `${code} - ${item} - 2026-12-01`,
  deduction_date: "2026-12-01", amount, installments, source_kind: "",
});

describe("one register column per kind of deduction", () => {
  it("puts every employee's GPAIP under one heading and keeps each amount", () => {
    const lines = [debt("50227", "GPAIP", 450), debt("50239", "GPAIP", 450), debt("TEMP008", "GPAIP", 300)].map((d) => recoveryDue(d, 0)!);
    expect(lines.map((l) => l.name)).toEqual(["GPAIP", "GPAIP", "GPAIP"]);
    expect(lines.map((l) => l.due)).toEqual([450, 450, 300]);
    expect(new Set(lines.map((l) => deductionColumnHeader(l.name)))).toEqual(new Set(["EE GPAIP"]));
  });
  it("covers old payslips, several employees at once and EMI names", () => {
    expect(deductionColumnHeader("50227 - Recruitment Fee - 2026-12-01")).toBe("EE Recruitment Fee");
    expect(ledgerItemName("Multiple employees - Name Plate - 2026-12-01")).toBe("Name Plate");
    expect(ledgerItemName("50227 - Salary Advance - 2026-12-01 (EMI 1/3)")).toBe("Salary Advance");
  });
  it("covers the older import formats", () => {
    for (const n of ["49298-Canteen-01-08-2026", "K5108-Canteen-46235", "26448-Canteen-15.06.2021", "48205 - Canteen - 01/07/2026"])
      expect(deductionColumnHeader(n)).toBe("EE Canteen");
    expect(ledgerItemName("Manager Product Issue - 2 items")).toBe("Manager Product Issue - 2 items");
  });
  it("keeps the part number on the payslip but not in the heading", () => {
    const a = recoveryLineName(recoveryDue(debt("1", "Uniform", 900, 3), 0)!);
    expect(a).toBe("Uniform — part 1 of 3");
    expect(deductionColumnHeader(a)).toBe("EE Uniform Deduction");
  });
  it("does not call a uniform deduction an allowance, and leaves other names alone", () => {
    expect(deductionColumnHeader("Uniform Allowance")).toBe("EE Uniform Deduction");
    expect(deductionColumnHeader("EE EPF 12% (Basic+DA)")).toBe("EE EPF");
    expect(ledgerItemName("Loss of torch - night - gate")).toBe("Loss of torch - night - gate");
  });
});
