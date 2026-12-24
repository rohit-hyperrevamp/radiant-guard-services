import { expect, it } from "vitest";
import { isNameMismatch } from "./attendance-name-check";
import { nameCheckMessage, namesFromSheetRows } from "./attendance-name-scan";

const people = [
  { id: "a", name: "Vijay Kumar", code: "90001" },
  { id: "b", name: "Mohan Lal Joshi", code: "90002" },
  { id: "c", name: "Imran Khan", code: "90003" },
];

it("finds each person by ID and takes the name written beside it", () => {
  const checks = namesFromSheetRows(
    [
      ["Sr", "Emp ID", "Name", "Designation", 21, 22],
      [1, 90001, "Lakshay Verma", "Security Guard", "P", "P"],
      [2, "090002", "MOHANLAL JOSHI", "Security Guard", "P", "P"],
      [3, 77777, "Somebody Else", "Security Guard", "P", "P"],
    ],
    people,
  );
  expect(checks.map((c) => [c.candidateId, c.sheetName, isNameMismatch(c)])).toEqual([
    ["a", "Lakshay Verma", true],
    ["b", "MOHANLAL JOSHI", false],
  ]);
  expect(nameCheckMessage(checks, 3)).toBe("2 names compared with the sheet · 1 different (marked !) · 1 not found on the sheet");
});
