import { describe, expect, it } from "vitest";
import {
  cloneContractResource,
  contractEditorTotals,
  normalizeResourceForEditor,
  type BenefitItem,
} from "@/routes/admin.contracts.client-contracts";
import { contractMonthlyBilling } from "./contract-rate-display";

// The contract resource list shows contractMonthlyBilling of the saved lines (what invoices
// bill); the rate editor's Total Summary and Salary Breakdown show contractEditorTotals.
// They must always be the same figure (owner, 12-Dec: "this should never happen again").

const line = (name: string, amount: number, extra: Partial<BenefitItem> = {}): BenefitItem =>
  ({
    costComponentId: `cc-${name}`,
    name,
    calcType: "fixed",
    percentage: 0,
    baseComponents: [],
    capAmount: null,
    capFlatAmount: null,
    amount,
    state: "",
    formulaMode: null,
    formulaExpression: null,
    formulaVersion: null,
    ...extra,
  }) as BenefitItem;

const formula = (name: string, amount: number, expr: string, extra: Partial<BenefitItem> = {}) =>
  line(name, amount, { calcType: "percentage", formulaMode: "advanced", formulaExpression: expr, ...extra });

function role(employer: BenefitItem[], opts: { rt?: Record<string, boolean>; rf?: boolean; components?: { name: string; amount: number }[] } = {}) {
  return cloneContractResource({
    id: "r1",
    designationId: "",
    serviceTypeId: "",
    quantity: 1,
    shiftHours: 8,
    components: (opts.components ?? [
      { name: "Basic", amount: 13630 },
      { name: "DA", amount: 3900 },
      { name: "HRA", amount: 877 },
      { name: "Washing Allowance", amount: 100 },
      { name: "Uniform Allowance", amount: 300 },
    ]) as never,
    payrollDayBaseId: null,
    billingDayBaseId: null,
    benefits: [],
    deductions: [line("Professional Tax", 200)],
    employerContributions: employer,
    roundOffFinal: opts.rf === true,
    roundOffTotals: opts.rt ?? {},
  } as never);
}

const outside = (r: ReturnType<typeof role>) => contractMonthlyBilling(r);
const inside = (r: ReturnType<typeof role>) => contractEditorTotals(normalizeResourceForEditor(r));

describe("contract role total: inside the editor = outside on the resource list", () => {
  it("management fee on (total_ctc + reliever_charges) counts the reliever once (CON16087)", () => {
    const r = role([
      formula("PF", 1950, "min(basic + da + washing_allowance, 15000) * 0.13"),
      formula("ESIC", 569.73, "(basic + da) * 0.0325"),
      formula("Leave with Wages", 1227.1, "(basic + da) * 0.07"),
      formula("Reliever Charges", 3759.63, "fixed_amount"),
      formula("Management Fee", 658, "(total_ctc + reliever_charges) * 0.025", { roundOff: true }),
    ]);
    const t = inside(r);
    expect(t.mgmtFee).toBe(658);
    expect(t.final).toBe(outside(r));
    expect(t.final).toBe(26971.46);
  });

  it("an ESI-named flat line with no calculation type keeps its amount (CON14941 medical insurance)", () => {
    const r = role([line("PF", 3250), line("ESIC / Medical Insurance", 2000, { calcType: null as never }), line("Management Fee (Fixed)", 5000)]);
    const t = inside(r);
    expect(t.employer).toBe(5250);
    expect(t.final).toBe(outside(r));
  });

  it("a second reliever-named line is kept, counted and never dropped on open (CON15245 increment hike)", () => {
    const r = role([
      line("PF", 1950),
      formula("Reliever Charges 16.67% (Total CTC)", 3477.6, "total_ctc * 0.1667"),
      line("Increment Hike 8% (on Sub Total B + Reliever)", 2582.31),
      line("Custom Management Fee", 900, { costComponentId: "__custom_management_fee__" }),
    ]);
    const n = normalizeResourceForEditor(r);
    expect(n.employerContributions.map((b) => b.name)).toContain("Increment Hike 8% (on Sub Total B + Reliever)");
    expect(inside(r).final).toBe(outside(r));
  });

  it("a percentage add-on without a formula shows the saved, billed amount (CON16023)", () => {
    const r = role([
      line("PF", 1950),
      line("Reliever Charges", 4992.18, {
        calcType: "percentage",
        percentage: 16.67,
        baseComponents: [
          { label: "CTC", operator: "+" },
          { label: "Management Fee", operator: "-" },
        ] as never,
      }),
      line("Management Fee", 6482.06),
    ]);
    const t = inside(r);
    expect(t.reliever).toBe(4992.18);
    expect(t.final).toBe(outside(r));
  });

  it("saved per-total rounding applies the same inside and outside", () => {
    const r = role([formula("ESIC", 569.73, "(basic + da) * 0.0325"), formula("Reliever Charges", 0, "total_ctc / 6")], {
      rt: { ctc: true, billing: true },
      rf: true,
    });
    const t = inside(r);
    expect(Number.isInteger(t.ctc)).toBe(true);
    expect(t.final).toBe(outside(r));
  });
});
