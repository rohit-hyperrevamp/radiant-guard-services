import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { countsInMargin, fmtMargin, marginOnBill } from "./margin";

describe("profit margin on the bill", () => {
  it("a 7% management fee on cost reads 6.54% of the bill, for one guard and for the whole invoice", () => {
    expect(fmtMargin(marginOnBill(34368.85, 2248.43))).toBe("6.54%");
    expect(fmtMargin(marginOnBill(846052.86, 55349.62))).toBe("6.54%");
  });
  it("goes up when something billed is not spent, below zero on a loss, blank without an invoice", () => {
    expect(fmtMargin(marginOnBill(107, 8))).toBe("7.48%");
    expect(fmtMargin(marginOnBill(100, -10))).toBe("-10.00%");
    expect(fmtMargin(marginOnBill(0, -50))).toBe("—");
  });
  it("totals count only clients that are ready: attendance approved, invoiced or not", () => {
    expect([undefined, "open", "ready", "in_progress", "processed"].map((s) => countsInMargin(s as never))).toEqual([false, false, true, true, true]);
    for (const f of ["components/FinanceCharter.tsx", "routes/admin.dashboard.tsx"])
      expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), f).toContain("countsInMargin(");
  });
  it("every money screen uses the shared calculation and never its own", () => {
    for (const f of ["components/FinanceCharter.tsx", "components/FinanceCoverage.tsx", "components/DashboardBento.tsx", "components/DutyCompareDialog.tsx", "components/contracts/ResourceFormDialog.tsx", "components/sales/ClientView.tsx", "lib/finance-totals.ts"]) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      expect(src, f).toContain("marginOnBill(");
      expect(src, f).not.toMatch(/(margin|profit|unitProfit\(r\)|t\.value)\)? \/ (invoiceAmount|r\.actual_invoice|finance\.actualInvoice|row\.actualAmount|summaryFinal|money\.invoice|invoice)\b/);
    }
  });
});
