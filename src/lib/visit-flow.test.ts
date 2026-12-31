import { expect, it } from "vitest";
import { isCompletedVisit, isOpenVisit, navigationUrl } from "./visit-flow";
import { ringKindOf } from "./phone-ring";

it("one visit is live: on hold, finished and left-early visits are not", () => {
  expect(isOpenVisit({ check_out_at: null, hold_at: null })).toBe(true);
  expect(isOpenVisit({ check_out_at: null, hold_at: "2026-12-31T05:00:00Z" })).toBe(false);
  expect(isCompletedVisit({ check_out_at: "2026-12-31T05:00:00Z", cancelled_at: null })).toBe(true);
  expect(isCompletedVisit({ check_out_at: "2026-12-31T05:00:00Z", cancelled_at: "2026-12-31T05:00:00Z" })).toBe(false);
});

it("directions start from the phone; a site without a saved location is found by its address", () => {
  const site = { unit_name: "Gate 3", address: "Plot 7 & 8, Bhiwandi", latitude: 19.2, longitude: 73.1 };
  expect(navigationUrl(site)).toContain("destination=19.2,73.1&");
  expect(navigationUrl(site)).not.toContain("origin=");
  expect(navigationUrl({ ...site, latitude: null })).toContain("destination=Gate%203%2C%20Plot%207%20%26%208%2C%20Bhiwandi&");
});

it("a visit request rings with its own screen", () => {
  expect(ringKindOf("/admin/field-sense?visit=1302db28-1eca-46e1-8658-d7f141fe3e54")).toBe("visit");
});
