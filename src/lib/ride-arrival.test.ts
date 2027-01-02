import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { arrival, standing, type Standing } from "./ride-arrival";

const at = (lat: number, min: number, accuracy = 10) => ({ lat, lng: 73.8, accuracy, at: min * 60_000 });
describe("the driver has reached", () => {
  const site = { lat: 18.5, lng: 73.8, radius_m: 600 };
  it("says so within 600 m and the weak GPS margin, and shows the distance before that", () => {
    expect(arrival(site, at(18.505, 0), null).near).toBe(true); // 556 m
    expect(arrival(site, at(18.5058, 0), null).near).toBe(true); // 645 m, 50 m margin
    const far = arrival(site, at(18.52, 0), null);
    expect([far.near, Math.round(far.metres! / 100)]).toEqual([false, 22]);
    expect(arrival(site, null, null)).toEqual({ near: false, metres: null });
  });
  it("without a mapped place: after driving, standing 4 minutes; not at a signal, not before leaving", () => {
    const words = { lat: null, lng: null, radius_m: 600 };
    let s: Standing | null = null;
    for (const p of [at(18.5, 0), at(18.5, 10)]) s = standing(s, p);
    expect(arrival(words, at(18.5, 10), s).near).toBe(false);
    for (const p of [at(18.505, 11), at(18.51, 12), at(18.5102, 13)]) s = standing(s, p);
    expect(arrival(words, at(18.5102, 13), s).near).toBe(false);
    expect(arrival(words, at(18.5102, 16), s).near).toBe(true);
  });
});
