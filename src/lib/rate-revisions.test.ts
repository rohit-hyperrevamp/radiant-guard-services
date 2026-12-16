import { describe, expect, it, vi } from "vitest";

function chain(result: unknown): unknown {
  const proxy: unknown = new Proxy(function () {}, {
    get(_t, key) {
      if (key === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej);
      return () => proxy;
    },
    apply() {
      return proxy;
    },
  });
  return proxy;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => chain({ data: null, error: { message: "network down" } }) },
}));
import { applyRateRevisionsWith, fetchRevisions, payrollRateSegmentsWith } from "./rate-revisions";

describe("rate revision load errors (review I11)", () => {
  it("throws instead of silently pricing every line at its base rate", async () => {
    await expect(fetchRevisions(["r1"])).rejects.toBeTruthy();
  });
});

describe("dated OT settings", () => {
  const res = { id: "r1", components: [{ name: "Basic", amount: 100 }], ot_basis: "hourly", ot_multiplier: 2, ot_formula: null, ot_hourly_rate: 166.89, ot_hourly_esic: 6, ot_esi: null };
  const old = { id: "v0", resource_id: "r1", status: "expired", effective_from: null, effective_to: "2026-09-20", components: [{ name: "Basic", amount: 90 }],
    ot_basis: "components", ot_multiplier: 1, ot_formula: null, ot_hourly_rate: null, ot_hourly_esic: null, ot_esi: null };
  const cur = { id: "v1", resource_id: "r1", status: "approved", effective_from: "2026-09-21", effective_to: null, components: [{ name: "Basic", amount: 100 }],
    ot_basis: "hourly", ot_multiplier: 2, ot_formula: null, ot_hourly_rate: 166.89, ot_hourly_esic: 6, ot_esi: null };
  it("a closed month keeps the OT settings of its own rate window", () => {
    const [aug] = applyRateRevisionsWith([res], [old, cur], "2026-08-21", "2026-09-20");
    expect(aug.ot_basis).toBe("components");
    expect(aug.ot_hourly_rate).toBeNull();
    const [oct] = applyRateRevisionsWith([res], [old, cur], "2026-09-21", "2026-10-20");
    expect(oct.ot_basis).toBe("hourly");
    expect(oct.ot_hourly_rate).toBe(166.89);
    expect(oct.ot_hourly_esic).toBe(6);
  });
  it("a revision without OT settings keeps the role's", () => {
    const plain = { ...old, ot_basis: null, ot_multiplier: null };
    const [aug] = applyRateRevisionsWith([res], [plain, cur], "2026-08-21", "2026-09-20");
    expect(aug.ot_basis).toBe("hourly");
    const segs = payrollRateSegmentsWith([res], [old, cur], "2026-09-11", "2026-10-10").get("r1")!;
    expect(segs.map((s) => s.values.ot_basis)).toEqual(["components", "hourly"]);
  });
});
