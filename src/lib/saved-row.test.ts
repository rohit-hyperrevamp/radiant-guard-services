import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assertRowSaved } from "./saved-row";

describe("assertRowSaved", () => {
  it("passes when the row came back", () => {
    expect(() => assertRowSaved([{ id: "a" }])).not.toThrow();
  });
  it("refuses a save the database silently skipped", () => {
    expect(() => assertRowSaved([])).toThrow(/permission/);
    expect(() => assertRowSaved(null, "No access")).toThrow("No access");
  });
});

describe("rehire flow", () => {
  const src = readFileSync("src/lib/workflows.ts", "utf8");
  it("makes the new record and closes the request in one database step, never in separate writes", () => {
    expect(src).toContain('rpc("rehire_enable"');
    expect(src).not.toMatch(/from\("candidate(s|_units|_designations)"[^)]*\)\s*\.(insert|update|delete)/);
  });
  it("leaves approver notices to the database (no second notice from the page)", () => {
    expect(src).not.toContain('"rehire_request_pending"');
  });
});
