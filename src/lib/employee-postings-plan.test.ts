import { describe, expect, it } from "vitest";
import { postingSavePlan } from "./employee-postings-plan";

const P = (unit_id: string, designation_id: string | null = "sg") => ({ unit_id, designation_id });
const base = { wasNonBillable: false, nonBillable: false, homeUnit: "A", officeUnit: "PUNE", mainDesignation: "sg", oldMainDesignation: "sg", original: [P("A"), P("B")], postings: [P("A"), P("B")] };

describe("what the postings window saves", () => {
  it("only a role change touches no posting and never moves the home site", () => {
    expect(postingSavePlan(base)).toEqual({ homeUnit: "A", removed: [], lines: [], changesPostings: false });
    // First posting differs from the home site on the record: still not moved.
    expect(postingSavePlan({ ...base, homeUnit: "Z" })).toMatchObject({ homeUnit: "Z", changesPostings: false });
  });
  it("an office person keeps their own office, not Pune", () => {
    const office = { ...base, wasNonBillable: true, nonBillable: true, homeUnit: "HO", officeUnit: "HO", original: [], postings: [] };
    expect(postingSavePlan(office)).toMatchObject({ homeUnit: "HO", changesPostings: false });
    expect(postingSavePlan({ ...office, mainDesignation: "mgr" })).toMatchObject({ homeUnit: "HO", lines: [{ unit_id: "HO", designation_id: "mgr", changed: true }] });
  });
  it("switching the type moves the home site and takes the office off when billable again", () => {
    expect(postingSavePlan({ ...base, nonBillable: true, mainDesignation: "mgr" })).toMatchObject({ homeUnit: "PUNE", removed: [], lines: [{ unit_id: "PUNE" }, { unit_id: "A" }, { unit_id: "B" }] });
    expect(postingSavePlan({ ...base, wasNonBillable: true, homeUnit: "PUNE", original: [], postings: [P("A")] })).toMatchObject({ homeUnit: "A", removed: ["PUNE"], lines: [{ unit_id: "A", changed: true }] });
  });
  it("removing the main site makes the next one the home site", () => {
    expect(postingSavePlan({ ...base, postings: [P("B")] })).toMatchObject({ homeUnit: "B", removed: ["A"], lines: [{ unit_id: "B", changed: false }] });
  });
});
