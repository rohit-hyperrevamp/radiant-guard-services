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
import { applyRateRevisionsWith, fetchRevisions, payrollRateSegmentsWith, rateSegmentsWith } from "./rate-revisions";
import { revisionTouchesWindow } from "./invoice-engine-bulk";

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

describe("dated rounding of the monthly bill", () => {
  const res = { id: "r1", components: [{ name: "Basic", amount: 100 }], round_off_final: true };
  const old = { id: "v0", resource_id: "r1", status: "expired", effective_from: null, effective_to: "2026-10-31", components: [{ name: "Basic", amount: 90 }], round_off_final: false };
  const cur = { id: "v1", resource_id: "r1", status: "approved", effective_from: "2026-11-01", effective_to: null, components: [{ name: "Basic", amount: 100 }], round_off_final: true };
  it("an invoiced month keeps its own window's rounding; the new rate rounds", () => {
    expect(applyRateRevisionsWith([res], [old, cur], "2026-09-01", "2026-09-30")[0].round_off_final).toBe(false);
    expect(applyRateRevisionsWith([res], [old, cur], "2026-11-01", "2026-11-30")[0].round_off_final).toBe(true);
    const segs = payrollRateSegmentsWith([res], [old, cur], "2026-10-16", "2026-11-15").get("r1")!;
    expect(segs.map((s) => s.values.round_off_final)).toEqual([false, true]);
  });
  it("a revision without a rounding choice keeps the role's", () => {
    const [sep] = applyRateRevisionsWith([res], [{ ...old, round_off_final: null }, cur], "2026-09-01", "2026-09-30");
    expect(sep.round_off_final).toBe(true);
  });
});

describe("reading only the rate changes that touch the period", () => {
  const D = ["2026-07-01", "2026-08-25", "2026-08-26", "2026-09-10", "2026-09-25", "2026-09-26", "2026-11-01"];
  const res = { id: "r1", gross: 100, components: [{ allowanceId: "b", name: "Basic", amount: 100 }], ot_basis: "gross", ot_multiplier: 1 };
  it("prices every period exactly like the full history", () => {
    const w = { minStart: "2026-08-26", maxEnd: "2026-09-25" };
    const spans = [null, ...D].flatMap((from) => [null, ...D].filter((to) => !from || !to || to >= from).map((to) => [from, to] as const));
    let n = 0;
    for (const a of spans) for (const b of spans) {
      const all = [a, b].map(([from, to], i) => ({
        id: `v${i}`, resource_id: "r1", contract_id: "k", status: "approved", effective_from: from, effective_to: to,
        gross: 200 + i * 50, components: [{ allowanceId: "b", name: "Basic", amount: 200 + i * 50 }], ot_basis: i ? "hourly" : null, ot_hourly_rate: 90,
      })) as never[];
      const own = all.filter((r) => revisionTouchesWindow(r, w));
      const run = (revs: never[]) => [applyRateRevisionsWith([res], revs, w.minStart, w.maxEnd), [...rateSegmentsWith([res], revs, w.minStart, w.maxEnd)], [...payrollRateSegmentsWith([res], revs, w.minStart, w.maxEnd)]];
      expect(run(own)).toEqual(run(all));
      if (own.length < all.length) n++;
    }
    expect(n).toBeGreaterThan(100);
  });
});
