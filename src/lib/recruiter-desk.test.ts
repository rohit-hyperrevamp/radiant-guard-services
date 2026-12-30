import { describe, expect, it } from "vitest";
import { peopleToCheck, recruiterPendingKinds, recruiterSide } from "./recruiter-desk";

const perms = (on: string[], more: { isSuperAdmin?: boolean; recruit?: boolean } = {}) => ({
  isSuperAdmin: !!more.isSuperAdmin,
  can: () => more.recruit ?? true,
  canAction: (_m: string, s: string) => on.includes(s),
});

describe("recruiter desk", () => {
  it("is the home page only of someone who hires one side", () => {
    expect(recruiterSide(perms(["staff_hiring"]))).toBe("non_billable");
    expect(recruiterSide(perms(["field_hiring"]))).toBe("billable");
    expect(recruiterSide(perms([]))).toBeNull();
    expect(recruiterSide(perms(["staff_hiring", "field_hiring"]))).toBeNull();
    expect(recruiterSide(perms(["staff_hiring"], { isSuperAdmin: true }))).toBeNull();
    expect(recruiterSide(perms(["staff_hiring"], { recruit: false }))).toBeNull();
  });
  it("shows one row per person with everything they sent", () => {
    const item = (candidate_id: string, item_key: string) => ({ candidate_id, full_name: `P${candidate_id}`, code: candidate_id, item_key });
    expect(peopleToCheck([item("1", "photo"), item("2", "pan"), item("1", "uan")])).toEqual([
      { id: "1", name: "P1", code: "1", items: ["photo", "uan"] },
      { id: "2", name: "P2", code: "2", items: ["pan"] },
    ]);
  });
  it("leaves money and attendance work out", () => {
    for (const k of ["rate_revision", "arrears", "sheet_approve", "payroll_process", "bank_file", "sales"]) expect(recruiterPendingKinds).not.toContain(k);
  });
});
