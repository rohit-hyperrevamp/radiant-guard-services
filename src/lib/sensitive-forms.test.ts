import { describe, expect, it } from "vitest";
import { withoutHiddenDetails } from "./sensitive";

describe("withoutHiddenDetails (statutory forms without view_sensitive)", () => {
  it("blanks Aadhaar, PAN, bank, DOB, UAN and ESIC numbers but keeps the rest", () => {
    const out = withoutHiddenDetails({
      full_name: "Ravi",
      aadhaar_number: "123412341234",
      pan_number: "ABCDE1234F",
      bank_account_number: "111",
      bank_ifsc: "SBIN0000001",
      date_of_birth: "1990-01-01",
      compliance: { uan: "101234567890", esic_number: "3112345678", pf_number: "MH/123" },
      other_info: { father_name: "Mohan", pages_uan: "1", pages_esic_no: "2", pages_profile: { doj: "2020-01-01", aadhaar: "9" } },
    });
    expect(out).toMatchObject({ full_name: "Ravi", aadhaar_number: null, pan_number: null, bank_account_number: null, bank_ifsc: null, date_of_birth: null });
    expect(out.compliance).toEqual({ pf_number: "MH/123" });
    expect(out.other_info).toEqual({ father_name: "Mohan", pages_profile: { doj: "2020-01-01" } });
  });
});
