import { describe, expect, it } from "vitest";
import { clientComplianceDocs, inPeriod, snapshotStatutory } from "./compliance-client";

const base = { people: 10, female: 0, joiners: 0, exits: 0, epfPeople: 10, esicPeople: 8 };

describe("clientComplianceDocs", () => {
  it("always needs the monthly registers and the PF/ESIC statement when people were paid", () => {
    const req = clientComplianceDocs(base).filter((d) => d.required).map((d) => d.key);
    expect(req).toEqual(["registers", "statement"]);
  });
  it("highlights joiner forms only when someone joined, PF forms only with PF", () => {
    const req = clientComplianceDocs({ ...base, joiners: 2 }).filter((d) => d.required).map((d) => d.key);
    expect(req).toEqual(expect.arrayContaining(["compliance-09", "compliance-08", "compliance-40", "compliance-45"]));
    const noPf = clientComplianceDocs({ ...base, joiners: 2, epfPeople: 0 }).filter((d) => d.required).map((d) => d.key);
    expect(noPf).not.toContain("compliance-40");
    expect(noPf).not.toContain("compliance-45");
  });
  it("women and exit forms are required only when they apply, and never listed twice", () => {
    const docs = clientComplianceDocs({ ...base, female: 1, exits: 1 });
    const req = docs.filter((d) => d.required).map((d) => d.key);
    expect(req).toEqual(expect.arrayContaining(["compliance-34", "compliance-03", "compliance-38"]));
    const ids = docs.filter((d) => d.formId).map((d) => d.formId);
    expect(new Set(ids).size).toBe(ids.length);
    const none = clientComplianceDocs(base);
    expect(none.find((d) => d.formId === "compliance-34")?.required).toBe(false);
  });
  it("nothing paid = no registers or statement", () => {
    expect(clientComplianceDocs({ ...base, people: 0, epfPeople: 0, esicPeople: 0 }).some((d) => d.required)).toBe(false);
  });
});

describe("snapshotStatutory", () => {
  it("splits employee and employer sides by head", () => {
    expect(snapshotStatutory({
      deductions: [{ name: "EE PF 12% (Basic+DA, cap ₹15,000)", amount: 1800 }, { name: "EE ESIC 0.75%", amount: 150 }, { name: "Professional Tax", amount: 200 }, { name: "Uniform", amount: 100 }],
      employer_contributions: [{ name: "ER PF 13%", amount: 1950 }, { name: "ER ESIC 3.25%", amount: 650 }],
    })).toEqual({ epfEe: 1800, epfEr: 1950, esicEe: 150, esicEr: 650, pt: 200, lwfEe: 0, lwfEr: 0 });
  });
});

describe("inPeriod", () => {
  it("is inclusive and ignores time", () => {
    expect(inPeriod("2026-09-01T10:00:00Z", "2026-09-01", "2026-09-30")).toBe(true);
    expect(inPeriod("2026-10-01", "2026-09-01", "2026-09-30")).toBe(false);
    expect(inPeriod(null, "2026-09-01", "2026-09-30")).toBe(false);
  });
});
