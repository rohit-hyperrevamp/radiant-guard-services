import { describe, expect, it } from "vitest";
import { buildHeldPay, heldPayCategory, heldPayTotals, type HeldPayEntry } from "@/lib/held-pay";

const acc = (
  period_end: string,
  amount: number,
  over: Partial<HeldPayEntry> = {},
): HeldPayEntry => ({
  kind: "accrual",
  candidate_id: "c1",
  employee_code: "E1",
  full_name: "Ravi",
  unit_id: "u1",
  unit_code: "CLI1",
  unit_name: "Site 1",
  period_end,
  line_name: "Bonus",
  payout: "yearly",
  held: false,
  amount,
  cycle_start: null,
  cycle_end: null,
  paid_on: null,
  paid_note: null,
  ...over,
});

describe("held pay", () => {
  it("builds up a yearly bonus month by month in the financial year and projects the cycle total", () => {
    const lines = buildHeldPay(
      [acc("2026-04-30", 1000), acc("2026-05-31", 1000), acc("2026-06-30", 1200)],
      "2026-07-15",
    );
    expect(lines).toHaveLength(1);
    const l = lines[0];
    expect(l.cycleStart).toBe("2026-04-01");
    expect(l.cycleEnd).toBe("2027-03-31");
    expect(l.accrued).toBe(3200);
    expect(l.lastMonth).toBe(1200);
    expect(l.monthsLeft).toBe(9); // Jul..Mar
    expect(l.expectedTotal).toBe(3200 + 1200 * 9); // a raise flows into the projection
    expect(l.status).toBe("building");
  });

  it("21-to-20 window: the month ending 20 Mar closes the yearly cycle", () => {
    const l = buildHeldPay([acc("2027-02-20", 500), acc("2027-03-20", 500)], "2027-04-25")[0];
    expect(l.cycleEnd).toBe("2027-03-31");
    expect(l.monthsLeft).toBe(0);
    expect(l.status).toBe("due");
    expect(l.owed).toBe(1000);
  });

  it("keeps each site and each cycle separate and marks payroll / manual pay-outs", () => {
    const lines = buildHeldPay(
      [
        acc("2026-04-30", 300, { payout: "quarterly" }),
        acc("2026-05-31", 300, { payout: "quarterly" }),
        acc("2026-06-30", 300, { payout: "quarterly" }),
        {
          ...acc("2026-06-30", 900, { payout: "quarterly" }),
          kind: "payroll_paid",
          cycle_start: "2026-04-01",
          cycle_end: "2026-06-30",
          paid_on: "2026-06-30",
          paid_note: "Paid in payroll",
        },
        acc("2026-07-31", 300, { payout: "quarterly" }),
        acc("2026-07-31", 250, { payout: "quarterly", unit_id: "u2", unit_code: "CLI2" }),
        {
          ...acc("2026-07-31", 100, { payout: "quarterly", unit_id: "u2", unit_code: "CLI2" }),
          kind: "manual_paid",
          period_end: null,
          cycle_start: "2026-07-01",
          cycle_end: "2026-09-30",
          paid_on: "2026-08-02",
          paid_note: "UTR 1",
        },
      ],
      "2026-08-10",
    );
    const q1 = lines.find((l) => l.unitId === "u1" && l.cycleStart === "2026-04-01")!;
    expect(q1.status).toBe("paid");
    expect(q1.owed).toBe(0);
    const q2 = lines.find((l) => l.unitId === "u1" && l.cycleStart === "2026-07-01")!;
    expect(q2.status).toBe("building");
    expect(q2.expectedTotal).toBe(900);
    const s2 = lines.find((l) => l.unitId === "u2")!;
    expect(s2.status).toBe("part_paid");
    expect(s2.owed).toBe(150);
    const t = heldPayTotals(lines);
    expect(t.owed).toBe(300 + 150);
    expect(t.due).toBe(150);
  });

  it("ignores monthly and zero lines and keeps held employer contributions flagged", () => {
    const lines = buildHeldPay(
      [
        acc("2026-04-30", 0),
        acc("2026-04-30", 100, { payout: "monthly" }),
        acc("2026-04-30", 400, {
          line_name: "ER Gratuity 4.81%",
          held: true,
          payout: "half_yearly",
        }),
      ],
      "2026-05-01",
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].held).toBe(true);
    expect(lines[0].category).toBe("Gratuity");
    expect(lines[0].cycleEnd).toBe("2026-09-30");
  });

  it("categorises new line names without code changes", () => {
    expect(heldPayCategory("Statutory Bonus 8.33% (Basic + DA)")).toBe("Bonus");
    expect(heldPayCategory("Leave with Wages")).toBe("Leave");
    expect(heldPayCategory("Night Allowance 5%")).toBe("Night Allowance");
  });
});
