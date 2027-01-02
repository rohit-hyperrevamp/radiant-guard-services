import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanTrack, rawLines, snapTrack, splitTrack, wayBetween, type TrackPoint } from "./track-line";
import { along } from "./map-glide";

const T = Date.parse("2027-01-02T04:30:00Z");
const pt = (n: number, lat: number, lng: number): TrackPoint => ({ lat, lng, at: T + n * 30_000 });
const drive = Array.from({ length: 10 }, (_, i) => pt(i, 18.5 + i * 0.002, 73.8)); // 222 m every 30 s
afterEach(() => vi.unstubAllGlobals());

describe("clean way", () => {
  it("drops one impossible reading and standing-still wander", () => {
    const bad = [...drive.slice(0, 5), pt(4.5, 19.4, 74.9), ...drive.slice(5), pt(10, 18.51805, 73.80005)];
    expect(cleanTrack(bad).map((p) => p.lat)).toEqual(drive.map((p) => p.lat));
  });
  it("cuts where the phone was silent and draws no straight line across", () => {
    const later = Array.from({ length: 4 }, (_, i) => pt(100 + i, 18.7 + i * 0.002, 73.9));
    expect(splitTrack(cleanTrack([...drive, ...later]))).toHaveLength(2);
    expect(rawLines([...drive, ...later])).toHaveLength(2);
  });
});

describe("on the road", () => {
  const answer = (j: unknown) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => j })));
  const geometry = { coordinates: [[73.8, 18.5], [73.801, 18.51], [73.8, 18.518]] };
  it("uses the road when it is about as long as the recorded way", async () => {
    answer({ matchings: [{ distance: 2100, geometry }], tracepoints: drive.map(() => ({})) });
    expect(await snapTrack(drive)).toEqual([{ kind: "road", coords: [[18.5, 73.8], [18.51, 73.801], [18.518, 73.8]] }]);
  });
  it("keeps the recorded way when the road answer is a long detour or the service is down", async () => {
    answer({ matchings: [{ distance: 9000, geometry }], tracepoints: drive.map(() => ({})) });
    const other = drive.map((p) => ({ ...p, lng: 73.81 }));
    expect((await snapTrack(other)).map((l) => l.kind)).toEqual(["raw"]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const far = Array.from({ length: 4 }, (_, i) => pt(100 + i, 18.9 + i * 0.002, 73.82));
    expect((await snapTrack([...other.map((p) => ({ ...p, lng: 73.82 })), ...far])).map((l) => l.kind)).toEqual(["raw", "raw"]);
  });
});

describe("moving marker", () => {
  const lines = [{ kind: "road" as const, coords: [[18.5, 73.8], [18.5, 73.81], [18.51, 73.81]] as [number, number][] }];
  it("follows the road between two places, and only forward", () => {
    expect(wayBetween(lines, [18.5, 73.8], [18.51, 73.81])).toHaveLength(5);
    expect(wayBetween(lines, [18.51, 73.81], [18.5, 73.8])).toBeUndefined();
    expect(wayBetween(lines, [19, 74], [18.51, 73.81])).toBeUndefined();
  });
  it("is halfway along the way at half time", () => {
    expect(along([[0, 0], [0, 1], [0, 2]], 0.5)[1]).toBeCloseTo(1);
    expect(along([[1, 1], [1, 1]], 0.5)).toEqual([1, 1]);
  });
});
