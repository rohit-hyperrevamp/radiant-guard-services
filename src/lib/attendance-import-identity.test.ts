import { describe, expect, it } from "vitest";
import { importRowIdentityConflict, namesPlausiblySame, type ImportIdentityRow } from "./attendance-import-identity";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const prashant: ImportIdentityRow = { candidateId: "p", emp: { employee_code: "44340", full_name: "Prashant Baburao Chavan" } };
const chandan: ImportIdentityRow = { candidateId: "c", emp: { employee_code: "44370", full_name: "Chandan Yadav" } };
const muster = [prashant, chandan];
const matchCell = (n: string) => {
  const hits = muster.filter((m) => norm(m.emp.employee_code ?? "") === n || norm(m.emp.full_name ?? "") === n);
  return hits.length === 0 ? undefined : hits.length === 1 ? hits[0] : ("ambiguous" as const);
};

describe("importRowIdentityConflict", () => {
  it("flags a mistyped ID whose name belongs to someone else on the muster", () => {
    expect(importRowIdentityConflict(["44340", "Chandan Yadav", "FA"], prashant, matchCell, 1, norm)).toMatch(/different employees/);
  });
  it("flags a Name column that does not match the ID's employee", () => {
    const onlyPrashant = (n: string) => (n === "44340" ? prashant : undefined);
    expect(importRowIdentityConflict(["44340", "Chandan Yadav", "FA"], prashant, onlyPrashant, 1, norm)).toMatch(/does not match 44340/);
  });
  it("accepts a consistent row", () => {
    expect(importRowIdentityConflict(["44340", "Prashant Baburao Chavan", "S/G"], prashant, matchCell, 1, norm)).toBeNull();
  });
  it("accepts short or re-ordered spellings of the same name", () => {
    expect(importRowIdentityConflict(["44340", "Chavan Prashant", "S/G"], prashant, matchCell, 1, norm)).toBeNull();
    expect(importRowIdentityConflict(["44370", "Chandan", "FA"], chandan, matchCell, 1, norm)).toBeNull();
  });
  it("does nothing when the sheet has no Name column", () => {
    expect(importRowIdentityConflict(["44340", "S/G"], prashant, (n) => (n === "44340" ? prashant : undefined), -1, norm)).toBeNull();
  });
});

describe("namesPlausiblySame", () => {
  it("treats joined and split spellings as the same", () => {
    expect(namesPlausiblySame("Rajkumar", "Raj Kumar")).toBe(true);
    expect(namesPlausiblySame("Ravsaheb Rathod", "Rathod Ravsaheb Bhimrao")).toBe(true);
  });
  it("separates different people", () => {
    expect(namesPlausiblySame("Chandan Yadav", "Prashant Baburao Chavan")).toBe(false);
  });
});
