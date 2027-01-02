import { describe, expect, it } from "vitest";
import { CLIENT_SETUP_STEP, clientSetupMissing } from "./deal-client-setup";

const full = {
  branchId: "b", billingName: "Acme", billingAddress1: "1 Road", billingPincode: "411001", billingState: "Maharashtra",
  gstPayable: true, gstNumber: "27aagcd1573n2z9", esicBranchId: "e", clientType: "Unit", hrExecutiveId: "h",
  payrollManagerId: "p", salarySlipRequired: false,
};

describe("clientSetupMissing", () => {
  it("is empty for a complete client (lower-case GSTIN accepted, salary slip 'no' counts as answered)", () => {
    expect(clientSetupMissing(full, true)).toEqual([]);
  });
  it("lists every missing item in the database's order and wording", () => {
    expect(clientSetupMissing({}, true)).toEqual([
      "Branch", "Billing name", "Billing address", "Billing pincode", "Billing state", "GSTIN", "ESIC branch",
      "Client type", "HR executive", "Payroll manager", "Salary slip (yes / no)",
    ]);
  });
  it("asks for GSTIN only when the contract charges GST, and checks its shape and the pincode", () => {
    expect(clientSetupMissing({ ...full, gstPayable: false, gstNumber: "" }, false)).toEqual([]);
    expect(clientSetupMissing({ ...full, gstNumber: "27AAG" }, true)).toEqual(["GSTIN"]);
    expect(clientSetupMissing({ ...full, gstType: "Unregistered", gstNumber: "" }, true)).toEqual([]);
    expect(clientSetupMissing({ ...full, gstType: "Unregistered", gstNumber: "27AAG" }, true)).toEqual(["GSTIN"]);
    expect(clientSetupMissing({ ...full, gstType: "Regular", gstNumber: "" }, true)).toEqual(["GSTIN"]);
    expect(clientSetupMissing({ ...full, billingPincode: "4110" }, true)).toEqual(["Billing pincode"]);
  });
  it("maps every item to a client-form step", () => {
    for (const item of clientSetupMissing({}, true)) expect(CLIENT_SETUP_STEP[item]).toBeTruthy();
  });
});
