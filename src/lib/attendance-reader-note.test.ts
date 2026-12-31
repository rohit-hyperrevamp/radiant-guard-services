import { expect, it } from "vitest";
import { readerNote } from "./attendance-import";

it("the reader's own day count is not a point to check; its real remarks stay", () => {
  expect(readerNote("visible_days=30")).toBe("");
  expect(readerNote("visible_days=30, last two days overwritten | Totals differ for 1 person")).toBe("last two days overwritten | Totals differ for 1 person");
  expect(readerNote(null)).toBe("");
});
