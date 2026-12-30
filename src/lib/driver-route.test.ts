import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { keepRoutePoint, readRoute, ROUTE_BATCH, ROUTE_MAX_KEPT, routeKm, sendRoute } from "./driver-route";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const p = (n: number) => ({ lat: 18.5 + n / 1000, lng: 73.8, accuracy: 10, at: new Date(1e12 + n * 1000).toISOString() });

describe("driver route kept on the phone", () => {
  it("keeps points while there is no network and sends them all later", async () => {
    const s = store();
    for (let i = 0; i < ROUTE_BATCH + 5; i++) keepRoutePoint("d", p(i), s);
    await expect(sendRoute("d", () => Promise.reject(new Error("offline")), s)).rejects.toThrow();
    expect(readRoute("d", s)).toHaveLength(ROUTE_BATCH + 5);
    const sizes: number[] = [];
    await sendRoute("d", async (b) => void sizes.push(b.length), s);
    expect(sizes).toEqual([ROUTE_BATCH, 5]);
    expect(readRoute("d", s)).toEqual([]);
  });
  it("a point added while sending is not lost", async () => {
    const s = store();
    keepRoutePoint("d", p(1), s);
    let calls = 0;
    await sendRoute("d", async () => { if (!calls++) keepRoutePoint("d", p(2), s); }, s);
    expect(calls).toBe(2);
  });
  it("one phone, two drivers: routes stay apart, and storage has a limit", () => {
    const s = store();
    keepRoutePoint("a", p(1), s);
    expect(readRoute("b", s)).toEqual([]);
    s.setItem("radiant.driver-route.a", JSON.stringify(Array.from({ length: ROUTE_MAX_KEPT }, (_, i) => p(i))));
    keepRoutePoint("a", p(9999), s);
    expect(readRoute("a", s)).toHaveLength(ROUTE_MAX_KEPT);
    expect(readRoute("a", s).at(-1)).toEqual(p(9999));
  });
  it("adds up the distance", () => {
    expect(routeKm([])).toBe(0);
    expect(routeKm([p(0), p(1), p(2)])).toBeCloseTo(0.2224, 3);
  });
});
