import { describe, expect, it } from "vitest";
import { rankBySearch, searchScore } from "./search-match";

describe("searchScore", () => {
  it("orders exact < prefix < word start < inside < spread", () => {
    const exact = searchScore("cli365", ["CLI365"]);
    const prefix = searchScore("cli365", ["CLI3656"]);
    const word = searchScore("bajaj", ["Radiant Bajaj Finance"]);
    const inside = searchScore("jaj", ["Bajaj"]);
    const spread = searchScore("pune bajaj", ["Bajaj", "Pune"]);
    expect(exact).toBeLessThan(prefix);
    expect(prefix).toBeLessThan(word);
    expect(word).toBeLessThan(inside);
    expect(inside).toBeLessThan(spread);
  });
  it("misses return Infinity and forgive doubled letters", () => {
    expect(searchScore("xyz", ["Bajaj"])).toBe(Infinity);
    expect(Number.isFinite(searchScore("saddam", ["Sadam Husain"]))).toBe(true);
  });
  it("matches phone numbers written with +91", () => {
    expect(searchScore("98765 43210", ["Ravi", "+91-9876543210"])).toBeLessThan(20);
  });
});

describe("rankBySearch", () => {
  const rows = [
    { name: "Old Bajaj Pune site", status: "inactive" },
    { name: "Poonawalla Bajaj gate", status: "active" },
    { name: "Bajaj Finance", status: "inactive" },
    { name: "Bajaj Finserv", status: "active" },
    { name: "Tata Motors", status: "active" },
  ];
  it("puts strong matches first, active first within the same strength, drops misses", () => {
    const out = rankBySearch(rows, "bajaj", (r) => [r.name], (r) => (r.status === "active" ? 0 : 1)).map((r) => r.name);
    expect(out).toEqual(["Bajaj Finserv", "Poonawalla Bajaj gate", "Bajaj Finance", "Old Bajaj Pune site"]);
  });
  it("returns the list unchanged for an empty query", () => {
    expect(rankBySearch(rows, "  ", (r) => [r.name])).toBe(rows);
  });
});
