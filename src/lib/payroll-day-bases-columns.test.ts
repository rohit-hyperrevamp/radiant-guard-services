import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

/** Payroll reads the day choices two ways (direct, and from shared references). Both must carry the Sunday top-up. */
it("the shared payroll day-base read keeps every column of the direct read", () => {
  const src = readFileSync(resolve(process.cwd(), "src/lib/payroll-engine.ts"), "utf8");
  const shared = src.match(/ref\("payrollDayBases",\s*\[([^\]]+)\]/)?.[1] ?? "";
  const direct = src.match(/from\("payroll_day_bases"[^)]*\)\s*\.select\(\s*"([^"]+)"/)?.[1] ?? "";
  const list = (s: string) => s.replace(/"/g, "").split(",").map((c) => c.trim()).filter(Boolean).sort();
  expect(list(direct)).toContain("weekly_off_top_up");
  expect(list(shared)).toEqual(list(direct));
});
