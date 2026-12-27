import { describe, expect, it } from "vitest";
import { fitDots } from "@/components/viz/Viz";

describe("dot charts fill their card", () => {
  it("ends exactly at the right edge at any card size, with round dots and a sensible gap", () => {
    for (const w of [260, 340, 440, 620, 900]) for (const h of [70, 84, 104, 140]) {
      const f = fitDots({ w, h }, 6, 10, 10, 5, 5);
      expect(f.cols * 10 + (f.cols - 1) * f.gx).toBeCloseTo(f.W, 6);
      expect(f.W / f.H).toBeCloseTo(w / h, 6); // drawn 1:1, never squeezed
      expect(f.gx).toBeGreaterThan(2);
      expect(f.gx).toBeLessThan(10);
    }
  });
});
