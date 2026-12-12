import { describe, expect, it } from "vitest";
import {
  computeTrackKm,
  haversineM,
  shouldRecordPoint,
  travelClaimAmount,
  type TravelPoint,
} from "./travel-distance";

const T0 = Date.UTC(2026, 11, 12, 4, 0, 0);
// ~0.009° latitude ≈ 1 km.
const pt = (lat: number, lng: number, sec: number, accuracy: number | null = 10): TravelPoint => ({
  lat,
  lng,
  accuracy,
  at: T0 + sec * 1000,
});

describe("haversineM", () => {
  it("measures known distances", () => {
    expect(haversineM({ lat: 0, lng: 0 }, { lat: 0, lng: 0 })).toBe(0);
    // One degree of latitude ≈ 111.19 km on the 6371 km sphere.
    expect(haversineM({ lat: 19, lng: 72.8 }, { lat: 20, lng: 72.8 })).toBeCloseTo(111195, -1);
    // Mumbai CST → Pune station ≈ 120 km straight line.
    const d = haversineM({ lat: 18.9398, lng: 72.8355 }, { lat: 18.5286, lng: 73.8743 });
    expect(d / 1000).toBeGreaterThan(115);
    expect(d / 1000).toBeLessThan(125);
  });
});

describe("computeTrackKm", () => {
  it("adds up a steady ride", () => {
    // 5 steps of ~1 km, one minute apart (60 km/h).
    const pts = [0, 1, 2, 3, 4, 5].map((i) => pt(19 + i * 0.009, 72.8, i * 60));
    const { km } = computeTrackKm(pts);
    expect(km).toBeGreaterThan(4.95);
    expect(km).toBeLessThan(5.05);
  });

  it("ignores standing-still jitter", () => {
    // 20 fixes wobbling ~10 m around one spot over 20 minutes.
    const pts = Array.from({ length: 20 }, (_, i) =>
      pt(19 + (i % 2) * 0.00009, 72.8 + (i % 3) * 0.00005, i * 60),
    );
    expect(computeTrackKm(pts).km).toBe(0);
  });

  it("drops fixes with poor or missing accuracy", () => {
    const pts = [
      pt(19, 72.8, 0),
      pt(19.5, 72.8, 60, 500),
      pt(19.4, 72.8, 90, null),
      pt(19.009, 72.8, 120),
    ];
    const { km } = computeTrackKm(pts);
    expect(km).toBeGreaterThan(0.95);
    expect(km).toBeLessThan(1.05);
  });

  it("drops an impossible jump and keeps the real path", () => {
    // 1 km, then a 50 km spike 30 s later, then back on route.
    const pts = [
      pt(19, 72.8, 0),
      pt(19.009, 72.8, 60),
      pt(19.459, 72.8, 90),
      pt(19.018, 72.8, 120),
    ];
    const { km } = computeTrackKm(pts);
    expect(km).toBeGreaterThan(1.95);
    expect(km).toBeLessThan(2.05);
  });

  it("re-anchors after repeated jumps when the first fix was wrong", () => {
    // Bad first fix 30 km away, then a consistent real path.
    const real = [0, 1, 2, 3, 4, 5].map((i) => pt(19 + i * 0.009, 72.8, 10 + i * 60));
    const { km } = computeTrackKm([pt(19.3, 72.8, 0), ...real]);
    // First three real fixes reset the anchor; the remaining ~2 km count.
    expect(km).toBeGreaterThan(1.9);
    expect(km).toBeLessThan(3.1);
  });

  it("sorts by time and ignores duplicate timestamps", () => {
    const pts = [pt(19.009, 72.8, 60), pt(19, 72.8, 0), pt(19.009, 72.8, 60)];
    const { km } = computeTrackKm(pts);
    expect(km).toBeGreaterThan(0.95);
    expect(km).toBeLessThan(1.05);
  });
});

describe("shouldRecordPoint", () => {
  it("throttles by time and distance", () => {
    const a = pt(19, 72.8, 0);
    expect(shouldRecordPoint(null, a)).toBe(true);
    expect(shouldRecordPoint(a, pt(19.009, 72.8, 10))).toBe(false); // too soon
    expect(shouldRecordPoint(a, pt(19.0001, 72.8, 40))).toBe(false); // 11 m, under a minute
    expect(shouldRecordPoint(a, pt(19.001, 72.8, 40))).toBe(true); // ~110 m after 40 s
    expect(shouldRecordPoint(a, pt(19, 72.8, 61))).toBe(true); // a minute passed
    expect(shouldRecordPoint(a, pt(19.01, 72.8, 61, 150))).toBe(false); // poor fix
  });
});

describe("travelClaimAmount", () => {
  it("multiplies km by the vehicle rate", () => {
    expect(travelClaimAmount({ bike: 23.456, car: 10 }, { bike: 3.5, car: 9 })).toBe(
      Math.round(23.46 * 3.5 * 100) / 100 + 90,
    );
  });
  it("is blank when a used vehicle type has no rate", () => {
    expect(travelClaimAmount({ bike: 12, car: 0 }, { bike: null, car: 9 })).toBeNull();
    expect(travelClaimAmount({ bike: 12 }, {})).toBeNull();
    expect(travelClaimAmount({ bike: 0 }, {})).toBe(0);
  });
});
