import { describe, expect, it } from "vitest";
import { undoPlan, undoStillFits } from "./attendance-undo";

const P = { code: "P", ot_hours: 0 };
const mark = (p: object = {}) => ({ rowKey: "a|g|8", date: "2026-12-05", before: { code: "A", ot_hours: 0 }, asked: P, saved: P, ...p });

describe("attendance undo", () => {
  it("puts back the old code, and a blank for an empty day", () => {
    expect(undoPlan([mark(), mark({ date: "2026-12-06", before: undefined })], 0)?.map((s) => s.before.code)).toEqual(["A", ""]);
  });
  it("is not offered when the limit moved a day or the database stored something else", () => {
    expect(undoPlan([mark()], 1)).toBeNull();
    expect(undoPlan([mark({ saved: { code: "", ot_hours: 1 } })], 0)).toBeNull();
    expect(undoPlan([mark({ saved: undefined })], 0)).toBeNull();
    expect(undoPlan([mark({ before: { code: "", ot_hours: 1 } })], 0)).toBeNull();
  });
  it("has nothing to undo when nothing changed", () => {
    expect(undoPlan([mark({ before: P })], 0)).toBeNull();
  });
  it("stops when a day was changed again", () => {
    const steps = undoPlan([mark()], 0)!;
    expect(undoStillFits(steps, () => P)).toBe(true);
    expect(undoStillFits(steps, () => ({ code: "L", ot_hours: 0 }))).toBe(false);
  });
});
