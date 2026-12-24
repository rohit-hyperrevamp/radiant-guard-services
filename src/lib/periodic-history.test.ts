import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, error: null as { message: string } | null, filters: [] as string[], ranges: 0 }));
vi.mock("@/integrations/supabase/client", () => {
  const query = (table: string) => {
    let from = 0, to = 999;
    const q: Record<string, unknown> = {};
    for (const f of ["select", "eq", "in", "gte", "order", "neq"]) q[f] = (...a: unknown[]) => { h.filters.push(`${table}.${f}:${String(a[0])}`); return q; };
    q.range = (a: number, b: number) => { from = a; to = b; h.ranges++; return q; };
    q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(h.error ? { data: null, error: h.error } : { data: (h.tables[table] ?? []).slice(from, to + 1), error: null }).then(ok, bad);
    return q;
  };
  return { supabase: { from: query } };
});

import { fetchPeriodicHistory } from "./payroll-engine";
import { periodicPayoutsDue, type DeferredLine, type SnapshotHistory } from "./salary-structure";
import { buildHeldPay, heldPayTotals, type HeldPayEntry } from "./held-pay";
import { buildOwedRegister } from "./employee-recoveries";

const bonus = (amount: number): DeferredLine => ({ name: "Bonus", amount, payout: "quarterly" });
const paidMarker = (amount: number): DeferredLine => ({ ...bonus(amount), paidCycle: { start: "2026-10-01", end: "2026-12-31", label: "Oct 2026 – Dec 2026" } });
const run = (id: string, end: string, deferred: DeferredLine[], version = 1): SnapshotHistory => ({ payroll_run_id: id, candidate_id: "c1", version, period_end: end, deferred });
const dec = (history: SnapshotHistory[], start = "2026-12-01", current = [bonus(100)]) => periodicPayoutsDue(start, "2026-12-31", "c1", current, history)[0]?.amount ?? 0;

describe("cycle pay-out from processed payslips", () => {
  it("a normal quarter pays all three months", () => {
    expect(dec([run("oct", "2026-10-31", [bonus(100)]), run("nov", "2026-11-30", [bonus(100)])])).toBe(300);
  });
  it("an amendment that removed the line wins over the older payslip", () => {
    expect(dec([run("oct", "2026-10-31", [bonus(100)]), run("oct", "2026-10-31", [], 2), run("nov", "2026-11-30", [bonus(100)])])).toBe(200);
  });
  it("a second payroll in the same closing month pays only what is new", () => {
    const first = [run("nov", "2026-11-30", [bonus(100)]), run("dec-a", "2026-12-15", [bonus(100), paidMarker(200)])];
    expect(dec(first, "2026-12-16")).toBe(100);
  });
  it("a pay-out marker of an older payslip version is not counted as paid", () => {
    const first = [run("nov", "2026-11-30", [bonus(100)]), run("dec-a", "2026-12-15", [bonus(100), paidMarker(200)]), run("dec-a", "2026-12-15", [bonus(100)], 2)];
    expect(dec(first, "2026-12-16")).toBe(300);
  });
});

describe("reading that history", () => {
  beforeEach(() => { h.tables = {}; h.error = null; h.filters = []; h.ranges = 0; });
  it("reads every payslip version, page after page, without filtering out empty ones", async () => {
    h.tables.payroll_run_snapshots = Array.from({ length: 1500 }, (_, i) => ({ payroll_run_id: `r${i}`, candidate_id: "c1", version: 1, deferred: [], payroll_runs: { period_end: "2026-10-31" } }));
    const got = await fetchPeriodicHistory("u1", ["c1"], "2026-04-01");
    expect(got.history).toHaveLength(1500);
    expect(got.history[0]!.period_end).toBe("2026-10-31");
    expect(h.filters.some((f) => f.includes(".neq"))).toBe(false);
    expect(h.filters).toContain("payroll_run_snapshots.order:id");
  });
  it("a failed read stops the calculation instead of meaning no history", async () => {
    h.error = { message: "timeout" };
    await expect(fetchPeriodicHistory("u1", ["c1"], "2026-04-01")).rejects.toMatchObject({ message: "timeout" });
  });
});

describe("paid or recovered above what was owed", () => {
  const e = (over: Partial<HeldPayEntry>): HeldPayEntry => ({
    kind: "accrual", candidate_id: "c1", employee_code: "E1", full_name: "A", unit_id: "u1", unit_code: "CLI1", unit_name: "Site",
    period_end: "2026-10-31", line_name: "Bonus", payout: "quarterly", held: false, amount: 100, cycle_start: null, cycle_end: null, paid_on: null, paid_note: null, ...over,
  });
  const paid = (kind: "payroll_paid" | "manual_paid", amount: number) => e({ kind, amount, period_end: null, cycle_start: "2026-10-01", cycle_end: "2026-12-31", paid_on: "2026-12-31" });
  it("shows a cycle paid twice as extra paid and keeps owed at zero", () => {
    const [line] = buildHeldPay([e({}), paid("payroll_paid", 100), paid("manual_paid", 100)], "2027-01-05");
    expect([line!.accrued, line!.paid, line!.owed, line!.overpaid, line!.status]).toEqual([100, 200, 0, 100, "paid"]);
    expect(heldPayTotals([line!]).owed).toBe(0);
  });
  it("shows a payroll pay-out whose months were amended away, but not an old pay-out recorded by hand", () => {
    expect(buildHeldPay([paid("payroll_paid", 100)], "2027-01-05")[0]!.overpaid).toBe(100);
    expect(buildHeldPay([paid("manual_paid", 100)], "2027-01-05")[0]!.overpaid).toBe(0);
    expect(buildHeldPay([e({}), paid("payroll_paid", 100)], "2027-01-05")[0]!.overpaid).toBe(0);
  });
  it("shows ₹500 recovered above a ₹1,000 debt", () => {
    const debt = { id: "d1", candidate_id: "c1", deduction_name: "Advance", deduction_date: "2026-10-05", amount: 1000, installments: 1, source_kind: "manual" };
    const h1 = (amount: number, period_end: string) => ({ deduction_id: "d1", unit_id: "u1", period_start: "2026-10-01", period_end, amount });
    const [row] = buildOwedRegister([debt as never], [h1(1000, "2026-10-31"), h1(500, "2026-11-30")], "2026-12-18");
    expect([row!.recovered, row!.pending, row!.overRecovered, row!.status]).toEqual([1000, 0, 500, "recovered"]);
    expect(buildOwedRegister([debt as never], [h1(400, "2026-10-31")], "2026-12-18")[0]!.overRecovered).toBe(0);
  });
});
