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
    const duty = withWaiting("a", null, readWaiting("a", s), 6000)!;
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
  const H = 3_600_000, D1 = Date.parse("2027-01-04T08:00:00+05:30"), D2 = D1 + 24 * H;
  const end = (at: number, duty: string | null): WaitingPunch => ({ ...p("out", at), duty });
  it("two days without signal: the second day starts and ends, and nothing is dropped", () => {
    const s = memory();
    keepPunch("d", p("in", D1), s); keepPunch("d", end(D1 + 9 * H, null), s);
    expect(withWaiting("d", null, readWaiting("d", s), D1 + 10 * H)?.check_out_at).toBeTruthy();
    expect(withWaiting("d", null, readWaiting("d", s), D2)).toBeNull(); // Start is offered again
    keepPunch("d", p("in", D2), s);
    expect(Date.parse(withWaiting("d", null, readWaiting("d", s), D2 + H)!.check_in_at!)).toBe(D2);
    keepPunch("d", end(D2 + 9 * H, null), s);
    expect(readWaiting("d", s)).toHaveLength(4);
  });
  it("yesterday's duty still in memory with its end waiting does not block today", () => {
    const have = { id: "x", check_in_at: new Date(D1).toISOString(), check_out_at: null } as never;
    expect(withWaiting("d", have, [end(D1 + 9 * H, "x")], D1 + 10 * H)?.check_out_at).toBeTruthy();
    expect(withWaiting("d", have, [end(D1 + 9 * H, "x")], D2)).toBeNull();
  });
  it("a refused start takes its own end along, never another day's", async () => {
    const s = memory();
    keepPunch("e", p("in", D1), s); keepPunch("e", end(D1 + 9 * H, null), s); keepPunch("e", p("in", D2), s);
    const sent: number[] = [];
    const send = async (x: WaitingPunch) => { sent.push(x.at); throw Object.assign(new Error("End your OT duty first"), { code: "P0001" }); };
    expect((await sendWaiting("e", send, s)).refused?.punch.at).toBe(D1);
    expect(sent).toEqual([D1]);
    expect(readWaiting("e", s).map((x) => x.at)).toEqual([D2]);
  });
  it("the end goes to the duty its start became", async () => {
    const s = memory(), now = Date.now();
    keepPunch("f", p("in", now - 2 * H), s); keepPunch("f", end(now, null), s);
    const duties: unknown[] = [];
    await sendWaiting("f", async (x) => { duties.push(x.kind, x.duty); return "duty-1"; }, s);
    expect(duties).toEqual(["in", undefined, "out", "duty-1"]);
  });
  it("an open client visit keeps the end and says so once", async () => {
    const s = memory(), now = Date.now(); keepPunch("g", end(now, "x"), s);
    const no = async () => { throw Object.assign(new Error("Finish your open client visit first, then end duty."), { code: "P0001" }); };
    expect((await sendWaiting("g", no, s)).refused).toBeTruthy();
    expect((await sendWaiting("g", no, s)).refused).toBeNull();
    expect(readWaiting("g", s)).toHaveLength(1);
  });
  it("another person signed in, or the server busy: it stays; older than 16 hours it is told", async () => {
    const s = memory(), no = async () => { throw Object.assign(new Error("This duty belongs to another person."), { code: "55000" }); };
    keepPunch("h", end(Date.now(), "x"), s); await sendWaiting("h", no, s);
    expect(readWaiting("h", s)).toHaveLength(1);
    keepPunch("i", end(D1 - 400 * 24 * H, "x"), s);
    expect((await sendWaiting("i", no, s)).refused).toBeTruthy();
  });
});
