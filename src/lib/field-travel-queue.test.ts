import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { flushAllTravelQueues, flushTravelQueue, readQueue, writeQueue } from "@/lib/field-travel";

const store = new Map<string, string>();
const points = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ lat: 18 + i / 1000, lng: 74, accuracy: 10, at: 1_800_000_000_000 + i * 30_000 }));

beforeEach(() => {
  store.clear();
  rpc.mockReset();
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  // Object.keys(localStorage) lists the stored keys in browsers.
  vi.stubGlobal(
    "localStorage",
    new Proxy(ls, {
      ownKeys: () => [...store.keys()],
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    }),
  );
});

describe("travel points waiting on the phone", () => {
  it("sends a long offline stretch in parts the server accepts", async () => {
    rpc.mockResolvedValue({ data: { status: "active", km: 1, points: 1 }, error: null });
    writeQueue("t1", points(950));
    expect(await flushTravelQueue("t1")).toBe("active");
    expect(rpc.mock.calls.map((c) => (c[1] as { _points: unknown[] })._points.length)).toEqual([400, 400, 150]);
    expect(readQueue("t1")).toEqual([]);
  });

  it("keeps the points when sending fails and never blocks ending duty", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    writeQueue("t1", points(3));
    await flushAllTravelQueues();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(readQueue("t1")).toHaveLength(3);
  });
});
