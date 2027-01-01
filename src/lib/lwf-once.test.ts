import { describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
import { fetchLwfSites, keepLwfOnce } from "./lwf-once";
import { applyGuardMonthLimits } from "./guard-duty-count";

const pay = () => ({
  earnedGross: 10000, components: [], benefits: [],
  deductions: [{ name: "EE PF", amount: 1200 }, { name: "EE LWF - MH", amount: 25 }, { name: "EE LWF — previous period", amount: 5 }],
  employerContributions: [{ name: "ER PF", amount: 1300 }, { name: "ER LWF - MH", amount: 75 }],
  totalDeductions: 1230, totalEmployerContributions: 1375, netPay: 8770, employerCost: 11375,
}) as never as Parameters<typeof keepLwfOnce>[0];

describe("LWF once per person per month", () => {
  it("one client keeps it, the other takes none, and the totals follow", () => {
    const sites = { employee: "a", employer: "a" };
    expect(keepLwfOnce(pay(), sites, "a").wages).toEqual(pay());
    const b = keepLwfOnce(pay(), sites, "b");
    expect(b.wages.deductions.map((l) => l.amount)).toEqual([1200, 0, 5]);
    expect(b.wages.employerContributions.map((l) => l.amount)).toEqual([1300, 0]);
    expect(b.wages.employerCost).toBe(11300);
    expect(b.wages.netPay).toBe(10000 - b.wages.totalDeductions);
    expect(b.notes).toHaveLength(2);
  });
  it("each share has its own client; a person at one client, or a share nobody else takes, is unchanged", () => {
    const split = keepLwfOnce(pay(), { employee: "a", employer: "b" }, "a").wages;
    expect(split.deductions[1].amount).toBe(25);
    expect(split.employerContributions[1].amount).toBe(0);
    expect(keepLwfOnce(pay(), undefined, "a").wages).toEqual(pay());
    expect(keepLwfOnce(pay(), { employee: null, employer: null }, "a").wages).toEqual(pay());
  });
  it("the several-sites count never removes it a second time", () => {
    const w = pay();
    applyGuardMonthLimits(w, { designationId: "sg", components: [], benefits: [], deductions: [], employerContributions: [], payrollDayBase: null } as never, { share: 1, isMain: false, lwfDecided: true });
    expect(w.deductions[1].amount).toBe(25);
  });
  it("asks in pages below the 1,000-row limit and stops on an error instead of charging twice", async () => {
    rpc.mockResolvedValue({ data: [{ candidate_id: "p0", ee_unit: "a", er_unit: null }], error: null });
    const m = await fetchLwfSites(Array.from({ length: 1000 }, (_, i) => `p${i}`), "2026-12-25");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0][1]._month).toBe("2026-12-01");
    expect(m.get("p0")).toEqual({ employee: "a", employer: null });
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    await expect(fetchLwfSites(["x"], "2026-12-25")).rejects.toThrow("down");
  });
});
