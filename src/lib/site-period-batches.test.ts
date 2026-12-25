import { describe, expect, it } from "vitest";
import { sitePeriodBatches } from "./site-period-batches";

describe("site period batches", () => {
  it("keeps every row once and never the same site twice in a batch", () => {
    const rows = ["a", "b", "a", "c", "d", "a", "e"].map((unit_id, i) => ({ unit_id, i }));
    const out = sitePeriodBatches(rows, 3);
    expect(out.flat().map((r) => r.i).sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const batch of out) {
      expect(batch.length).toBeLessThanOrEqual(3);
      expect(new Set(batch.map((r) => r.unit_id)).size).toBe(batch.length);
    }
  });
});
