import { describe, expect, it } from "vitest";
import { readyItems, type SiteReadiness } from "./site-ready";

const site: SiteReadiness = {
  unit_id: "u", code: "CLI0", name: "Test Site", start_date: "2026-01-01", field_officers: [], headcount: 5, posted: 2,
  payroll_window: null, hr_executive: "Asha Test", payroll_manager: null,
};
describe("readyItems", () => {
  it("says what is missing and who does it", () => {
    const [officer, guards, window] = readyItems(site);
    expect(officer).toMatchObject({ done: false, detail: "Not assigned — Asha Test (HR) assigns" });
    expect(guards).toMatchObject({ done: false, detail: "2 of 5 — 3 still needed" });
    expect(window).toMatchObject({ done: false, detail: "Not set" });
  });
  it("is done when everything is there", () => {
    const items = readyItems({ ...site, field_officers: ["Ravi Test"], posted: 6, payroll_window: "21 to 20" });
    expect(items.every((i) => i.done)).toBe(true);
    expect(items[1]!.detail).toBe("6 of 5");
  });
  it("a contract without headcount is not ready", () => {
    expect(readyItems({ ...site, headcount: 0, posted: 0 })[1]!.done).toBe(false);
  });
});
