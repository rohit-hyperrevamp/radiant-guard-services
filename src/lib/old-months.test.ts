import { describe, expect, it } from "vitest";
import { buildOldMuster, datesBetween, isOldList, isOldMonth, type OldLine } from "@/lib/old-months";

const line = (o: Partial<OldLine>): OldLine => ({ id: 1, y: 2026, m: 7, code: "1", name: "A", post: "Security Guard", shift: "1st", days: {}, duty: 0, ot: 0, doj: null, ...o });

describe("old months on the normal pages", () => {
  it("knows which months are old", () => {
    expect(isOldMonth("2026-11")).toBe(true);
    expect(isOldMonth("2026-12")).toBe(false);
    expect(isOldList(2026, 8)).toBe(false); // September stays in our own sheets
    expect(isOldList(2025, 8)).toBe(true);
  });
  it("lays a 21-to-20 period on one row from two months", () => {
    const rows = buildOldMuster([
      line({ id: 1, m: 6, days: { "20": "P", "21": "P", "22": "P,0.50" }, duty: 3, ot: 0.5 }),
      line({ id: 2, m: 7, days: { "1": "W", "2": "D,1.00", "20": "HD", "21": "P" }, duty: 2.5, ot: 1 }),
    ], "2026-06-21", "2026-07-20");
    expect(rows).toHaveLength(1);
    expect(rows[0].cells["2026-06-20"]).toBeUndefined();
    expect(rows[0].cells["2026-07-02"]).toEqual({ code: "P", ed: 1 });
    expect(rows[0].cells["2026-07-01"].code).toBe("WO");
    expect(rows[0]).toMatchObject({ p: 3.5, wo: 1, ed: 1.5, total: 5 });
  });
  it("always adds up to the old total, also with rare codes", () => {
    const [r] = buildOldMuster([line({ days: { "1": "P", "2": "0.5,0.50", "3": "8", "4": "8" }, duty: 3.5, ot: 0.5 })], "2026-07-01", "2026-07-31");
    expect(r.total).toBe(4);
    const [s] = buildOldMuster([line({ days: { "1": "P", "2": "P" }, duty: 3, ot: 0 })], "2026-07-01", "2026-07-31");
    expect(s.total).toBe(3);
  });
  it("an extra-duty-only day stays out of the regular line", () => {
    const [r] = buildOldMuster([line({ days: { "1": "ED,1.00" }, duty: 0, ot: 1 })], "2026-07-01", "2026-07-31");
    expect(r.cells["2026-07-01"]).toEqual({ code: "", ed: 1 });
    expect(r).toMatchObject({ p: 0, ed: 1, total: 1 });
  });
  it("leaves out people with no day in the period and keeps two lines apart", () => {
    expect(buildOldMuster([line({ days: { "1": "X" } })], "2026-07-01", "2026-07-31")).toHaveLength(0);
    expect(buildOldMuster([line({ id: 1, days: { "1": "P" }, duty: 1 }), line({ id: 2, days: { "1": "P" }, duty: 1 })], "2026-07-01", "2026-07-31")).toHaveLength(2);
    expect(datesBetween("2026-02-27", "2026-03-01")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });
});
