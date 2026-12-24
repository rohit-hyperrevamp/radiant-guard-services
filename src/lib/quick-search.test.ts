import { describe, expect, it } from "vitest";
import { matchPages, pagesOf, pushRecent, type RecentItem } from "./quick-search";

const groups = [
  { label: "Dashboard", to: "/d" },
  { label: "Payroll", to: "/p", children: [{ label: "Payroll register", to: "/p" }, { label: "Allowance payable", to: "/p/held" }] },
  { label: "Again", to: "/d" },
];
describe("quick-search", () => {
  it("lists each page of the menu once", () => {
    expect(pagesOf(groups).map((p) => p.to)).toEqual(["/d", "/p", "/p/held"]);
  });
  it("finds a page by its own name or its menu", () => {
    const pages = pagesOf(groups);
    expect(matchPages(pages, "payable")[0].to).toBe("/p/held");
    expect(matchPages(pages, "payroll").map((p) => p.to)).toContain("/p/held");
    expect(matchPages(pages, "zzz")).toEqual([]);
  });
  it("recent: newest first, no repeats, six at most, people never kept", () => {
    const site = (n: number): RecentItem => ({ kind: "site", label: `S${n}`, note: "", href: `/s/${n}` });
    let list: RecentItem[] = [];
    for (let i = 0; i < 8; i++) list = pushRecent(list, site(i));
    expect(list).toHaveLength(6);
    list = pushRecent(list, site(5));
    expect(list[0].href).toBe("/s/5");
    expect(list.filter((r) => r.href === "/s/5")).toHaveLength(1);
    expect(pushRecent(list, { kind: "person", label: "X", note: "", href: "/e/1" })).toEqual(list);
  });
});
