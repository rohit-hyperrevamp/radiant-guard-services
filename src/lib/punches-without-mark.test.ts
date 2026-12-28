import { describe, expect, it } from "vitest";
import { punchesWithoutMark } from "./attendance-entry-writes";

const punches = [{ candidate_id: "g", punch_date: "2026-12-27" }, { candidate_id: "g", punch_date: "2026-12-28" }];
describe("log-ins filling the sheet", () => {
  it("leaves a day alone when it has any saved mark, whatever the role, length or reliever line", () => {
    expect(punchesWithoutMark(punches, [{ candidate_id: "g", entry_date: "2026-12-28" }], false)).toEqual([punches[0]]);
  });
  it("fills nothing before the marks are read or on an approved sheet", () => {
    expect(punchesWithoutMark(punches, null, false)).toEqual([]);
    expect(punchesWithoutMark(punches, [], true)).toEqual([]);
  });
});
