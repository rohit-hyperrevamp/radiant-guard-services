import { describe, expect, it } from "vitest";
import { groupNotices } from "./notice-groups";

describe("notice-groups", () => {
  it("same kind and title become one card, order kept", () => {
    const g = groupNotices([
      { id: "1", type: "a", title: "Agreement expiring" },
      { id: "2", type: "b", title: "New joiner" },
      { id: "3", type: "a", title: "agreement expiring " },
    ]);
    expect(g.map((x) => [x.first.id, x.items.length])).toEqual([["1", 2], ["2", 1]]);
  });
});
