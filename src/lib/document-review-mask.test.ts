import { describe, expect, it } from "vitest";
import { DETAIL_TYPES } from "@/lib/document-followup";
import { maskSensitive, sensitiveFieldOf } from "@/lib/sensitive";

describe("details waiting for verification", () => {
  it("masks every hidden detail an employee can send", () => {
    const hidden = Object.keys(DETAIL_TYPES).filter((k) => sensitiveFieldOf(k));
    expect(hidden.sort()).toEqual(["aadhaar_number", "bank_account", "bank_ifsc", "date_of_birth", "pan_number"]);
  });
  it("keeps only the last four digits of an account number", () => {
    expect(maskSensitive(sensitiveFieldOf("bank_account")!, "000011112222")).toBe("XXXXXXXX2222");
  });
});
