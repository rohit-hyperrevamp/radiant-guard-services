import { expect, it } from "vitest";
import { metresAway, moveItem, nightsFrom, placesLeft } from "./night-route";
import { ringKindOf } from "./phone-ring";

const site = { site: "Mall", lat: 18.5, lng: 73.8, radius_m: 300, proofs: [], places: [] };
const gate = (id: string) => ({ id, name: id, lat: 18.5, lng: 73.8, radius_m: 100 });
const proof = (place_id: string | null) => ({ id: "p", place_id, place_name: null, photo_path: "x", feedback: "ok", lat: 0, lng: 0, distance_m: 0, done_at: "" });

it("every gate of a site is needed", () => {
  expect(placesLeft(site)).toHaveLength(1);
  expect(placesLeft({ ...site, proofs: [proof(null)] })).toHaveLength(0);
  expect(placesLeft({ ...site, places: [gate("a"), gate("b")], proofs: [proof("a")] }).map((p) => p.id)).toEqual(["b"]);
});
it("opens only at the place; a place without a saved location opens anywhere", () => {
  expect(metresAway(gate("a"), { lat: 18.5, lng: 73.8, accuracy: 10 })).toBe(0);
  expect(metresAway(gate("a"), { lat: 18.51, lng: 73.8, accuracy: 10 })).toBeGreaterThan(1000);
  expect(metresAway({ ...gate("a"), lat: null }, { lat: 1, lng: 1 })).toBe(0);
  expect(metresAway(gate("a"), null)).toBeNull();
});
it("moves a site up and down and stops at the ends", () => {
  expect(moveItem([1, 2, 3], 2, -1)).toEqual([1, 3, 2]);
  expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
});
it("the night route rings with its own screen", () => {
  expect(ringKindOf("/admin/field-sense/night-route?night=1302db28-1eca-46e1-8658-d7f141fe3e54")).toBe("night");
});
it("lists the next nights across a month end", () => {
  expect(nightsFrom("2027-01-30", 4)).toEqual(["2027-01-30", "2027-01-31", "2027-02-01", "2027-02-02"]);
});
