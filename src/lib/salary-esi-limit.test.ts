import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/salary-esi-limit-cli3387.json";
import reliever338 from "./__fixtures__/salary-esi-reliever-cli338.json";
import { settleSalaryLines } from "@/routes/admin.contracts.client-contracts";
import { computeWages, esiCeilingDecision } from "./payroll-calc";
import { contractBillingTotals } from "./contract-rate-display";
import { salaryLinesFromJson } from "./salary-structure";

// Owner 20-Dec (CLI3387 Navbharat): the contract salary screen showed ESIC 204.64 + 886.76
// on a 27,285 gross because it ran "gross * 0.0075" without the ₹21,000 limit, while payroll
// (and the client's sheet) pay 0. The screen must always show exactly what payroll pays.

type Line = { name: string; amount: number; [k: string]: unknown };
type Fx = { components: Line[]; deductions: Line[]; employer_contributions: Line[] };

const esiOf = (lines: { name: string; amount: unknown }[]) =>
  Math.round(lines.filter((l) => /\besi(c)?\b/i.test(l.name)).reduce((s, l) => s + (Number(l.amount) || 0), 0) * 100) / 100;

function screen(s: Fx) {
  const out = settleSalaryLines(salaryLinesFromJson({ salary_structure: s }) as never, []);
  return { ee: esiOf(out.lines.deductions as never), er: esiOf(out.lines.employerContributions as never), net: out.net };
}

function payroll(s: Fx) {
  const w = computeWages(
    { pDays: 26, otDays: 0, otHours: 0, phDays: 0, otherPaidDays: 0, tDays: 26 } as never,
    {
      designationId: "d",
      components: s.components,
      benefits: [],
      deductions: s.deductions,
      employerContributions: s.employer_contributions,
      payrollDayBase: { method: "fixed_days", fixedDays: 26, weeklyOffDay: null },
    } as never,
    30,
    { savedContractOnly: true, epfCapEnabled: true } as never,
  ) as unknown as { deductions: Line[]; employerContributions: Line[]; netPay: number };
  return { ee: esiOf(w.deductions), er: esiOf(w.employerContributions), net: Math.round(w.netPay * 100) / 100 };
}

/** Same structure with Basic lowered so the gross falls under the ₹21,000 limit. */
function underLimit(): Fx {
  const s = structuredClone(fixture) as Fx;
  s.components = s.components.filter((c) => /^(basic|da)$/i.test(c.name));
  s.components.find((c) => /^basic$/i.test(c.name))!.amount = 12000;
  return s;
}

describe("salary screen ESIC = payroll ESIC (₹21,000 limit)", () => {
  it("above the limit: screen and payroll both show no ESIC (CLI3387 sheet: ESIC 0)", () => {
    const s = fixture as Fx;
    const a = screen(s);
    const b = payroll(s);
    expect(a.ee).toBe(0);
    expect(a.er).toBe(0);
    expect(b.ee).toBe(0);
    expect(b.er).toBe(0);
    expect(a.net).toBeCloseTo(25285.02, 2);
    expect(b.net).toBeCloseTo(25285.02, 2);
  });

  it("under the limit: screen and payroll charge the same ESIC", () => {
    const s = underLimit();
    const a = screen(s);
    const b = payroll(s);
    expect(b.ee).toBeGreaterThan(0);
    expect(a.ee).toBeCloseTo(b.ee, 2);
    expect(a.er).toBeCloseTo(b.er, 2);
  });

  it("reliever placed in earnings: ESIC formula '(gross - reliever_charges)' uses the earning (CLI338)", () => {
    const s = reliever338 as Fx;
    const a = screen(s);
    const b = payroll(s);
    expect(b.ee).toBeCloseTo(113.23, 2);
    expect(a.ee).toBeCloseTo(b.ee, 2);
    expect(a.er).toBeCloseTo(b.er, 2);
  });

  it("one rule: the limit decision is the shared esiCeilingDecision", () => {
    const s = fixture as Fx;
    const gross = s.components.reduce((x, c) => x + c.amount, 0);
    const d = esiCeilingDecision({
      deductions: s.deductions,
      employerContributions: s.employer_contributions,
      rateComponents: s.components,
      earnedComponents: s.components,
      earnedGrossExcludingEd: gross,
      savedContractOnly: true,
    });
    expect(d.hasSavedCeiling).toBe(true);
    expect(d.above).toBe(true);
    expect(d.ceiling).toBe(21000);
  });

  it("billing is untouched: a client billed ESIC above the limit keeps it on the invoice", () => {
    const s = fixture as Fx;
    const billedEsic = { name: "ESIC", amount: 886.76, calcType: "percentage", percentage: 3.25, capAmount: 21000, formulaExpression: "gross * 0.0325" };
    const t = contractBillingTotals({ components: s.components, benefits: [], employerContributions: [billedEsic] } as never) as { ctc: number; gross: number };
    expect(t.ctc - t.gross).toBeCloseTo(886.76, 2);
  });
});
