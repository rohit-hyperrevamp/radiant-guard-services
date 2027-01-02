import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { keepPunch, readWaiting, sendWaiting, withWaiting, WAITING_ID, type WaitingPunch } from "./waiting-punch";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
const p = (kind: "in" | "out", at: number): WaitingPunch => ({ kind, at, lat: 18, lng: 73, accuracy: 9, photo: null, path: null, place: null, unitId: "u" });

describe("duty pressed without signal", () => {
  it("keeps the first press of each kind and shows the duty at once", () => {
    const s = memory();
    keepPunch("a", p("in", 1000), s); keepPunch("a", p("in", 9000), s); keepPunch("a", p("out", 5000), s);
    expect(readWaiting("a", s).map((x) => [x.kind, x.at])).toEqual([["in", 1000], ["out", 5000]]);
    const duty = withWaiting("a", null, readWaiting("a", s))!;
    expect([duty.id, Date.parse(duty.check_in_at!), Date.parse(duty.check_out_at!)]).toEqual([WAITING_ID, 1000, 5000]);
  });
  it("never changes a duty the server already has", () => {
    const have = { id: "x", check_in_at: new Date(500).toISOString(), check_out_at: null } as never;
    expect(withWaiting("a", have, [p("in", 1000)])).toBe(have);
  });
  it("sends in order, keeps everything without signal, and tells a clear refusal once", async () => {
    const s = memory();
    keepPunch("b", p("out", 5000), s); keepPunch("b", p("in", 1000), s);
    expect((await sendWaiting("b", async () => { throw new TypeError("Failed to fetch"); }, s)).sent).toEqual([]);
    expect(readWaiting("b", s)).toHaveLength(2);
    const order: string[] = [];
    await sendWaiting("b", async (x) => { order.push(x.kind); }, s);
    expect(order).toEqual(["in", "out"]);
    expect(readWaiting("b", s)).toEqual([]);
    keepPunch("b", p("in", 1000), s);
    const r = await sendWaiting("b", async () => { throw Object.assign(new Error("You are 900 m from Gate."), { code: "P0001" }); }, s);
    expect(r.refused?.why).toContain("900 m");
    expect(readWaiting("b", s)).toEqual([]);
  });
  it("sends once when two places ask at the same moment", async () => {
    const s = memory(); keepPunch("c", p("in", 1), s);
    const send = vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); });
    await Promise.all([sendWaiting("c", send, s), sendWaiting("c", send, s)]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
