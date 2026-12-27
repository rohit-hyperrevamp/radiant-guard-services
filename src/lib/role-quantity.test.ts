import { describe, expect, it } from "vitest";
import { cloneContractResource, contractResourceToRow, mapContractResourceRow } from "./contract-lines";
import { roleQuantity } from "./role-quantity";

describe("agreed people on a role", () => {
  it("keeps 0 (rate only) and falls back to 1 only when missing", () => {
    expect([0, "0", 3, "2"].map(roleQuantity)).toEqual([0, 0, 3, 2]);
    expect([null, undefined, "", "x", -1].map(roleQuantity)).toEqual([1, 1, 1, 1, 1]);
  });
  it("opening and saving a contract never turns 0 people into 1", () => {
    const row = { id: "r", designation_id: "d", quantity: 0, shift_hours: 8, components: [{ name: "Basic", amount: 100 }] };
    expect(contractResourceToRow(cloneContractResource(mapContractResourceRow(row))).quantity).toBe(0);
  });
});
