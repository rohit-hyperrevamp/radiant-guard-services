import { describe, expect, it } from "vitest";
import { freePersonReason, topFreePeople, type FreePerson } from "./duty-assignments";

const p = (id: string, tier: 1 | 2 | 3, days_here = 0): FreePerson => ({
  candidate_id: id, code: id, name: id, designation: null, home_unit_id: null, home_code: "CLI0", home: null, tier, days_here, days_all: 0,
});
describe("people free to cover a duty", () => {
  it("keeps the server's order and leaves out the person who cannot come", () => {
    const rows = [p("a", 1, 4), p("b", 2), p("c", 3), p("d", 3)];
    expect(topFreePeople(rows, "b").map((x) => x.candidate_id)).toEqual(["a", "c", "d"]);
    expect(topFreePeople(rows, null, 2)).toHaveLength(2);
  });
  it("says why each one is suggested", () => {
    expect(freePersonReason(p("a", 1, 1))).toBe("worked here 1 day this month");
    expect(freePersonReason(p("b", 2))).toBe("posted here");
    expect(freePersonReason(p("c", 3))).toBe("same city, from CLI0");
  });
});
