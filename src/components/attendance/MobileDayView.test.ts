import { describe, expect, it } from "vitest";
import { quickCodes } from "./MobileDayView";

const c = (code: string) => ({ code, label: code, color: "#000" });

describe("quickCodes", () => {
  it("puts P, A, WO, HD first when the sheet has them", () => {
    expect(quickCodes([c("ED"), c("WO"), c("A"), c("PH"), c("P"), c("HD")]).map((x) => x.code)).toEqual(["P", "A", "WO", "HD"]);
  });
  it("fills from the sheet's own order when common codes are missing", () => {
    expect(quickCodes([c("X"), c("P"), c("Y")]).map((x) => x.code)).toEqual(["P", "X", "Y"]);
  });
});
