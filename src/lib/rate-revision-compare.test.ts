import { describe, expect, it } from "vitest";
import {
  compareRoleBilling,
  compareTotals,
  defaultRevisionEmail,
  emailBodyHtml,
  parseEmails,
} from "./rate-revision-compare";

const present = {
  components: [
    { name: "Basic", amount: 12000 },
    { name: "DA", amount: 3000 },
  ],
  benefits: [{ name: "Reliever Charges", amount: 2500 }],
  employerContributions: [
    { name: "ER EPF 13%", amount: 1950 },
    { name: "Management Fee 7%", amount: 1200 },
  ],
};
const revised = {
  components: [
    { name: "Basic", amount: 12600 },
    { name: "DA", amount: 3000 },
    { name: "Washing", amount: 300 },
  ],
  benefits: [{ name: "Reliever Charges", amount: 2600 }],
  employerContributions: [
    { name: "ER EPF 13%", amount: 2028 },
    { name: "Management Fee 7%", amount: 1250 },
  ],
};

describe("rate revision comparison (current | revised | difference)", () => {
  const r = compareRoleBilling("Security Guard", 8, 4, present, revised);
  it("lists every line by name with its difference, new lines from 0", () => {
    const basic = r.rows.find((x) => x.name === "Basic")!;
    expect([basic.current, basic.revised, basic.diff]).toEqual([12000, 12600, 600]);
    const wash = r.rows.find((x) => /wash/i.test(x.name))!;
    expect([wash.current, wash.revised, wash.diff]).toEqual([0, 300, 300]);
  });
  it("keeps reliever and management fee out of gross/CTC and ends on the billing formula's rate", () => {
    expect(r.rows.find((x) => x.name === "Gross wages")!.revised).toBe(15900);
    expect(r.rows.find((x) => x.name === "Total CTC")!.revised).toBe(17928);
    expect(r.current).toBe(15000 + 1950 + 2500 + 1200);
    expect(r.revised).toBe(15900 + 2028 + 2600 + 1250);
    expect(r.rows.at(-1)).toMatchObject({
      name: "Rate per person per month",
      current: r.current,
      revised: r.revised,
      total: true,
    });
  });
  it("totals per month = rate × people", () => {
    const t = compareTotals([r]);
    expect(t.current).toBe(r.current * 4);
    expect(t.diff).toBe(Math.round((r.revised - r.current) * 4 * 100) / 100);
  });
  it("default email names the date, reason, roles and attachments", () => {
    const m = defaultRevisionEmail({
      client: "ABC Ltd",
      contractCode: "CON1",
      effectiveFrom: "2027-01-01",
      reason: "Minimum wage revision",
      repName: "Rep",
      roles: [r],
      noticeCount: 2,
    });
    expect(m.subject).toContain("1 January 2027");
    expect(m.body).toContain("Minimum wage revision");
    expect(m.body).toContain("Security Guard");
    expect(m.body).toContain("2 documents");
    expect(
      defaultRevisionEmail({
        client: "A",
        contractCode: "C",
        effectiveFrom: "2027-01-01",
        reason: "",
        repName: "R",
        roles: [r],
        noticeCount: 0,
      }).body,
    ).not.toContain("2. Notification");
  });
  it("parses addresses and escapes the html body", () => {
    expect(parseEmails("a@x.com, B@X.com; bad  a@x.com")).toEqual({
      ok: ["a@x.com", "b@x.com"],
      bad: ["bad"],
    });
    expect(emailBodyHtml("Hi <b>\n\nBye")).toContain("Hi &lt;b&gt;");
  });
});
