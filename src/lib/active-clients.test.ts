import { describe, expect, it } from "vitest";
import { clientSites, ownSites, unitsCoveringMonth } from "./charter-units";

describe("active clients — one rule everywhere", () => {
  const units = [
    { id: "a", own_company: false, contract_ranges: [{ s: "2026-04-01", e: "2027-03-31" }] },
    { id: "hq", own_company: true, contract_ranges: [] },
    { id: "ended", own_company: false, contract_ranges: [{ s: "2026-04-01", e: "2026-09-30" }] },
  ];
  it("keeps Radiant's own sites out of client totals", () => {
    expect(clientSites(units).map((u) => u.id)).toEqual(["a", "ended"]);
    expect(ownSites(units).map((u) => u.id)).toEqual(["hq"]);
  });
  it("drops a site whose contract ended before the period (dashboard = registers)", () => {
    const kept = unitsCoveringMonth(clientSites(units), 2026, 11, new Map());
    expect(kept.map((u) => u.id)).toEqual(["a"]);
  });
});
