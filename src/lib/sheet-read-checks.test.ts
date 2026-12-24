import { describe, expect, it } from "vitest";

import { mergeRecheckedRows, rowCountMismatches, rowsOnly } from "./attendance-ocr-v2.server";
import {
  flagOffCellsAgainstPrintedTotal,
  mergeRecheckedPeople,
  parseSheetPeople,
  voteReadings,
} from "./migration-sheet-v2.server";
import {
  acceptRecheckedRow,
  disagreeingDates,
  dutyTotalWithoutOffs,
  impossibleOtHours,
  mayBeSideways,
  presentGap,
  printedOtInDuties,
  turnForTopEdge,
  type CheckCell,
} from "./sheet-read-checks";

/** "P WO+1 A" -> cells on consecutive made-up dates. */
const date = (i: number) => `2026-03-${String(i + 1).padStart(2, "0")}`;
const cells = (marks: string) =>
  new Map<string, CheckCell>(
    marks.split(" ").flatMap((m, i) => {
      const [code, ot] = m.split("+");
      return m === "." ? [] : [[date(i), { code: code!, ot: Number(ot ?? 0) }] as const];
    }),
  );

describe("printed totals", () => {
  it("accepts a worked weekly off counted in P Days or only in OT", () => {
    const row = cells("P P WO+1 P");
    expect(presentGap(row.values(), 3)).toBe(0);
    expect(presentGap(row.values(), 4)).toBe(0);
    expect(presentGap(row.values(), 5)).toBe(1);
  });
  it("reads duties.hours and plain hour totals by what the cells add up to", () => {
    expect(printedOtInDuties("2.4", 8, 2.5)).toEqual({ duties: 2.5, dutiesDotHours: true });
    expect(printedOtInDuties("12.4", 8, 12.5)!.duties).toBe(12.5);
    expect(printedOtInDuties("20", 8, 2.5)!.duties).toBe(2.5);
    expect(printedOtInDuties("57:10", 8, 7.1)!.duties).toBeCloseTo(7.1458, 4);
    expect(printedOtInDuties("1 hour", 8, 0.125)!.duties).toBe(0.125);
    expect(printedOtInDuties("-", 8, 0)).toBeNull();
  });
  it("takes weekly offs out of a T Days that includes them, and only then", () => {
    const row = cells("P P WO P");
    expect(dutyTotalWithoutOffs(4, row.values())).toBe(3);
    expect(dutyTotalWithoutOffs(3, row.values())).toBe(3);
    expect(dutyTotalWithoutOffs(6, row.values())).toBe(6);
  });
});

describe("clock times in the OT line", () => {
  it("refuses hours nobody can work on top of the duty", () => {
    expect(impossibleOtHours(18.5, "P", 8)).toBe(true);
    expect(impossibleOtHours(16, "P", 8)).toBe(false);
    expect(impossibleOtHours(13, "P", 12)).toBe(true);
    expect(impossibleOtHours(18, "WO", 8)).toBe(false);
  });
});

describe("re-check of rows that miss their total", () => {
  it("keeps changed marks only for the same printed total, or a corrected total only for the same marks", () => {
    const before = { cells: cells("P P WO P"), printed: 4 };
    expect(acceptRecheckedRow(before, { cells: cells("P P P P"), printed: 4 })).toBe(true);
    expect(acceptRecheckedRow(before, { cells: cells("P P WO P"), printed: 3 })).toBe(true);
    expect(acceptRecheckedRow(before, { cells: cells("P WO WO P"), printed: 2 })).toBe(false);
    expect(acceptRecheckedRow(before, { cells: cells("P WO WO P"), printed: 4 })).toBe(false);
    expect(acceptRecheckedRow(before, { cells: new Map(), printed: 0 })).toBe(false);
  });

  const row = (e: number, marks: string, p: number) => ({
    r: { e, w: `Person ${e}`, i: `9000${e}`, c: marks.split(" ").map((m, i) => [date(i), m, 0, "d", true]) },
    s: { e, p, o: "", t: p, k: true },
  });
  const reply = (...rows: ReturnType<typeof row>[]) => JSON.stringify({ r: rows.map((x) => x.r), s: rows.map((x) => x.s), u: ["X"], n: "" });

  it("replaces only the accepted row and leaves everyone else as first read", () => {
    const first = reply(row(1, "P WO P", 2), row(2, "P WO P", 3));
    expect(rowCountMismatches(first).rows.map((m) => m.e)).toEqual([2]);
    expect(JSON.parse(rowsOnly(first, [2])).r).toHaveLength(1);
    const again = row(2, "P P P", 3);
    again.r.w = "Other";
    const merged = JSON.parse(mergeRecheckedRows(first, reply(row(1, "A A A", 0), again), [2]));
    expect(merged.r[0]).toEqual(row(1, "P WO P", 2).r);
    expect(merged.r[1].w).toBe("Person 2");
    expect(merged.r[1].c.map((c: unknown[]) => c[1])).toEqual(["P", "P", "P"]);
    expect(merged.u).toEqual(["X"]);
    expect(mergeRecheckedRows(first, "nonsense", [2])).toBe(first);
  });
  it("does not test one total against a person printed on two rows", () => {
    expect(rowCountMismatches(reply(row(1, "P P", 2), row(1, ". . P", 1))).rows).toEqual([]);
  });
});

describe("roster-less reader", () => {
  const input = {
    dates: Array.from({ length: 6 }, (_, i) => date(i)),
    codes: ["P", "WO", "A", "PH"].map((code) => ({ code, label: code })),
    designations: [{ id: "g", name: "Guard", shift_hours: 8 }],
  };
  const person = (name: string, code: string, marks: string, p: number | null, unit = "d") => ({
    name,
    employee_code: code,
    p,
    days: marks.split(" ").flatMap((m, i) => {
      const [mark, ot] = m.split("+");
      return m === "." ? [] : [{ entry_date: date(i), code: mark, ot: Number(ot ?? 0), ot_unit: unit }];
    }),
  });
  const parse = (...employees: unknown[]) => parseSheetPeople(JSON.stringify({ employees }), input).people;

  it("lists an unreadable mark as unclear instead of dropping it", () => {
    const [p] = parse(person("Asha Test", "1", "P ? P", 3));
    expect(p!.unclear).toEqual([date(1)]);
    expect(p!.days).toHaveLength(2);
  });
  it("ignores a printed day that is not in the period", () => {
    const [p] = parse({ name: "Asha Test", days: [{ entry_date: "2026-03-31", code: "P", ot: 0 }] });
    expect(p!.days).toEqual([]);
  });
  it("holds back every hour cell of a row that holds clock times", () => {
    const [p] = parse(person("Asha Test", "1", "P+18.5 P+6.75 P", 3, "h"));
    expect(p!.unclear).toEqual([date(0), date(1)]);
  });
  it("two readings only: a day they disagree on is left for a person, rows matched by ID", () => {
    const a = parse(person("Asha Test", "1", "P P WO P P P", null), person("Ravi Test", "2", "P P P P P P", null));
    const b = parse(person("Ravi Test", "2", "P P P P P P", null), person("Asa Test", "1", "P P P P P P", null));
    expect(voteReadings(a, [b]).map((p) => p.unclear)).toEqual([[date(2)], []]);
  });
  it("ignores a second reading that misread the whole sheet", () => {
    const a = parse(person("Asha Test", "1", "P P P P P P", null));
    const v = voteReadings(a, [parse(person("Asha Test", "1", "A A A A A P", null))]);
    expect(v[0]!.unclear).toEqual([]);
    expect(v[0]!.days.every((d) => d.code === "P")).toBe(true);
  });
  it("merges a re-read row only when it explains the total", () => {
    const a = parse(person("Asha Test", "1", "P WO P", 3), person("Ravi Test", "2", "P P P", 3));
    const good = mergeRecheckedPeople(a, parse(person("Asha Test", "1", "P P P", 3)));
    expect(good[0]!.days.map((d) => d.code)).toEqual(["P", "P", "P"]);
    expect(good[1]).toBe(a[1]);
    expect(mergeRecheckedPeople(a, parse(person("Asha Test", "1", "P A A", 1)))[0]).toBe(a[0]);
  });
  it("does not blank a worked weekly off that explains the total", () => {
    const days = [...cells("P WO+1 P WO")].map(([entry_date, c]) => ({ entry_date, code: c.code, ot_hours: c.ot }));
    expect(flagOffCellsAgainstPrintedTotal(days, 3)).toEqual([]);
    expect(flagOffCellsAgainstPrintedTotal(days, 4)).toEqual([date(3)]);
    expect(days[1]!.code).toBe("WO");
  });
});

describe("comparing and turning", () => {
  it("treats weekly-off spellings and empty cells as equal", () => {
    expect(disagreeingDates(cells("P W P"), cells("P WO P ."))).toEqual([]);
    expect(disagreeingDates(cells("P . P"), cells("P P P+1"))).toEqual([date(1), date(2)]);
  });
  it("turns the top edge up, and leaves the photo alone when the answer is unclear", () => {
    expect(turnForTopEdge("Right.")).toBe(270);
    expect(turnForTopEdge("left")).toBe(90);
    expect(turnForTopEdge("bottom")).toBe(180);
    expect(turnForTopEdge("top or left")).toBe(0);
    expect(turnForTopEdge("")).toBe(0);
    expect(mayBeSideways(1200, 1700)).toBe(true);
    expect(mayBeSideways(1700, 1200)).toBe(false);
  });
});
