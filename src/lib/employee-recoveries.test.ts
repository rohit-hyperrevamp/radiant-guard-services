import { describe, expect, it } from "vitest";
import {
  applyRecoveries,
  buildOwedRegister,
  isRecoverable,
  owedKind,
  owedTotals,
  recoveredOutside,
  recoveryDue,
  recoveryLineName,
  type OwedSource,
  type RecoveryHistoryRow,
} from "@/lib/employee-recoveries";
import { computeWages, perDutyBuckets } from "@/lib/payroll-calc";
import { deferredEarned, periodicCostAdjustment, toSalaryRow } from "@/lib/salary-structure";
import { latestPostedPayrollTotals } from "@/lib/finance-posted-totals";
import { buildHeldPay, heldPayTotals, type HeldPayEntry } from "@/lib/held-pay";

const ded = (over: Partial<OwedSource> = {}): OwedSource => ({
  id: "d1",
  candidate_id: "c1",
  deduction_name: "Uniform Shirt",
  deduction_date: "2026-10-05",
  amount: 1500,
  installments: 3,
  source_kind: "issuance",
  unit_id: "u1",
  ...over,
});
const hist = (
  amount: number,
  period_end: string,
  over: Partial<RecoveryHistoryRow> = {},
): RecoveryHistoryRow => ({
  deduction_id: "d1",
  unit_id: "u1",
  period_start: `${period_end.slice(0, 8)}01`,
  period_end,
  amount,
  ...over,
});
const slip = (gross: number, deductions: number) => ({
  earnedGross: gross,
  totalDeductions: deductions,
  netPay: gross - deductions,
  deductions: [{ name: "EE PF", amount: deductions }],
});

describe("what an employee owes: recovery through payroll", () => {
  it("only debts carry forward — payroll's own amendment lines, refunds and day adjustments keep their rule", () => {
    expect(isRecoverable(ded())).toBe(true);
    expect(isRecoverable(ded({ source_kind: "payroll_amendment" }))).toBe(false);
    expect(isRecoverable(ded({ source_kind: "payroll_run" }))).toBe(false);
    expect(isRecoverable(ded({ amount: -200, source_kind: null }))).toBe(false);
    expect(isRecoverable(ded({ entry_mode: "days_x_per_day", include_in_total_days: true }))).toBe(
      false,
    );
  });

  it("splits ₹1,500 in 3 into ₹500 a month until it is all recovered", () => {
    expect(recoveryDue(ded(), 0)?.due).toBe(500);
    expect(recoveryDue(ded(), 0)?.instalment).toBe(1);
    expect(recoveryDue(ded(), 500)?.instalment).toBe(2);
    expect(recoveryDue(ded(), 1000)?.due).toBe(500);
    expect(recoveryDue(ded(), 1500)).toBeNull();
    // A missed month never loses a part: the next payslip simply takes the next one.
    expect(recoveryDue(ded({ deduction_date: "2026-06-01" }), 0)?.due).toBe(500);
  });

  it("puts rounding paise on the last part", () => {
    const d = ded({ amount: 1000, installments: 3 });
    expect(recoveryDue(d, 0)?.due).toBe(333.33);
    expect(recoveryDue(d, 666.66)?.due).toBe(333.34);
  });

  it("does not count the run being recalculated (amendment) as already recovered", () => {
    const rows = [hist(500, "2026-10-31"), hist(500, "2026-11-30", { period_start: "2026-11-01" })];
    expect(recoveredOutside(rows, "u1", "2026-11-01").get("d1")).toBe(500);
    expect(recoveredOutside(rows, "u2", "2026-11-01").get("d1")).toBe(1000);
  });

  it("adds the part to the payslip and keeps net pay and the 50% limit", () => {
    const due = [recoveryDue(ded(), 0)!];
    const ok = applyRecoveries(slip(18000, 2000), due);
    expect(ok.applied).toEqual([{ id: "d1", amount: 500 }]);
    expect(ok.wages.totalDeductions).toBe(2500);
    expect(ok.wages.netPay).toBe(15500);
    expect(ok.wages.deductions.at(-1)).toEqual({
      name: "Uniform Shirt — part 1 of 3",
      amount: 500,
    });
    // Half of ₹3,000 gross = ₹1,500 of deductions in all; ₹1,300 already taken → only ₹200 now.
    const tight = applyRecoveries(slip(3000, 1300), due);
    expect(tight.applied).toEqual([{ id: "d1", amount: 200 }]);
    expect(tight.wages.netPay).toBe(1500);
    // Nothing room → nothing taken, payslip unchanged.
    const none = applyRecoveries(slip(1000, 600), due);
    expect(none.applied).toEqual([]);
    expect(none.wages.netPay).toBe(400);
  });

  it("takes the oldest debt first", () => {
    const a = recoveryDue(
      ded({ id: "new", deduction_date: "2026-11-01", amount: 300, installments: 1 }),
      0,
    )!;
    const b = recoveryDue(
      ded({ id: "old", deduction_date: "2026-09-01", amount: 300, installments: 1 }),
      0,
    )!;
    const r = applyRecoveries(slip(1000, 0), [a, b]);
    expect(r.applied.map((x) => x.id)).toEqual(["old", "new"]);
  });
});

describe("Owed to us register", () => {
  it("shows total, split, recovered and pending from processed payslips", () => {
    const [row] = buildOwedRegister(
      [ded()],
      [hist(500, "2026-10-31"), hist(500, "2026-11-30")],
      "2026-12-18",
    );
    expect(row).toMatchObject({
      total: 1500,
      instalments: 3,
      perInstalment: 500,
      recovered: 1000,
      pending: 500,
      partsPaid: 2,
      status: "recovering",
      lastRecoveredIn: "2026-11-30",
      kind: "Uniform",
    });
    expect(row.history.map((h) => h.amount)).toEqual([500, 500]);
  });

  it("an instalment plan saved as monthly rows is one debt", () => {
    const parts = [1, 2, 3].map((k) =>
      ded({
        id: `p${k}`,
        emi_group_id: "g1",
        amount: 1000,
        installments: 1,
        deduction_date: `2026-1${k - 1}-01`,
        deduction_name: "Salary Advance",
        source_kind: null,
        deduction_type_code: "salary_advance",
      }),
    );
    const [row] = buildOwedRegister(
      parts,
      [hist(1000, "2026-10-31", { deduction_id: "p1" })],
      "2026-12-18",
    );
    expect(row).toMatchObject({
      total: 3000,
      instalments: 3,
      recovered: 1000,
      pending: 2000,
      kind: "Advance",
      ids: ["p1", "p2", "p3"],
    });
  });

  it("marks recovered, waiting, and leavers to settle in full & final", () => {
    expect(buildOwedRegister([ded()], [hist(1500, "2026-10-31")], "2026-12-18")[0]!.status).toBe(
      "recovered",
    );
    expect(buildOwedRegister([ded()], [], "2026-12-18")[0]!.status).toBe("waiting");
    expect(
      buildOwedRegister([ded({ deduction_date: "2026-12-02" })], [], "2026-12-18")[0]!.status,
    ).toBe("not_started");
    const left = buildOwedRegister(
      [ded({ left_site: "left" })],
      [hist(500, "2026-10-31")],
      "2026-12-18",
    );
    expect(left[0]!.status).toBe("settle");
    expect(owedTotals(left)).toMatchObject({
      total: 1500,
      recovered: 500,
      pending: 1000,
      settle: 1000,
      people: 1,
    });
  });

  it("names categories", () => {
    expect(
      owedKind({
        deduction_name: "Advance",
        deduction_type_code: "advance_recovery",
        source_kind: null,
      }),
    ).toBe("Advance");
    expect(
      owedKind({
        deduction_name: "Loss of torch",
        deduction_type_code: "theft",
        source_kind: null,
      }),
    ).toBe("Fine / damage");
    expect(
      owedKind({ deduction_name: "ID card", deduction_type_code: "id_card", source_kind: null }),
    ).toBe("Fees");
  });
});

describe("per-duty lines with nothing ticked", () => {
  it("count every regular paid duty instead of paying zero", () => {
    expect(perDutyBuckets([])).toEqual(["p_days", "ph_days", "other_paid_days"]);
    expect(perDutyBuckets(null)).toEqual(["p_days", "ph_days", "other_paid_days"]);
    expect(perDutyBuckets(["ot_days"])).toEqual(["ot_days"]);
    const w = computeWages(
      { pDays: 25, phDays: 1, otDays: 2, otHours: 0, otherPaidDays: 0, tDays: 28 },
      {
        components: [{ name: "Basic", amount: 13000 }],
        designationId: "g",
        benefits: [],
        deductions: [],
        employerContributions: [
          {
            name: "ESIC",
            amount: 655,
            calcType: "fixed",
            fixedCalcMethod: "per_duty",
            fixedDutyComponents: [],
            fixedDutyDivisor: "fixed_26",
          },
        ],
        payrollDayBase: { method: "fixed_days", fixedDays: 26, weeklyOffDay: null },
      } as never,
      31,
      { savedContractOnly: true } as never,
    );
    // ₹655 ÷ 26 × (25 P + 1 PH) = ₹655; Extra Duty is not in it.
    expect(w.employerContributions.find((c) => c.name === "ESIC")?.amount).toBe(655);
  });
});

describe("bonus build-up and employer cost", () => {
  it("a yearly bonus with a formula accrues on this month's earned pay, not the saved amount", () => {
    const row = toSalaryRow({
      salary_structure: {
        components: [
          { name: "Basic", amount: 15000 },
          {
            name: "Bonus",
            amount: 1000,
            payout: "yearly",
            formulaMode: "advanced",
            formulaExpression: "basic * 8.33 / 100",
          },
        ],
        benefits: [],
        deductions: [],
        employer_contributions: [],
      },
    });
    const deferred = (row as unknown as { salary_deferred: { name: string; formulaExpression?: string }[] })
      .salary_deferred;
    expect(deferred[0]!.formulaExpression).toBe("basic * 8.33 / 100");
    const w = computeWages(
      { pDays: 26, phDays: 0, otDays: 0, otHours: 0, otherPaidDays: 0, tDays: 26 },
      {
        components: [{ name: "Basic", amount: 15000 }],
        designationId: "g",
        benefits: [],
        deductions: [],
        employerContributions: [],
        salaryDeferred: deferred,
        payrollDayBase: { method: "fixed_days", fixedDays: 26, weeklyOffDay: null },
      } as never,
      31,
    );
    expect(w.deferredFormulaEarned?.Bonus).toBe(1249.5);
    expect(deferredEarned(deferred as never, w)[0]!.amount).toBe(1249.5);
  });

  it("counts the bonus as cost in the month it is earned and not again at pay-out", () => {
    expect(periodicCostAdjustment([{ name: "Bonus", amount: 1110, payout: "quarterly" }])).toBe(
      1110,
    );
    // Held employer contribution: already in the monthly contributions.
    expect(
      periodicCostAdjustment([{ name: "Gratuity", amount: 500, payout: "yearly", held: true }]),
    ).toBe(0);
    // Pay-out month: this month's share is a cost, the whole cycle paid out is not.
    expect(
      periodicCostAdjustment([
        { name: "Bonus", amount: 1135, payout: "quarterly" },
        {
          name: "Bonus",
          amount: 3356,
          payout: "quarterly",
          paidCycle: { start: "2027-01-01", end: "2027-03-31", label: "Q4" },
        },
      ]),
    ).toBe(-2221);
    const posted = latestPostedPayrollTotals([
      {
        payroll_run_id: "r1",
        version: 1,
        unit_id: "u1",
        gross: 20000,
        total_deductions: 0,
        net_pay: 20000,
        total_employer: 2000,
        employer_contributions: [],
        deferred: [{ name: "Bonus", amount: 1110, payout: "quarterly" }],
      },
    ]);
    expect(posted.get("u1")!.employerCost).toBe(3110);
  });
});

describe("held pay: people who left", () => {
  const e = (over: Partial<HeldPayEntry>): HeldPayEntry => ({
    kind: "accrual",
    candidate_id: "c1",
    employee_code: "E1",
    full_name: "Ravi",
    unit_id: "u1",
    unit_code: "CLI1",
    unit_name: "Site",
    period_end: "2026-04-30",
    line_name: "Bonus",
    payout: "yearly",
    held: false,
    amount: 1000,
    cycle_start: null,
    cycle_end: null,
    paid_on: null,
    paid_note: null,
    ...over,
  });
  it("shows a leaver as settle in full & final with no projection", () => {
    const [line] = buildHeldPay([e({ left_site: "left" })], "2026-12-18");
    expect(line).toMatchObject({
      status: "settle",
      monthsLeft: 0,
      expectedTotal: 1000,
      owed: 1000,
      leftSite: "left",
    });
    expect(heldPayTotals([line!]).due).toBe(1000);
    const [stay] = buildHeldPay([e({})], "2026-12-18");
    expect(stay!.status).toBe("building");
    expect(stay!.expectedTotal).toBe(12000);
  });
});

describe("recovery parts and source (owner 18-Dec)", () => {
  const debt = { id: "u1", candidate_id: "p", deduction_name: "Blue Trouser", deduction_date: "2026-01-05", amount: 950, installments: 3, source_kind: "issuance", description: "Auto-created on OTP acknowledgement of issuance ISS-77 — Blue Trouser (size 32) × 2 @ ₹475 (unit uniform not included in contract)" };
  it("numbers parts from real payslips when the plan changes halfway (3 → 2 parts)", () => {
    const jan = recoveryDue(debt, 0, 0)!;
    expect([jan.due, jan.instalment, jan.instalments]).toEqual([316.67, 1, 3]);
    const feb = recoveryDue({ ...debt, installments: 2 }, 316.67, 1)!;
    expect([feb.due, feb.instalment, feb.instalments]).toEqual([475, 2, 3]);
    const mar = recoveryDue({ ...debt, installments: 2 }, 791.67, 2)!;
    expect([mar.due, mar.instalment, mar.instalments]).toEqual([158.33, 3, 3]);
    expect(recoveryLineName(feb)).toBe("Blue Trouser — part 2 of 3");
  });
  it("says where the debt came from", () => {
    const due = recoveryDue(debt, 316.67, 1)!;
    expect(due.source).toContain("Uniform hand-over ISS-77 on 05 Jan 2026 — Blue Trouser (size 32) × 2 @ ₹475");
    expect(due.source).toContain("₹950 in 3 monthly parts");
    expect(due.source).toContain("₹316.67 already recovered");
    expect(recoveryDue({ ...debt, source_kind: "manual", description: null, installments: 1 }, 0, 0)!.source).toBe("Entered on the Deductions page, dated 05 Jan 2026 · ₹950 in one go");
  });
});

describe("instalment parts (28-Dec audit)", () => {
  const plan = (amount: number, installments: number) => ({ id: "x", amount, installments, deduction_name: "Loan", deduction_date: "2026-12-01" }) as never;
  const run = (amount: number, installments: number) => {
    const parts: string[] = [];
    let got = 0;
    for (let k = 0; k < 40; k++) {
      const r = recoveryDue(plan(amount, installments), got, k);
      if (!r) break;
      parts.push(`${r.due} ${r.instalment}/${r.instalments}`);
      got = Math.round((got + r.due) * 100) / 100;
    }
    return { parts, got };
  };
  it("takes the paise in the last part instead of adding one more payslip", () => {
    expect(run(1000, 3)).toEqual({ parts: ["333.33 1/3", "333.33 2/3", "333.34 3/3"], got: 1000 });
    expect(run(100, 3).parts).toHaveLength(3);
    expect(run(1000, 12)).toMatchObject({ got: 1000 });
    expect(run(1000, 12).parts).toHaveLength(12);
    expect(run(0.05, 7).got).toBe(0.05);
  });
  it("does not call a part the last one when the payslip limit cut it", () => {
    const r = recoveryDue(plan(20000, 1), 11464.19, 1)!;
    expect(recoveryLineName(r, 2168.94)).toBe("Loan — part 2");
    expect(recoveryLineName(r, r.due)).toBe("Loan — part 2 of 2");
  });
});
