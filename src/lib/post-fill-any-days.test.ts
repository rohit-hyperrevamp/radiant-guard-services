import { describe, expect, it } from "vitest";
import { applyWeeklyOffTopUp, postDaysFor, type TopUpEntry } from "./weekly-off-top-up";

const dates = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 21 + i)).toISOString().slice(0, 10));
const codes = [{ code: "P", counts_as_present: true, day_value: 1 }, { code: "HD", counts_as_present: true, day_value: 0.5 }, { code: "WO", counts_as_present: false, day_value: 0 }];
const bases = [
  { id: "f26", method: "fixed_days", fixed_days: 26, weekly_off_top_up: false },
  { id: "act", method: "actual_days", fixed_days: null, weekly_off_top_up: false },
];
const e = (g: string, i: number, o: Partial<TopUpEntry> = {}) => ({ candidate_id: g, designation_id: "sg", entry_date: dates[i], code: "P", ot_hours: 0, is_reliever: false, shift_hours: 12, ...o }) as TopUpEntry;
const run = (entries: TopUpEntry[], base: string, any: boolean, quantity = 1, per: number | null = null) => {
  const r = applyWeeklyOffTopUp(entries, { periodDates: dates, codes, resources: [{ designation_id: "sg", quantity, shift_hours: 12, billing_day_base_id: base }], dayBases: bases, dayBaseColumn: "billing_day_base_id", mainFillsPosts: true, anyBillingDays: any, dutiesPerPost: per });
  const p = r.entries.filter((x) => x.code === "P").length, ot = r.entries.reduce((a, x) => a + (Number(x.ot_hours) || 0), 0);
  return { p, ot, credits: r.credits.length };
};
const main = Array.from({ length: 22 }, (_, i) => e("a", i));
const reliever = Array.from({ length: 8 }, (_, i) => e("b", 22 + i, { code: "", ot_hours: 1, is_reliever: true }));

describe("invoice: deployment × days first, on any billing days", () => {
  it("fills 26 whoever did the duty, the rest is OT", () => {
    expect(run([...main, ...reliever], "f26", true)).toEqual({ p: 26, ot: 4, credits: 0 });
  });
  it("actual days: every duty up to the month fills the post; two posts take twice as many", () => {
    expect(run([...main, ...reliever], "act", true)).toEqual({ p: 30, ot: 0, credits: 0 });
    expect(run([...main, ...reliever], "f26", true, 2)).toEqual({ p: 30, ot: 0, credits: 0 });
  });
  it("the number per deployed person chosen on the contract wins over the billing days", () => {
    expect(run([...main, ...reliever], "act", true, 1, 26)).toEqual({ p: 26, ot: 4, credits: 0 });
    expect(run([...main, ...reliever], "f26", true, 1, 27)).toEqual({ p: 27, ot: 3, credits: 0 });
    expect(run([...main, ...reliever], "f26", true, 1, 30)).toEqual({ p: 30, ot: 0, credits: 0 });
  });
  it("a half day never leaves the post half a day short", () => {
    const half = [...main.slice(0, 21), e("a", 21, { code: "HD" }), ...reliever];
    const r = applyWeeklyOffTopUp(half, { periodDates: dates, codes, resources: [{ designation_id: "sg", quantity: 1, shift_hours: 12, billing_day_base_id: "act" }], dayBases: bases, dayBaseColumn: "billing_day_base_id", mainFillsPosts: true, anyBillingDays: true, dutiesPerPost: 26 });
    const days = r.entries.reduce((a, x) => a + (x.code === "P" ? 1 : x.code === "HD" ? 0.5 : 0), 0);
    expect([days, r.entries.reduce((a, x) => a + (Number(x.ot_hours) || 0), 0)]).toEqual([26, 3.5]);
  });
  it("never adds a day nobody worked", () => {
    expect(run(main, "f26", true)).toEqual({ p: 22, ot: 0, credits: 0 });
  });
  it("without the date nothing changes on these days choices", () => {
    expect(run([...main, ...reliever], "f26", false)).toEqual({ p: 22, ot: 8, credits: 0 });
  });
  it("days a post is worth", () => {
    expect(postDaysFor({ method: "actual_minus_days", fixed_days: 4 }, dates)).toBe(26);
    expect(postDaysFor({ method: "actual_minus_weekly_off", weekly_off_day: 0 }, dates)).toBe(25);
    expect(postDaysFor({ method: "fixed_annual_average" }, dates)).toBe(30);
  });
});
