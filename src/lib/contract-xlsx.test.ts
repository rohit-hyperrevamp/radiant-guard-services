import { describe, expect, it } from "vitest";
import { gstOptionLabel } from "./contract-records";
import { normalizeGstOption } from "./contract-xlsx";

describe("contract Excel", () => {
  it("reads every GST choice back from the label it prints", () => {
    for (const o of ["none", "igst_always"]) expect(normalizeGstOption(gstOptionLabel(o))).toBe(o);
    expect(normalizeGstOption(gstOptionLabel("csgst"))).toBe("csgst");
    expect(["none", "igst_always", "igst", "csgst", ""].map(normalizeGstOption)).toEqual(["none", "igst_always", "igst", "csgst", "csgst"]);
  });
});
