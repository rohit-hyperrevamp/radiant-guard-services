import { describe, expect, it } from "vitest";
import { unitPartyName } from "./unit-alias";
import { buildTallyVoucherRows } from "./tally-billing";

describe("client real names", () => {
  it("prints the real invoice name alone once it is set", () => {
    expect(unitPartyName({ name: "IDBI Bank Ltd- Sangli_0487", customer_name: "IDBI Bank", real_name_source: "tally-sales-register-2026-12-22" })).toBe("IDBI Bank Ltd- Sangli_0487");
  });
  it("keeps organisation + site for sites without a real name yet", () => {
    expect(unitPartyName({ name: "SITE A", customer_name: "ORG", real_name_source: null })).toBe("ORG_SITE A");
  });
  it("Tally party name follows the same rule", () => {
    const base = { periodStart: "2026-10-21", periodEnd: "2026-11-20", serviceTypeName: "Security Guard", lines: [{ qty: 1, rate: 100, amount: 100, monthly: 100 }], extraCharges: [], gstOption: null, intraState: true, grandTotal: 0, companyState: "Maharashtra" } as never;
    const real = buildTallyVoucherRows({ ...(base as object), unit: { code: "CLI1", name: "Fulham (India) Pvt. Ltd.", customer_name: "Fulham", real_name_source: "x" } } as never);
    const old = buildTallyVoucherRows({ ...(base as object), unit: { code: "CLI1", name: "SITE", customer_name: "ORG" } } as never);
    const party = (rows: unknown[]) => (rows[0] as Record<string, unknown> | undefined)?.["Party Name"];
    expect(real.length).toBeGreaterThan(0);
    expect(party(real)).toBe("Fulham (India) Pvt. Ltd.");
    expect(party(old)).toBe("ORG, SITE");
  });
});
