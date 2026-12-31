import { expect, it } from "vitest";
import { bestPlace, siteFrom } from "./site-places";
import { byDueThenNear } from "./client-meetings";
import { visitPurposeLabel, visitReasonText } from "./field-visits";

const gates = [
  { name: "Gate 1", latitude: 19, longitude: 72.8, radiusM: 100 },
  { name: "Gate 2", latitude: 19.01, longitude: 72.8, radiusM: 2000 },
];
it("measures from the place the person is best inside", () => {
  expect(bestPlace(gates, { lat: 19, lng: 72.8 }, 300)?.place.name).toBe("Gate 2"); // 1.1 km away, but its circle is 2 km
  expect(bestPlace([{ ...gates[0]!, radiusM: 100 }, { ...gates[1]!, radiusM: 100 }], { lat: 19, lng: 72.8 }, 300)?.place.name).toBe("Gate 1");
  expect(bestPlace([], { lat: 19, lng: 72.8 }, 300)).toBeNull();
});
it("a site without places keeps its own pin", () => {
  const unit = { name: "Plant", latitude: 1, longitude: 2, radiusM: 300 };
  expect(siteFrom(unit, { lat: 19, lng: 72.8 })).toBe(unit);
  expect(siteFrom({ ...unit, places: [gates[0]!] }, { lat: 19, lng: 72.8 })).toMatchObject({ name: "Plant - Gate 1", latitude: 19, radiusM: 100 });
});
it("sites with a client meeting due come first, then the nearest", () => {
  const rows = [{ due: false, distance: 1, name: "a" }, { due: true, distance: null, name: "b" }, { due: true, distance: 9, name: "c" }];
  expect(rows.sort(byDueThenNear).map((r) => r.name)).toEqual(["c", "b", "a"]);
});
it("names the two kinds and the reason", () => {
  expect(visitPurposeLabel("site_visit")).toBe("Site visit");
  expect(visitPurposeLabel("client_meeting")).toBe("Client meeting");
  expect(visitReasonText("Other work", " Keys ")).toBe("Other work: Keys");
  expect(visitReasonText("Regular check", "")).toBe("Regular check");
  expect(visitReasonText(null, "Keys")).toBe("Keys");
  expect(visitReasonText("Other work", "")).toBeNull();
});
