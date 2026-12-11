import { describe, expect, it } from "vitest";
import { isBillingAddOn, isMgmtFeeLine, isRelieverLine } from "./contract-billing-addons";

const n = (name: string) => ({ name });
describe("reliever / management fee are told apart from contributions by the line's own head", () => {
  it("service charges are the management fee", () => {
    for (const x of ["Service Charge 9%", "Service Charges (Fixed)", "Service Charge to the Agency", "Management Fee (Service Charges 7%)", "Management Fee @ 8%"]) expect(isMgmtFeeLine(n(x))).toBe(true);
  });
  it("relieving / reliever charges are reliever lines", () => {
    for (const x of ["Reliever Charges", "Relieving Charges 16.67% (CTC)", "Reliever Charges 1/6th (Monthly Salary)"]) expect(isRelieverLine(n(x))).toBe(true);
    expect(isRelieverLine(n("Management Fee 10% (CTC + Reliever)"))).toBe(false);
  });
  it("statutory lines that name Reliever in their wage base stay contributions / deductions", () => {
    for (const x of ["ER ESI 3.25% (Basic+DA+Reliever Charges)", "EE ESI 0.75% (Basic+DA+Reliever Charges)", "ER EPF 13% (Basic+DA+Reliever, cap 15000)", "PF", "ESIC"]) expect(isBillingAddOn(n(x))).toBe(false);
  });
});
