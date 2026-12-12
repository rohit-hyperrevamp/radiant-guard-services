import { describe, expect, it } from "vitest";
import {
  cloneContractResource,
  computeBenefitAmount,
  contractEditorTotals,
  loadResourceLinesForEditor,
  normalizeResourceForEditor,
  settleStepDeductions,
  settleStepEmployer,
  settleStepOverlay,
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

  // CLI911 (CON10667, 12-Dec): list ₹16,489.19, editor ₹16,505.00. The editor read `gross`
  // as wage components + Uniform Allowance benefit; payroll's `gross` is the wage components
  // only, so the employer ESIC formula (which adds the uniform itself) counted it twice.
  const cli911 = () =>
    cloneContractResource({
      id: "cli911",
      designationId: "",
      serviceTypeId: "",
      quantity: 3,
      shiftHours: 8,
      components: [
        { name: "Basic", amount: 5000 },
        { name: "DA", amount: 3645 },
        { name: "HRA 5% (Basic+DA)", amount: 432.25, formulaMode: "advanced", formulaExpression: "(basic + da) * 0.05" },
        { name: "Bonus / Exgratia 8.33% (Basic+DA)", amount: 720.1285, formulaMode: "advanced", formulaExpression: "(basic + da) * 0.0833" },
        { name: "NFH", amount: 518.7, formulaMode: "advanced", formulaExpression: "(basic + da) * 0.06" },
        { name: "Conveyance Allowance", amount: 100 },
        { name: "Leave (Paid Leaves @ 1%)", amount: 86.45, formulaMode: "advanced", formulaExpression: "(basic + da) * 0.01" },
        { name: "Washing Allowance", amount: 100 },
      ] as never,
      payrollDayBaseId: null,
      billingDayBaseId: null,
      benefits: [formula("Uniform Allowance 3% (Basic+DA)", 259.35, "(basic + da) * 0.03", { contractOverride: true })],
      deductions: [
        formula("PF", 1037.4, "(basic + da) * 0.12"),
        formula("ESIC", 182.28, "(gross - washing_allowance - leave_paid_leaves_1) * 0.0175", { capAmount: 21000 }),
        line("Professional Tax", 200),
      ],
      employerContributions: [
        line("Govt Labour Welfare Fund", 6),
        formula("PF", 1123.85, "(basic + da) * 0.13"),
        formula("ESIC", 511.1892, "(gross - washing_allowance + (basic + da) * 0.03) * 0.0475"),
        formula("Gratuity 4% (Basic+DA)", 345.8, "(basic + da) * 0.04"),
        formula("Custom Reliever Charges", 2141.45, "total_ctc / 6", { costComponentId: "__custom_reliever_charges__" }),
        formula("Management Fee", 1499.02, "(total_ctc + reliever_charges) * 0.1"),
      ],
      roundOffFinal: false,
      roundOffTotals: {},
    } as never);

  it("formula `gross` is payroll's gross: wage components only (CLI911 employer ESIC)", () => {
    const r = cli911();
    const esic = r.employerContributions[2];
    expect(Math.round(computeBenefitAmount(esic, r.components, r.benefits, [], r.employerContributions) * 100) / 100).toBe(511.19);
    const ded = settleStepDeductions(r.deductions, r.components, r.benefits, []);
    expect(Math.round(ded[1].amount * 100) / 100).toBe(182.28);
  });

  it("opening CLI911 shows the list rate, and re-running its formulas changes nothing", () => {
    const r = cli911();
    expect(outside(r)).toBe(16489.19);
    const opened = { ...r, ...loadResourceLinesForEditor(r, []) };
    expect(contractEditorTotals(opened).final).toBe(16489.19);
    const employer = settleStepEmployer(opened.employerContributions, opened.components, opened.benefits, []);
    expect(contractEditorTotals({ ...opened, employerContributions: employer }).final).toBe(16489.19);
  });

  it("an opened role shows its saved statutory ESI, never a refilled one", () => {
    const statutory = line("ESIC", 640, { calcType: "percentage", percentage: 3.25 });
    const r = role([line("PF", 1950), statutory]);
    expect(contractEditorTotals(normalizeResourceForEditor(r)).final).toBe(outside(r));
    // Only after the user changes a line is the live statutory amount used.
    expect(contractEditorTotals(normalizeResourceForEditor(r), { liveEsi: true }).final).not.toBe(outside(r));
  });

  it("editing a role never re-links a flat 'ESIC / Medical Insurance' amount (CLI2157)", () => {
    const flat = line("ESIC / Medical Insurance", 2000, { calcType: null as never, costComponentId: "esi-master" });
    const master = {
      id: "esi-master", name: "ESIC / Medical Insurance", code: "ESIEMPLOYERCONTRIBUTIONNET", calcType: "percentage", percentage: 3.25,
      baseComponents: [{ label: "Gross", operator: "+" }], capAmount: 21000, capFlatAmount: null, amount: null, state: "", description: "",
      party: "employer", deductionCalcType: "earned_salary", fixedCalcMethod: "flat", fixedDutyComponents: [], fixedDutyDivisor: "base_days",
      formulaMode: "advanced", formulaExpression: "gross * 0.0325",
    } as never;
    const r = role([line("PF", 3250), flat]);
    const step = settleStepOverlay([master], r.components as never, r.benefits, []);
    const employer = step.employer(r.employerContributions);
    expect(employer.find((b) => b.name === "ESIC / Medical Insurance")?.amount).toBe(2000);
  });

  it("editing a role keeps the list's reliever when it names a fixed service charge (CLI2369)", () => {
    const r = role([
      line("PF", 1044),
      line("Service Charge to the Agency", 900),
      formula("Reliever Charges 1/6th (Monthly Salary)", 0, "(total_ctc + service_charge_to_the_agency) / 6", { roundOff: true, contractOverride: true }),
    ]);
    const employer = settleStepEmployer(r.employerContributions, r.components, r.benefits, []);
    expect(contractEditorTotals({ ...r, employerContributions: employer }, { liveEsi: true }).final).toBe(outside(r));
  });
});
