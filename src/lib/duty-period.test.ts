import { expect, it } from "vitest";
import { dutyPeriodAt, dutyPeriodEndingIn } from "./duty-period";
const p = (x: { start: string; end: string; dates: string[] }) => [x.start, x.end, x.dates.length];
it("finds the period of a date for any window", () => {
  expect(p(dutyPeriodAt("2026-12-25", 21, 20))).toEqual(["2026-12-21", "2027-01-20", 31]);
  expect(p(dutyPeriodAt("2026-12-20", 21, 20))).toEqual(["2026-11-21", "2026-12-20", 30]);
  expect(p(dutyPeriodAt("2027-02-10", 1, 31))).toEqual(["2027-02-01", "2027-02-28", 28]);
  expect(p(dutyPeriodEndingIn("2026-12", 26, 25))).toEqual(["2026-11-26", "2026-12-25", 30]);
  expect(p(dutyPeriodEndingIn("2027-01", 21, 20))).toEqual(["2026-12-21", "2027-01-20", 31]);
});
