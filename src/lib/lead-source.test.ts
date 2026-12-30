import { describe, expect, it } from "vitest";
import { leadSourceOf, type LeadSource } from "./lead-source";

const row = (contract_id: string, unit_id: string, lead_from: string): LeadSource => ({ contract_id, unit_id, lead_from, lead_code: "L", won_at: null });

describe("leadSourceOf", () => {
  const rows = [row("c1", "u1", "One"), row("c2", "u1", "Two")];
  it("prefers the exact contract, then the client", () => {
    expect(leadSourceOf(rows, { unitId: "u1", contractId: "c2" })?.lead_from).toBe("Two");
    expect(leadSourceOf(rows, { unitId: "u1", contractId: "other" })?.lead_from).toBe("One");
  });
  it("says nothing for a client that did not come through Sales", () => {
    expect(leadSourceOf(rows, { unitId: "u9" })).toBeNull();
    expect(leadSourceOf(undefined, { unitId: "u1" })).toBeNull();
  });
});
