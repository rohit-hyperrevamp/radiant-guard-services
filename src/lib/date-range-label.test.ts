import { expect, it } from "vitest";
import { dateRangeLabel } from "@/lib/date-range-label";

it("writes periods day first", () => {
  expect(dateRangeLabel("2026-11-21", "2026-12-20")).toBe("21/11/2026 → 20/12/2026");
  expect(dateRangeLabel("2026-12-25", "2026-12-25")).toBe("25/12/2026");
  expect(dateRangeLabel("", "")).toBe("");
});
