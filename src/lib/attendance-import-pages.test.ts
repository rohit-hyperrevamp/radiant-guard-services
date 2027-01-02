import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { addCoveredDates, staleEntryIdsAfterImport, type ImportedCell } from "./attendance-sheet-people";

const cell = (id: string, designation_id: string, reliever = false): ImportedCell & { id: string } => ({ id, candidate_id: "p", designation_id, shift_hours: 12, is_reliever: reliever, entry_date: "2026-12-05" });

describe("a sheet of several pages", () => {
  it("a later page never deletes the line an earlier page wrote, an old line still goes", () => {
    const written: ImportedCell[] = [], covered = new Map<string, Set<string>>();
    const stored = [cell("old", "phantom"), cell("page1", "guard"), cell("page2", "guard", true)];
    written.push(stored[1]); addCoveredDates(covered, "p", ["2026-12-05"]);
    written.push(stored[2]); addCoveredDates(covered, "p", ["2026-12-05"]);
    expect(staleEntryIdsAfterImport(stored, written, covered)).toEqual(["old"]);
  });
  it("the photo import keeps one record for the whole upload", () => {
    const src = readFileSync("src/lib/attendance-import.ts", "utf8");
    expect(src.match(/const written: ImportedCell\[\] = \[\]/g)).toHaveLength(1);
    expect(src.indexOf("const written: ImportedCell[]")).toBeLessThan(src.indexOf("const importSheetPeopleWithoutRoster"));
  });
});
