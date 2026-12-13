import { describe, expect, it } from "vitest";
import {
  addMonths,
  daysBetween,
  endDateFromTenure,
  expenseTotals,
  financialYearLabel,
  financialYearStart,
  loanFormProblems,
  loanState,
  monthStart,
  nextEmiDate,
  outstandingAfter,
  paymentSplit,
  propertyLabel,
  repaidShare,
} from "./asset-finance";

const loan = (o: Partial<Parameters<typeof loanState>[0]> = {}) => ({
  sanctioned_amount: 1000,
  outstanding_amount: 400,
  emi_amount: 50,
  start_date: "2026-01-15",
  end_date: "2028-01-15",
  status: "active",
  enabled: true,
  ...o,
});

describe("asset-finance", () => {
  it("counts days on calendar dates", () => {
    expect(daysBetween("2026-12-13", "2026-12-13")).toBe(0);
    expect(daysBetween("2026-12-13", "2027-01-01")).toBe(19);
    expect(daysBetween("2026-03-01", "2026-02-28")).toBe(-1);
  });

  it("gives each loan one state", () => {
    const t = "2026-12-13";
    expect(loanState(loan(), t)).toBe("active");
    expect(loanState(loan({ end_date: "2027-02-01" }), t)).toBe("closing");
    expect(loanState(loan({ end_date: "2026-11-30" }), t)).toBe("overdue");
    expect(loanState(loan({ end_date: "2026-11-30", outstanding_amount: 0 }), t)).toBe("active");
    expect(loanState(loan({ status: "closed", end_date: "2026-11-30" }), t)).toBe("closed");
    expect(loanState(loan({ status: "default" }), t)).toBe("default");
    expect(loanState(loan({ enabled: false }), t)).toBe("off");
  });

  it("works out repaid share", () => {
    expect(repaidShare(loan())).toBeCloseTo(0.6);
    expect(repaidShare(loan({ sanctioned_amount: null }))).toBeNull();
    expect(repaidShare(loan({ outstanding_amount: null }))).toBeNull();
  });

  it("adds months keeping the day, clamped to month end", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-11-15", 2)).toBe("2027-01-15");
    expect(addMonths("2026-03-10", -3)).toBe("2025-12-10");
    expect(endDateFromTenure("2026-04-01", 240)).toBe("2046-04-01");
    expect(endDateFromTenure(null, 12)).toBeNull();
  });

  it("finds the next EMI date on or after today", () => {
    expect(nextEmiDate(loan(), "2026-12-13")).toBe("2026-12-15");
    expect(nextEmiDate(loan(), "2026-12-15")).toBe("2026-12-15");
    expect(nextEmiDate(loan(), "2026-12-16")).toBe("2027-01-15");
    expect(nextEmiDate(loan({ start_date: "2026-12-01" }), "2026-12-13")).toBe("2027-01-01");
    expect(nextEmiDate(loan({ end_date: "2026-12-14" }), "2026-12-13")).toBeNull();
    expect(nextEmiDate(loan({ status: "closed" }), "2026-12-13")).toBeNull();
    expect(nextEmiDate(loan({ outstanding_amount: 0 }), "2026-12-13")).toBeNull();
    expect(nextEmiDate(loan({ start_date: "2006-05-31", end_date: null }), "2026-12-13")).toBe("2026-12-31");
  });

  it("splits a repayment exactly like the database", () => {
    expect(paymentSplit(120, null, 20)).toEqual({ principal: 100, interest: 20 });
    expect(paymentSplit(120, 90, null)).toEqual({ principal: 90, interest: 30 });
    expect(paymentSplit(120, null, null)).toEqual({ principal: 120, interest: 0 });
    expect(paymentSplit(120, 100, 30)).toHaveProperty("error");
    expect(paymentSplit(0, null, null)).toHaveProperty("error");
    expect(paymentSplit(100, 120, null)).toHaveProperty("error");
    expect(outstandingAfter(loan(), 100)).toBe(300);
    expect(outstandingAfter(loan({ outstanding_amount: null }), 100)).toBe(900);
    expect(outstandingAfter(loan({ outstanding_amount: null, sanctioned_amount: null }), 100)).toBeNull();
  });

  it("checks loan forms", () => {
    const ok = {
      property_id: "p",
      lender_name: "SBI",
      sanctioned_amount: 100,
      outstanding_amount: 50,
      emi_amount: 5,
      interest_rate: 8.5,
      start_date: "2026-01-01",
      end_date: "2030-01-01",
    };
    expect(loanFormProblems(ok)).toEqual([]);
    expect(loanFormProblems({ ...ok, outstanding_amount: 150 })).toHaveLength(1);
    expect(loanFormProblems({ ...ok, end_date: "2025-01-01" })).toHaveLength(1);
    expect(loanFormProblems({ ...ok, property_id: "", lender_name: " " })).toHaveLength(2);
  });

  it("uses India month and financial year", () => {
    expect(monthStart("2026-12-13")).toBe("2026-12-01");
    expect(financialYearStart("2026-12-13")).toBe("2026-04-01");
    expect(financialYearStart("2027-03-31")).toBe("2026-04-01");
    expect(financialYearStart("2027-04-01")).toBe("2027-04-01");
    expect(financialYearLabel("2026-04-01")).toBe("FY 2026-27");
    expect(financialYearLabel("2099-04-01")).toBe("FY 2099-00");
  });

  it("totals expenses for the month and the financial year", () => {
    const t = expenseTotals(
      [
        { expense_date: "2026-12-01", amount: 100, category: "Repair" },
        { expense_date: "2026-12-10", amount: 50, category: "Society" },
        { expense_date: "2026-12-11", amount: 30, category: "Repair" },
        { expense_date: "2026-11-30", amount: 1000, category: "Repair" },
        { expense_date: "2026-03-31", amount: 7, category: "Repair" },
        { expense_date: "2026-12-12", amount: 999, category: "Repair", enabled: false },
        { expense_date: "2026-12-20", amount: 5, category: "Repair" },
      ],
      "2026-12-13",
    );
    expect(t.month).toBe(180);
    expect(t.monthCount).toBe(3);
    expect(t.year).toBe(1180);
    expect(t.byCategory).toEqual([
      ["Repair", 130],
      ["Society", 50],
    ]);
  });

  it("labels properties", () => {
    expect(propertyLabel({ house_number: "A-101", name: "Riverside" })).toBe("A-101 · Riverside");
    expect(propertyLabel({ house_number: "A-101", name: "" })).toBe("A-101");
    expect(propertyLabel(null)).toBe("Unknown property");
  });
});
