import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { INVOICE_ADDITION_FIELDS, PAYROLL_ADDITION_FIELDS } from "./finance-shared-context";
import { ADDITION_COLS } from "./invoice-engine";
import { countsAtThisSite } from "./ledger-site";

const home = new Set(["based-here"]);
it("an entry without a client counts only where the person is based", () => {
  expect(countsAtThisSite({ candidate_id: "based-here", unit_id: null }, home)).toBe(true);
  expect(countsAtThisSite({ candidate_id: "visiting", unit_id: null }, home)).toBe(false);
});
it("an entry written for this client always counts", () => {
  expect(countsAtThisSite({ candidate_id: "visiting", unit_id: "this" }, home)).toBe(true);
});
it("every read of additions brings the client along (else a visiting guard's entry would be dropped)", () => {
  expect(ADDITION_COLS.split(", ")).toContain("unit_id");
  expect(INVOICE_ADDITION_FIELDS).toContain("unit_id");
  expect(PAYROLL_ADDITION_FIELDS).toContain("unit_id");
  const read = /\.from\("additions" as never\)\s*\.select\("([^"]+)"\)/.exec(readFileSync("src/lib/payroll-engine.ts", "utf8"));
  expect(read?.[1].split(", ")).toContain("unit_id");
});
