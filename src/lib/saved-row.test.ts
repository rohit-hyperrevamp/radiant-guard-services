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
  it("checks the employee was really enabled before finishing the request", () => {
    expect(src.indexOf("assertRowSaved(enabled")).toBeGreaterThan(0);
  });
  it("leaves approver notices to the database (no second notice from the page)", () => {
    expect(src).not.toContain('"rehire_request_pending"');
  });
});
