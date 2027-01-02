import { describe, expect, it } from "vitest";
import { pfEsicDue } from "@/components/dashboard/TeamOverview";
import { createLetter, rebuildLetter } from "./employment-letters";
import { permKey, permRowsToSave, EMPTY_PERM } from "./rbac";

const on = { ...EMPTY_PERM, can_view: true };
describe("Access Control save", () => {
  const saved = new Map([[permKey("dashboard", "w_commercial"), EMPTY_PERM], [permKey("payroll"), on], [permKey("dashboard", "w_pay"), on]]);
  const rows = (d: typeof saved) => permRowsToSave(d, saved).map((r) => `${r.module_key}::${r.sub_module_key}=${r.can_view}`).sort();
  it("a saved no survives a change somewhere else", () => {
    expect(rows(new Map([...saved, [permKey("contracts"), on]]))).toEqual(["contracts::=true", "dashboard::w_commercial=false", "dashboard::w_pay=true", "payroll::=true"]);
  });
  it("unticking a switch hides it, unticking a module returns to the next level", () => {
    expect(rows(new Map([...saved, [permKey("dashboard", "w_pay"), EMPTY_PERM]]))).toContain("dashboard::w_pay=false");
    expect(rows(new Map([...saved, [permKey("payroll"), EMPTY_PERM]])).some((r) => r.startsWith("payroll"))).toBe(false);
  });
  it("ticking a saved no turns it on; revoke all adds no new no", () => {
    expect(rows(new Map([...saved, [permKey("dashboard", "w_commercial"), on]]))).toContain("dashboard::w_commercial=true");
    expect(rows(new Map())).toEqual(["dashboard::w_commercial=false"]);
  });
});

describe("PF/ESIC due date", () => {
  it("shows the 15th of this month until it has passed (India date)", () => {
    expect(pfEsicDue(new Date("2027-01-02T04:00:00Z"))).toEqual({ label: "15 Jan", days: 13, wages: "Dec" });
    expect(pfEsicDue(new Date("2027-01-15T04:00:00Z")).days).toBe(0);
    expect(pfEsicDue(new Date("2027-01-15T19:00:00Z"))).toMatchObject({ label: "15 Feb", wages: "Jan" });
  });
});

describe("letter preview", () => {
  it("keeps a hand-corrected line when another field is filled", () => {
    const first = createLetter("relieving", { name: "A" });
    const at = first.pages[0].lines.findIndex((l) => l.runs.every((r) => !r.text.includes("____") && r.text.trim().length > 8));
    first.pages[0].lines[at].runs = [{ text: "Corrected by hand", bold: false }];
    const next = rebuildLetter(first, "relieving", { name: "A", employee_code: "42" });
    expect(next.pages[0].lines[at].runs[0].text).toBe("Corrected by hand");
    expect(JSON.stringify(next.pages)).toContain("42");
  });
});
