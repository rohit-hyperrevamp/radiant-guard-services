import { describe, expect, it } from "vitest";
import { isTextColumn } from "./csv-export";

describe("text columns in Excel exports", () => {
  it("keeps amounts under PF, ESI and GST headings as numbers", () => {
    for (const h of ["CGST @9%", "ER ESIC 3.25%", "EE PF", "GST@18%"]) expect(isTextColumn(h, [2363.3, "", 0])).toBe(false);
  });
  it("keeps every identifier as text", () => {
    expect(isTextColumn("ESI", ["3112345678"])).toBe(true);
    for (const h of ["GST No", "ESIC No", "PF Number", "UAN", "Emp Code", "Account No", "Pin Code", "Phone"]) expect(isTextColumn(h, [411001])).toBe(true);
  });
});
