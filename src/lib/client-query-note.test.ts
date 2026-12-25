import { describe, expect, it } from "vitest";
import { pickKey, queryNote } from "./client-query-note";

const rows = [{ name: "Test Guard", employeeId: "1" }, { name: "Test Guard", employeeId: "2" }];
const dates = ["2026-12-05", "2026-12-06"];

describe("client query note", () => {
  it("names each guard once with the days, keeping same-name guards apart", () => {
    const picked = new Set([pickKey(0, dates[1]), pickKey(0, dates[0]), pickKey(1, dates[0])]);
    expect(queryNote(rows, dates, picked, " was absent ")).toBe("Test Guard (1): 5 Dec, 6 Dec\nTest Guard (2): 5 Dec\nwas absent");
  });
  it("is just the text when no day is picked", () => {
    expect(queryNote(rows, dates, new Set(), "hello")).toBe("hello");
  });
});
