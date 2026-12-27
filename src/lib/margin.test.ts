import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fmtMargin, marginOnCost } from "./margin";

describe("margin on our cost", () => {
  it("shows the contract's management fee, for one guard and for the whole invoice", () => {
    expect(fmtMargin(marginOnCost(34368.85, 2248.43))).toBe("7%");
    expect(fmtMargin(marginOnCost(846052.86, 55349.62))).toBe("7%");
  });
  it("goes up when something billed is not spent, and below zero on a loss", () => {
    expect(fmtMargin(marginOnCost(107, 8))).toBe("8.1%");
    expect(fmtMargin(marginOnCost(90, -10))).toBe("-10%");
  });
  it("has no percentage without an invoice or a cost", () => {
    expect(fmtMargin(marginOnCost(0, -50))).toBe("—");
    expect(fmtMargin(marginOnCost(100, 100))).toBe("—");
  });
  it("no money screen divides profit by the invoice any more", () => {
    for (const f of ["components/FinanceCharter.tsx", "components/FinanceCoverage.tsx", "components/DashboardBento.tsx", "components/DutyCompareDialog.tsx", "components/contracts/ResourceFormDialog.tsx", "lib/finance-totals.ts"]) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      expect(src, f).toContain("marginOnCost(");
      expect(src, f).not.toMatch(/(margin|profit|unitProfit\(r\)|t\.value)\)? \/ (invoiceAmount|r\.actual_invoice|finance\.actualInvoice|row\.actualAmount|summaryFinal|money\.invoice|invoice)\b/);
    }
  });
});
