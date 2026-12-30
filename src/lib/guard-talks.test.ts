import { describe, expect, it } from "vitest";
import { farText, groupTalks, type GuardTalk } from "./guard-talks";

const row = (p: Partial<GuardTalk>): GuardTalk => ({
  id: "1", kind: "missed", happened_at: "2026-12-31T05:00:00Z", detail: "", distance_m: null, nudged_at: null, check_id: null, candidate_id: "a", full_name: "A",
  employee_code: "1", mobile: "9", unit_id: "u", unit_name: "Site", unit_code: "CLI1", selfie_path: null, ...p,
});
describe("guards to talk to", () => {
  it("shows one line per guard, newest first, with the newest photo", () => {
    const g = groupTalks([
      row({ id: "1", happened_at: "2026-12-31T05:00:00Z", selfie_path: "old" }),
      row({ id: "2", candidate_id: "b", happened_at: "2026-12-31T06:00:00Z" }),
      row({ id: "3", kind: "not_proper", happened_at: "2026-12-31T07:00:00Z", selfie_path: "new", nudged_at: "2026-12-31T07:05:00Z" }),
    ]);
    expect(g.map((x) => [x.candidate_id, x.talks.length, x.photo])).toEqual([["a", 2, "new"], ["b", 1, null]]);
    expect(g[0].nudged_at).toBe("2026-12-31T07:05:00Z");
  });
  it("writes distances simply", () => {
    expect(farText(640)).toBe("640 m");
    expect(farText(1112)).toBe("1.1 km");
    expect(farText(null)).toBe("far");
  });
});
