import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ reply: {} as Record<string, unknown>, calls: [] as [string, unknown][] }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async (fn: string, args: unknown) => { h.calls.push([fn, args]); return h.reply; },
    from: () => { throw new Error("counts must not be recalculated in the browser"); },
  },
}));
import { fetchDashboardExtras, fetchDashboardMasterCounts, parseMasterCountsPayload } from "./dashboard-master-counts";

const payload = { orgs: 2, units: "3", employees: 10, contractsActive: 1, contractsExpiring: [{ id: "k", contract_code: "C", unit_id: "", status: "active", end_date: "2026-12-01" }] };

describe("dashboard master counts", () => {
  beforeEach(() => { h.reply = { data: null, error: null }; h.calls = []; });
  it("parses the RPC payload into the client shape", () => {
    expect(parseMasterCountsPayload(null)).toBeNull();
    expect(parseMasterCountsPayload({ foo: 1 })).toBeNull();
    expect(parseMasterCountsPayload(payload)).toEqual({ ...payload, units: 3 });
  });
  it("passes the person's sites on, and null for everyone", async () => {
    h.reply = { data: payload, error: null };
    expect((await fetchDashboardMasterCounts(new Set(["u1"]))).units).toBe(3);
    await fetchDashboardMasterCounts();
    expect(h.calls.map(([, a]) => (a as { p_scope: unknown }).p_scope)).toEqual([["u1"], null]);
  });
  it("a failed or unreadable reply is an error, never a second calculation", async () => {
    h.reply = { data: null, error: { message: "statement timeout" } };
    await expect(fetchDashboardMasterCounts()).rejects.toMatchObject({ message: "statement timeout" });
    h.reply = { data: {}, error: null };
    await expect(fetchDashboardMasterCounts()).rejects.toThrow(/could not be read/);
  });
  it("reads vehicles, fuel and items in one small call", async () => {
    h.reply = { data: { vehicles: 26, fuelTotal: "1250.50", items: 79 }, error: null };
    expect(await fetchDashboardExtras("2026-12-01", "2026-12-31")).toEqual({ vehicles: 26, fuelTotal: 1250.5, items: 79 });
    expect(h.calls[0]).toEqual(["dashboard_extra_counts", { p_start: "2026-12-01", p_end: "2026-12-31" }]);
    h.reply = { data: null, error: { message: "x" } };
    await expect(fetchDashboardExtras("a", "b")).rejects.toMatchObject({ message: "x" });
  });
});
