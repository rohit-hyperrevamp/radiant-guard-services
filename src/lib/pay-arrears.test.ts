import { describe, expect, it } from "vitest";
import { payArrearsFromRows } from "@/lib/rate-arrears";

const row = (id: string, gross: number, epf: number, esic: number, erEpf: number) => ({
  id, name: `P ${id}`, employeeCode: id.toUpperCase(),
  wages: {
    earnedGross: gross, totalDeductions: epf + esic, netPay: gross - epf - esic, totalEmployerContributions: erEpf,
    deductions: [{ name: "EE EPF 12%", amount: epf }, { name: "EE ESIC 0.75%", amount: esic }],
    employerContributions: [{ name: "ER EPF 13%", amount: erEpf }],
  },
});

describe("staff arrears from payroll rows", () => {
  const period = { start: "2026-09-01", end: "2026-09-30" };

  it("pays the gross difference with EPF / ESIC worked out as payroll would", () => {
    const out = payArrearsFromRows([row("a", 15000, 1800, 112.5, 1950)], [row("a", 16000, 1800, 120, 1950)], period);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ candidate_id: "a", amount: 1000, deductions: 7.5, net: 992.5, employer: 0, old_gross: 15000, new_gross: 16000 });
    expect(out[0].heads).toEqual([{ name: "EE ESIC 0.75%", side: "deduction", amount: 7.5 }]);
  });

  it("never recovers pay when the rate went down, and skips people with no change", () => {
    const out = payArrearsFromRows([row("a", 16000, 0, 0, 0), row("b", 9000, 0, 0, 0)], [row("a", 15000, 0, 0, 0), row("b", 9000, 0, 0, 0)], period);
    expect(out).toEqual([]);
  });

  it("adds up a person's several lines at the site and ignores blocked rows", () => {
    const out = payArrearsFromRows(
      [row("a", 5000, 0, 0, 0), row("a", 3000, 0, 0, 0), { id: "c", wages: null }],
      [row("a", 5500, 0, 0, 0), row("a", 3300, 0, 0, 0), { id: "c", wages: null }],
      period,
    );
    expect(out.map((o) => [o.candidate_id, o.amount])).toEqual([["a", 800]]);
  });
});
