import { describe, expect, it } from "vitest";
import {
  deriveRadarStatus,
  durationLabel,
  lastActivityAt,
  RADAR_IDLE_AFTER_MS,
} from "./radar-status";

const now = Date.parse("2026-12-12T08:00:00Z");
const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
const base = {
  isToday: true,
  checkInAt: iso(120),
  checkOutAt: null,
  lastSeenAt: iso(2),
  visits: [],
  travellingTo: null,
  now,
};

describe("deriveRadarStatus", () => {
  it("is Off duty when not logged in or logged out", () => {
    expect(deriveRadarStatus({ ...base, checkInAt: null, lastSeenAt: null }).key).toBe("off_duty");
    expect(deriveRadarStatus({ ...base, checkOutAt: iso(5) }).key).toBe("off_duty");
  });
  it("is On a visit while a visit is open", () => {
    const s = deriveRadarStatus({
      ...base,
      visits: [{ check_in_at: iso(20), check_out_at: null, siteName: "ICICI Andheri" }],
    });
    expect(s.key).toBe("on_visit");
    expect(s.detail).toContain("ICICI Andheri");
  });
  it("is Travelling with an open plan and no open visit", () => {
    const s = deriveRadarStatus({ ...base, travellingTo: "Knauf Bhiwandi" });
    expect(s.key).toBe("travelling");
    expect(s.detail).toContain("Knauf Bhiwandi");
  });
  it("prefers the open visit over a plan", () => {
    expect(
      deriveRadarStatus({
        ...base,
        travellingTo: "X",
        visits: [{ check_in_at: iso(5), check_out_at: null }],
      }).key,
    ).toBe("on_visit");
  });
  it("is Idle after an hour without any update, else Checked in", () => {
    expect(deriveRadarStatus(base).key).toBe("checked_in");
    const quiet = RADAR_IDLE_AFTER_MS / 60_000 + 5;
    expect(
      deriveRadarStatus({ ...base, checkInAt: iso(quiet + 30), lastSeenAt: iso(quiet) }).key,
    ).toBe("idle");
    // a recently finished visit counts as activity
    expect(
      deriveRadarStatus({
        ...base,
        checkInAt: iso(quiet + 30),
        lastSeenAt: null,
        visits: [{ check_in_at: iso(40), check_out_at: iso(10) }],
      }).key,
    ).toBe("checked_in");
  });
  it("shows past days as Off duty with the worked hours", () => {
    expect(deriveRadarStatus({ ...base, isToday: false, checkOutAt: iso(1) }).key).toBe("off_duty");
  });
});

describe("helpers", () => {
  it("lastActivityAt picks the latest moment", () => {
    expect(
      lastActivityAt({
        checkInAt: iso(100),
        lastSeenAt: iso(50),
        visits: [{ check_in_at: iso(30), check_out_at: iso(10) }],
      }),
    ).toBe(iso(10));
  });
  it("durationLabel formats minutes and hours", () => {
    expect(durationLabel(iso(45), iso(0), now)).toBe("45m");
    expect(durationLabel(iso(95), iso(0), now)).toBe("1h 35m");
  });
});
