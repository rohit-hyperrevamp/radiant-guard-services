import { describe, expect, it } from "vitest";
import { bundleTabOf, pickTemporary } from "./temporary-clients";

const rows = [{ id: "a" }, { id: "b" }, { id: null }];
describe("temporary clients", () => {
  it("lists everyone when the switch is off and only temporary clients when it is on", () => {
    expect(pickTemporary(rows, false, new Set(["b"]), (r) => r.id)).toHaveLength(3);
    expect(pickTemporary(rows, true, new Set(["b"]), (r) => r.id)).toEqual([{ id: "b" }]);
  });
  it("puts only temporary invoices in the temporary tab", () => {
    expect(bundleTabOf({ deployment: "temporary" })).toBe("temporary");
    expect(bundleTabOf({ deployment: "permanent" })).toBe("regular");
    expect(bundleTabOf({ deployment: null })).toBe("regular");
  });
});
