import { describe, expect, it } from "vitest";
import { salaryPaysReliever } from "@/components/sales/ClientView";

// Owner 20-Dec: a reliever placed in salary earnings is the reliever cost — the contract view
// must not add the billing reliever again (CLI3032 / CLI3069 showed a false loss).
describe("reliever counted once", () => {
  it("salary paying the reliever as an earning", () => {
    expect(salaryPaysReliever({ components: [{ name: "Basic" }, { name: "Reliever Charges" }] })).toBe(true);
    expect(salaryPaysReliever({ benefits: [{ name: "Reliever" }] })).toBe(true);
  });
  it("names that only mention the reliever as a base", () => {
    expect(salaryPaysReliever({ components: [{ name: "Basic" }, { name: "EE EPF 12% (Basic+DA+Reliever)" }] })).toBe(false);
    expect(salaryPaysReliever({ components: [{ name: "Service Charge 8.5% (Total + Reliever)" }] })).toBe(false);
    expect(salaryPaysReliever({ components: [{ name: "Basic" }] })).toBe(false);
    expect(salaryPaysReliever(null)).toBe(false);
  });
});
