import { expect, it } from "vitest";
import { rehireBankIssue } from "./onboarding-followups";

it("a rehire needs a clear bank answer", () => {
  expect(rehireBankIssue(null, false)).toMatch(/old bank account/);
  expect(rehireBankIssue({ choice: "same" }, false)).toBeNull();
  expect(rehireBankIssue({ choice: "later", reason: " " }, false)).toMatch(/why/);
  expect(rehireBankIssue({ choice: "later", reason: "Old account blocked" }, false)).toBeNull();
  const b = { choice: "new" as const, account: "1234 5678 90", ifsc: "sbin0001234", holder: "Test Person", bankName: "" };
  expect(rehireBankIssue(b, false)).toMatch(/passbook/);
  expect(rehireBankIssue(b, true)).toBeNull();
  expect(rehireBankIssue({ ...b, ifsc: "SBIN1001234" }, true)).toMatch(/IFSC/);
  expect(rehireBankIssue({ ...b, account: "12" }, true)).toMatch(/account number/);
});
