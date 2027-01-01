import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ payload: null as { additions: Record<string, unknown>[]; deductions: Record<string, unknown>[] } | null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: "actor" } } } }) },
  from: () => ({ select: async () => ({ data: [{ id: "t", code: "general_deduction", name: "General" }], error: null }) }),
  rpc: async (_n: string, a: { _payload: never }) => { state.payload = a._payload; return { error: null, data: 0 }; },
} }));
import { amendmentDeltasFor, amendmentPayslips } from "./payroll-amendment-deltas";
import { processPayrollAmendment } from "./payroll-process";

type L = { name: string; amount: number };
const inc = (amount: number): L => ({ name: "Incentive", amount });
const sum = (l: L[]) => l.reduce((n, x) => n + x.amount, 0);
const slip = (days: number, basic: number, additions: L[], deductions: L[] = []) => ({ days, earnings: [{ name: "Basic", amount: basic }], additions, deductions, gross: basic + sum(additions), net: basic + sum(additions) - sum(deductions) });
type Slip = ReturnType<typeof slip>;

/** What the amendment pays (+) or takes back (−) in the next payroll, wages side and deductions side. */
async function amend(paid: Slip, now: Slip, amended: string[] | null = ["g1"]) {
  const deltas = amendmentDeltasFor({
    amendmentPending: true, lastSnapshotVersion: 1, guardChoices: null, leaveIds: new Set(), amendedCandidateIds: amended ? new Set(amended) : null,
    snapshots: [{ candidate_id: "g1", version: 1, employee_code: "1", full_name: "Guard", paid_days: paid.days, ed_days: 0, gross: paid.gross, total_deductions: sum(paid.deductions), total_employer: 0, net_pay: paid.net, earnings: paid.earnings, deductions: paid.deductions, employer_contributions: [], additions: paid.additions, on_hold: false, posted_at: "" }],
    rows: [{ id: "g1", employeeCode: "1", name: "Guard", totals: { tDays: now.days, otDays: 0 }, wages: { components: now.earnings, additions: now.additions, deductions: now.deductions, employerContributions: [], earnedGross: now.gross, totalDeductions: sum(now.deductions), totalEmployerContributions: 0, netPay: now.net } }] as never,
  });
  await processPayrollAmendment({ runId: "run", unitId: "site", unitLabel: "Site", periodStart: "2026-09-01", periodEnd: "2026-09-30", version: 2, deltas, rows: [], heldCandidateIds: [] });
  const amounts = (l: Record<string, unknown>[]) => l.map((x) => x["amount"]);
  return { people: deltas.length, additions: amounts(state.payload!.additions), deductions: amounts(state.payload!.deductions), note: String(state.payload!.additions[0]?.["description"] ?? "") };
}
beforeEach(() => { state.payload = null; });

describe("payroll amendment and additions", () => {
  it("pays an incentive entered after processing together with the extra days", async () => {
    const r = await amend(slip(20, 10000, []), slip(22, 11000, [inc(1500)]));
    expect(r.additions).toEqual([2500]);
    expect(r.note).toContain("Incentive ₹0.00 → ₹1500.00");
  });
  it("pays it even when the attendance change itself lowers the wages", async () => {
    const r = await amend(slip(22, 11000, []), slip(20, 10000, [inc(1500)]));
    expect(r.additions).toEqual([500]);
    expect(r.deductions).toEqual([]);
  });
  it("pays it to a guard whose attendance did not move (his new payslip version records it as paid)", async () => {
    const r = await amend(slip(20, 10000, []), slip(20, 10000, [inc(1500)]), ["someone-else"]);
    expect(r.people).toBe(1);
    expect(r.additions).toEqual([1500]);
  });
  it("ordinary amendments are unchanged", async () => {
    expect((await amend(slip(20, 10000, []), slip(22, 11000, []))).additions).toEqual([1000]);
    // An incentive already on the paid payslip is never paid again.
    expect((await amend(slip(20, 10000, [inc(1500)]), slip(22, 11000, [inc(1500)]))).additions).toEqual([1000]);
    expect((await amend(slip(20, 10000, [inc(1500)]), slip(20, 10000, [inc(1500)]), [])).people).toBe(0);
    // Wages of someone whose attendance did not move are still never adjusted.
    expect((await amend(slip(20, 10000, []), slip(20, 10400, []), [])).people).toBe(0);
    expect((await amend(slip(20, 10000, []), slip(20, 10400, [inc(1500)]), [])).people).toBe(0);
  });
});

describe("an amendment never loses or repeats money", () => {
  const paid = (id: string, net: number, recoveries: { id: string; amount: number }[] = []) => ({
    candidate_id: id, version: 1, employee_code: id, full_name: id, paid_days: 26, ed_days: 0, gross: net, total_deductions: 0, total_employer: 0, net_pay: net,
    earnings: [{ name: "Basic", amount: net }], deductions: [], employer_contributions: [], additions: [], recoveries, on_hold: false, posted_at: "",
  });
  const now = (id: string, net: number) => ({ id, employeeCode: id, name: id, totals: { tDays: 26, otDays: 0 }, wages: { components: [{ name: "Basic", amount: net }], additions: [], deductions: [], employerContributions: [], earnedGross: net, totalDeductions: 0, totalEmployerContributions: 0, netPay: net } });
  const base = { amendmentPending: true, lastSnapshotVersion: 1, leaveIds: new Set<string>() };

  it("moving a paid month to another guard takes it back from the first one", () => {
    const deltas = amendmentDeltasFor({ ...base, guardChoices: null, amendedCandidateIds: new Set(["a", "b"]), snapshots: [paid("a", 26000)] as never, rows: [now("b", 26000)] as never });
    expect(deltas.map((d) => [d.candidateId, d.after.netPay - d.before.netPay]).sort()).toEqual([["a", -26000], ["b", 26000]]);
    // A client correction asks for each guard instead; without "take it back" nothing is recovered.
    expect(amendmentDeltasFor({ ...base, guardChoices: {}, amendedCandidateIds: new Set(["a"]), snapshots: [paid("a", 26000)] as never, rows: [] })).toEqual([]);
  });

  it("people it does not adjust keep the payslip they were paid on", () => {
    const row = (id: string, netPay: number, recoveries: { id: string; amount: number }[] = []) => ({ candidateId: id, employeeCode: id, name: id, deductions: [], employerContributions: [], additions: [], recoveries, netPay });
    // g: a uniform charge entered after the payroll; n: never paid here and not adjusted; x: adjusted.
    const out = amendmentPayslips([row("g", 19100, [{ id: "uniform", amount: 900 }]), row("x", 21000), row("n", 5000)], [paid("g", 20000), paid("x", 20000)] as never, new Set(["x"]));
    expect(out.map((r) => [r.candidateId, r.netPay, r.recoveries])).toEqual([["x", 21000, []], ["g", 20000, []]]);
  });

  it("the difference is dated in the first payroll still open", async () => {
    await processPayrollAmendment({ runId: "run", unitId: "site", unitLabel: "Site", periodStart: "2026-11-01", periodEnd: "2026-11-30", version: 2, rows: [], heldCandidateIds: [], applyFrom: "2027-01-01",
      deltas: amendmentDeltasFor({ ...base, guardChoices: null, amendedCandidateIds: new Set(["a"]), snapshots: [paid("a", 20000)] as never, rows: [now("a", 24000)] as never }) });
    expect(state.payload!.additions.map((x) => [x["addition_date"], x["amount"]])).toEqual([["2027-01-01", 4000]]);
  });
});
