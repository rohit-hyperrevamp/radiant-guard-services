import { describe, expect, it } from "vitest";

import { otCellToDuties, otTotalHoursToDuties, rowCountMismatches } from "./attendance-ocr.server";

describe("attendance scan — OT written in hours or duties", () => {
  it("divides written hours by the line's duty length", () => {
    expect(otCellToDuties(2, "h", 8)).toBe(0.25);
    expect(otCellToDuties(0.5, "h", 8)).toBe(0.0625); // "30 min" / "1/2" in an hours row
    expect(otCellToDuties(1.5, "h", 12)).toBe(0.125);
    expect(otCellToDuties(50 / 60, "h", 8)).toBe(0.1042); // four decimals, like every duty count
  });
  it("keeps duties as duties and caps a cell at two", () => {
    expect(otCellToDuties(1, "d", 8)).toBe(1);
    expect(otCellToDuties(0.5, "d", 12)).toBe(0.5);
    expect(otCellToDuties(9, "d", 8)).toBe(2);
    expect(otCellToDuties(0, "h", 8)).toBe(0);
  });
  it("reads printed hour totals", () => {
    expect(otTotalHoursToDuties("57:10", 8)).toBeCloseTo(7.1458, 4);
    expect(otTotalHoursToDuties("22 HRS", 8)).toBe(2.75);
    expect(otTotalHoursToDuties("", 8)).toBeNull();
  });
});

describe("attendance scan — second look for rows that miss their printed total", () => {
  const reply = (cells: string[]) =>
    JSON.stringify({ r: [{ e: 1, c: cells.map((c, i) => [`2026-11-${21 + i}`, c, 0, "d", true]) }], s: [{ e: 1, p: 3, o: "", t: 3, k: true }] });
  it("flags a row whose present cells differ from P Days", () => {
    const m = rowCountMismatches(reply(["P", "P", "WO"]));
    expect(m.rows).toEqual([{ e: 1, read: 2, printed: 3 }]);
    expect(m.gap).toBe(1);
  });
  it("passes a row that adds up (PH counts as a duty)", () => {
    expect(rowCountMismatches(reply(["P", "PH", "P", "WO"])).rows).toEqual([]);
  });
  it("ignores illegible printed totals and unreadable replies", () => {
    const t = JSON.stringify({ r: [{ e: 1, c: [["2026-11-21", "P", 0, "d", true]] }], s: [{ e: 1, p: 9, k: false }] });
    expect(rowCountMismatches(t).rows).toEqual([]);
    expect(rowCountMismatches("not json").parsed).toBe(false);
  });
});

describe("attendance scan — twice-review cell map", () => {
  it("folds weekly-off spellings and keeps OT in duties", async () => {
    const { readCellMap } = await import("./attendance-ocr.server");
    const m = readCellMap(JSON.stringify({ r: [{ e: 1, c: [["2026-11-22", "W", 0, "d", true], ["2026-11-23", "P", 2, "h", true], ["2026-11-24", "", 0, "d", true]] }] }))!;
    expect(m.get("1|2026-11-22")).toBe("WO|0");
    expect(m.get("1|2026-11-23")).toBe("P|0.25");
    expect(m.has("1|2026-11-24")).toBe(false);
    expect(readCellMap("nope")).toBeNull();
  });
});
