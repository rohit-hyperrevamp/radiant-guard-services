import { describe, expect, it, vi } from "vitest";
import { oneRead } from "./one-read";

describe("oneRead", () => {
  it("uses the single answer and never pages", async () => {
    const paged = vi.fn();
    const rpc = vi.fn().mockResolvedValue({ data: [{ a: 1 }], error: null });
    expect(await oneRead({ rpc }, "f", { x: 1 }, paged)).toEqual([{ a: 1 }]);
    expect(rpc).toHaveBeenCalledWith("f", { x: 1 });
    expect(paged).not.toHaveBeenCalled();
  });
  it("pages when the function is missing, fails or throws", async () => {
    const paged = vi.fn().mockResolvedValue([{ a: 2 }]);
    for (const rpc of [vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST202" } }), vi.fn().mockResolvedValue({ data: null, error: null }), vi.fn().mockRejectedValue(new Error("x"))])
      expect(await oneRead({ rpc }, "f", {}, paged)).toEqual([{ a: 2 }]);
    expect(paged).toHaveBeenCalledTimes(3);
  });
  it("an empty answer is an answer", async () => {
    const paged = vi.fn();
    expect(await oneRead({ rpc: vi.fn().mockResolvedValue({ data: [], error: null }) }, "f", {}, paged)).toEqual([]);
    expect(paged).not.toHaveBeenCalled();
  });
});
