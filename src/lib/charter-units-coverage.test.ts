import { describe, expect, it } from "vitest";
import { unitCoversPeriod, unitsCoveringMonth } from "./charter-units";

// CLI2906-style history: old contracts expired, current one ends 2026-11-30 and is not renewed.
const lapsed = { id: "u1", contract_ranges: [{ s: "2025-02-01", e: "2026-03-31" }, { s: "2026-04-01", e: "2026-11-30" }] };
const homeOffice = { id: "u2", contract_ranges: null };
const openEnded = { id: "u3", contract_ranges: [{ s: "2026-09-17", e: null }] };
const calendar = new Map([["u1", { windowStartDay: 1, windowEndDay: 31 }], ["u3", { windowStartDay: 1, windowEndDay: 31 }]]);

describe("unitCoversPeriod", () => {
  it("keeps a site for months its contract covered", () => {
    expect(unitCoversPeriod(lapsed, "2026-09-01", "2026-09-30")).toBe(true);
    expect(unitCoversPeriod(lapsed, "2026-11-01", "2026-11-30")).toBe(true);
  });
  it("drops a site after its contract ends without renewal", () => {
    expect(unitCoversPeriod(lapsed, "2026-12-01", "2026-12-31")).toBe(false);
  });
  it("covers the gap months through expired contracts too", () => {
    expect(unitCoversPeriod(lapsed, "2026-03-01", "2026-03-31")).toBe(true);
  });
  it("keeps sites without any contract (non-billable home units)", () => {
    expect(unitCoversPeriod(homeOffice, "2026-12-01", "2026-12-31")).toBe(true);
  });
  it("shows a contract that starts mid-period and is open-ended", () => {
    expect(unitCoversPeriod(openEnded, "2026-09-01", "2026-09-30")).toBe(true);
    expect(unitCoversPeriod(openEnded, "2026-08-01", "2026-08-31")).toBe(false);
  });
});

describe("unitsCoveringMonth", () => {
  it("uses each site's own payroll window", () => {
    const spanning = { id: "u4", contract_ranges: [{ s: "2026-01-01", e: "2026-11-30" }] };
    const windows = new Map([...calendar, ["u4", { windowStartDay: 26, windowEndDay: 25 }]]);
    // December payroll month of a 26-25 site runs 26 Nov - 25 Dec, so it still overlaps the contract.
    expect(unitsCoveringMonth([lapsed, homeOffice, openEnded, spanning], 2026, 11, windows as never).map((u) => u.id)).toEqual(["u2", "u3", "u4"]);
  });
});
