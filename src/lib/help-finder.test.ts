import { describe, expect, it } from "vitest";
import { rankGuides, stem } from "./help-finder";

const g = (id: string, role_key: string, title: string, search_text = "") => ({ id, role_key, title, description: null, search_text });

const guides = [
  g("fuel", "transport", "Transport — 08 Record Fuel and Other Expenses", "driver petrol bill photo claim"),
  g("claims", "transport", "Transport — 09 Review, Approve and Pay Back Driver Claims", "approve reject reimbursed expense"),
  g("request", "transport", "Transport — 02 Your Team, and Requesting a New Driver or a Rehire", "request rehire recruitment"),
  g("payroll", "payroll", "Payroll — 01 Process Monthly Payroll", "salary wages run"),
  g("att", "attendance", "Attendance — 01 Mark Attendance", "present absent muster"),
];

describe("help finder", () => {
  it("stems common endings", () => {
    expect(stem("approved")).toBe(stem("approve"));
    expect(stem("claims")).toBe("claim");
  });

  it("finds the guide from everyday words", () => {
    expect(rankGuides("petrol bill", guides, null)[0].guide.id).toBe("fuel");
    expect(rankGuides("salary not paid", guides, null)[0].guide.id).toBe("payroll");
    expect(rankGuides("I want to hire a new driver", guides, "transport")[0].guide.id).toBe("request");
  });

  it("puts the chosen department first but still shows strong matches elsewhere", () => {
    const r = rankGuides("salary", guides, "transport");
    expect(r.map((x) => x.guide.id)).toContain("payroll");
    const r2 = rankGuides("approve claims", guides, "transport");
    expect(r2[0].guide.id).toBe("claims");
  });

  it("with no words, lists the department's guides only", () => {
    const r = rankGuides("", guides, "attendance");
    expect(r.map((x) => x.guide.id)).toEqual(["att"]);
  });

  it("returns nothing for unrelated words", () => {
    expect(rankGuides("zebra", guides, null)).toEqual([]);
  });
});
