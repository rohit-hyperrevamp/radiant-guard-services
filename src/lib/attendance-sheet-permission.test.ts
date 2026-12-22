import { describe, expect, it } from "vitest";

import { isPermissionRefusal } from "./attendance-sheet-people";

// Owner 22-Dec: an HR executive's scan stopped on "new row violates row-level security policy for
// table candidates" — a refused create must skip that row, any other error still stops the scan.
describe("scan create refusal", () => {
  it("treats row-level security and missing grants as a skipped row", () => {
    expect(isPermissionRefusal({ code: "42501", message: "new row violates row-level security policy for table \"candidates\"" })).toBe(true);
    expect(isPermissionRefusal({ message: "permission denied for table candidates" })).toBe(true);
  });
  it("keeps real failures as errors", () => {
    expect(isPermissionRefusal({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(false);
    expect(isPermissionRefusal(null)).toBe(false);
  });
});
