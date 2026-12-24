import { describe, expect, it } from "vitest";
import { groupNotices, noticeSummary } from "./notice-groups";

describe("notice-groups", () => {
  it("same kind and title become one card, order kept", () => {
    const g = groupNotices([
      { id: "1", type: "a", title: "Agreement expiring" },
      { id: "2", type: "b", title: "New joiner" },
      { id: "3", type: "a", title: "agreement expiring " },
    ]);
    expect(g.map((x) => [x.first.id, x.items.length])).toEqual([["1", 2], ["2", 1]]);
  });
  it("the same step for different sites is one card, with a short text per site", () => {
    const a = "Payroll ready to process — Client Ltd - Rural — CLIENT LTD - KOLAR";
    const b = "Payroll ready to process — Client Ltd - Rural — CLIENT LTD - PUNE";
    expect(groupNotices([{ id: "1", type: "p", title: a }, { id: "2", type: "p", title: b }])).toHaveLength(1);
    expect(noticeSummary(a)).toEqual({ head: "Payroll ready to process", subject: "CLIENT LTD - KOLAR" });
    expect(noticeSummary("New joiner")).toEqual({ head: "New joiner", subject: "" });
    expect(noticeSummary(null).head).toBe("Notification");
  });
});
