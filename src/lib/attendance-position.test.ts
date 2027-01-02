import { afterEach, describe, expect, it, vi } from "vitest";
import { attendancePositionStatus, freshBrowserPosition, placeMargin } from "./attendance-position";

afterEach(() => vi.useRealTimers());

describe("HO attendance position", () => {
  it("adds 50 to 150 m for weak GPS and never lets a coarse fix pass from 1.42 km", () => {
    expect(attendancePositionStatus(300, 11, 300)).toBe("within");
    expect(attendancePositionStatus(350, 5, 300)).toBe("within");
    expect(attendancePositionStatus(351, 5, 300)).toBe("outside");
    expect(attendancePositionStatus(420, 120, 300)).toBe("within");
    expect(attendancePositionStatus(451, 5000, 300)).toBe("uncertain");
    expect([null, -5, 20, 90, 400, NaN].map(placeMargin)).toEqual([50, 50, 50, 90, 150, 50]);
    expect(attendancePositionStatus(1420, 2000, 300)).toBe("uncertain");
    expect(attendancePositionStatus(1420, 188617.4, 300)).toBe("uncertain");
    expect(attendancePositionStatus(1420, 11, 300)).toBe("outside");
  });
  it("waits for a precise fresh reading instead of accepting the first coarse reading", async () => {
    vi.useFakeTimers();
    let success: PositionCallback | undefined;
    const clearWatch = vi.fn();
    const watchPosition = vi.fn((callback: PositionCallback) => { success = callback; return 7; });
    const geo = { watchPosition, clearWatch } as unknown as Geolocation;
    const result = freshBrowserPosition(geo);
    const fix = (accuracy: number, timestamp = Date.now()) => ({ timestamp, coords: { latitude: 18.4673107, longitude: 73.901964, accuracy } }) as GeolocationPosition;
    success?.(fix(11, Date.now() - 30_000)); // Cached fix is ignored.
    success?.(fix(2000));
    expect(clearWatch).not.toHaveBeenCalled();
    success?.(fix(11.12));
    expect((await result).coords.accuracy).toBe(11.12);
    expect(watchPosition.mock.calls[0]?.[0]).toBeTypeOf("function");
    expect(watchPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 });
    expect(clearWatch).toHaveBeenCalledWith(7);
  });
  it("returns the best measured fix at the deadline and stops watching", async () => {
    vi.useFakeTimers();
    let success: PositionCallback | undefined;
    const clearWatch = vi.fn();
    const geo = { watchPosition: (callback: PositionCallback) => { success = callback; return 8; }, clearWatch } as unknown as Geolocation;
    const result = freshBrowserPosition(geo);
    for (const accuracy of [2000, 500, 1800]) success?.({ timestamp: Date.now(), coords: { latitude: 18.46, longitude: 73.90, accuracy } } as GeolocationPosition);
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await result).coords.accuracy).toBe(500);
    expect(clearWatch).toHaveBeenCalledWith(8);
  });
  it("uses the phone's own precise reading of the last 20 seconds when it stands still, and nothing older or coarser", async () => {
    vi.useFakeTimers();
    const run = async (age: number, accuracy: number) => {
      const clearWatch = vi.fn();
      const getCurrentPosition = vi.fn((ok: PositionCallback) =>
        ok({ timestamp: Date.now() - age, coords: { latitude: 18.46, longitude: 73.9, accuracy } } as GeolocationPosition));
      const geo = { watchPosition: () => 9, clearWatch, getCurrentPosition } as unknown as Geolocation;
      const got = freshBrowserPosition(geo).then((p) => p.coords.accuracy, () => "refused");
      await vi.advanceTimersByTimeAsync(2_900);
      expect(getCurrentPosition).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      const early = clearWatch.mock.calls.length > 0;
      await vi.advanceTimersByTimeAsync(12_000);
      return [early, await got];
    };
    expect(await run(10_000, 12)).toEqual([true, 12]);
    expect(await run(25_000, 12)).toEqual([false, "refused"]);
    expect(await run(10_000, 900)).toEqual([false, "refused"]);
  });
});