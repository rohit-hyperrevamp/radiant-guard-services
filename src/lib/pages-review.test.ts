import { describe, expect, it } from "vitest";
import { countAnswer, PAGES_LISTS } from "./pages-review";

describe("review of the old Pages account", () => {
  it("counts every shape of answer", () => {
    expect(countAnswer("a", { total: 12, last_page: 2, data: [{ id: 1, name: "x" }] })).toEqual({ list: "a", total: 12, fields: ["id", "name"], pages: 2 });
    expect(countAnswer("a", { meta: { total: 7 }, data: [] })).toMatchObject({ total: 7, fields: [] });
    expect(countAnswer("a", { data: { total: 3, data: [{ id: 1 }] } })).toMatchObject({ total: 3, fields: ["id"] });
    expect(countAnswer("a", [{ id: 1 }, { id: 2 }])).toMatchObject({ total: 2 });
    expect(countAnswer("a", { enabled: true })).toMatchObject({ total: null, fields: ["enabled"] });
  });
  it("reads lists only: nothing that creates, sends, checks or deletes", () => {
    expect(new Set(PAGES_LISTS).size).toBe(PAGES_LISTS.length);
    for (const p of PAGES_LISTS) expect(p).not.toMatch(/generate|create|delete|send|bulk|parse|\/check|init|\?|\.\./);
  });
});
