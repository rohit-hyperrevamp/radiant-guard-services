import { describe, expect, it } from "vitest";
import { proofSummary, proofVerdict, type DayProof } from "./day-proofs";

const p = (o: Partial<DayProof>): DayProof => ({
  kind: "start",
  id: "1",
  at: "2026-12-27T03:30:00Z",
  bucket: "b",
  photo: null,
  signature: null,
  place: null,
  lat: 1,
  lng: 1,
  accuracy: 10,
  site: "S",
  site_code: null,
  via_network: false,
  face: null,
  status: null,
  distance_m: 0,
  radius_m: 300,
  visit: null,
  ...o,
});

describe("day proofs", () => {
  it("compares with the site's own distance", () => {
    expect(proofVerdict(p({ distance_m: 305 })).tone).toBe("ok"); // within GPS error
    expect(proofVerdict(p({ distance_m: 400 })).tone).toBe("warn");
    expect(proofVerdict(p({ distance_m: 400, radius_m: 500 })).tone).toBe("ok");
  });
  it("a claimed bad GPS never stretches the limit beyond 150 m", () => {
    expect(proofVerdict(p({ distance_m: 460, accuracy: 9000 })).tone).toBe("warn");
  });
  it("a presence check keeps the server's own answer", () => {
    expect(proofVerdict(p({ kind: "check", status: "outside", distance_m: 305 })).tone).toBe(
      "warn",
    );
    expect(proofVerdict(p({ kind: "check", status: "missed" })).text).toBe("Not answered");
  });
  it("office network and unpinned sites are said plainly", () => {
    expect(proofVerdict(p({ via_network: true, lat: null })).text).toBe("On the office network");
    expect(proofVerdict(p({ site: null, distance_m: null })).text).toBe("May work from anywhere");
    expect(proofVerdict(p({ distance_m: null })).text).toBe("Site has no saved location");
  });
  it("sums the day in one line", () => {
    expect(
      proofSummary([
        p({}),
        p({ kind: "check", status: "passed" }),
        p({ kind: "check", status: "missed" }),
        p({ kind: "end" }),
      ]),
    ).toBe("Duty started · 1 of 2 presence checks passed · Duty ended");
  });
});
