import { expect, it } from "vitest";
import { parseLatLng } from "./site-location";

it("reads typed positions and Google Maps links", () => {
  expect(parseLatLng(" 18.5204, 73.8567 ")).toEqual({ lat: 18.5204, lng: 73.8567 });
  expect(
    parseLatLng("https://www.google.com/maps/place/X/@18.1,73.1,17z/data=!3d18.52!4d73.85"),
  ).toEqual({ lat: 18.52, lng: 73.85 });
  expect(parseLatLng("https://www.google.com/maps/search/?api=1&query=18.52,73.85")).toEqual({
    lat: 18.52,
    lng: 73.85,
  });
  expect(parseLatLng("https://maps.app.goo.gl/abc")).toBeNull();
  expect(parseLatLng("95, 73")).toBeNull();
});
