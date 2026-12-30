import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { markPresenceOpened, overtimeStretchMinutes, takePresenceOpened,
  DEFAULT_PRESENCE_SETTINGS,
  minutesUntilMissed,
  pickPresenceCheckTimes,
  presenceSettingsError,
  PRESENCE_SLOT_MARGIN,
} from "./presence-check-schedule";

const MIN = 60_000;
const HOUR = 60 * MIN;
const start = Date.UTC(2026, 11, 12, 3, 30); // 09:00 IST log in

/** Small deterministic PRNG so failures are reproducible. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("presence check random times", () => {
  it("stays inside the shift, away from log in / log out, sorted and spread for every count", () => {
    for (const hours of [8, 12]) {
      for (const count of [1, 2, 3]) {
        for (let seed = 1; seed <= 300; seed += 1) {
          const end = start + hours * HOUR;
          const gap = 60;
          const times = pickPresenceCheckTimes(start, end, count, gap, seeded(seed * 7 + count));
          expect(times).toHaveLength(count);
          const slot = (end - start - 2 * gap * MIN) / count;
          times.forEach((t, i) => {
            expect(t).toBeGreaterThanOrEqual(start + gap * MIN);
            expect(t).toBeLessThanOrEqual(end - gap * MIN);
            if (i > 0)
              expect(t - times[i - 1]).toBeGreaterThanOrEqual(slot * 2 * PRESENCE_SLOT_MARGIN - 1);
          });
        }
      }
    }
  });

  it("keeps the gap even at the extreme random values", () => {
    const end = start + 8 * HOUR;
    const low = pickPresenceCheckTimes(start, end, 3, 60, () => 0);
    const high = pickPresenceCheckTimes(start, end, 3, 60, () => 1);
    // 6h usable → 2h slots, 18 min margin: first check no earlier than 1h18m after log in.
    expect(low[0]).toBe(start + 60 * MIN + 18 * MIN);
    expect(high[2]).toBe(end - 60 * MIN - 18 * MIN);
    // Neighbouring checks at opposite slot edges are still 54 minutes apart (3h slots).
    const mixed = pickPresenceCheckTimes(
      start,
      end,
      2,
      60,
      (() => {
        let k = 0;
        return () => (k++ === 0 ? 1 : 0);
      })(),
    );
    expect(mixed[1] - mixed[0]).toBeCloseTo(2 * 0.15 * 3 * HOUR, 3);
  });

  it("differs between guards and days (random, not fixed)", () => {
    const end = start + 8 * HOUR;
    const a = pickPresenceCheckTimes(start, end, 2, 60, seeded(1));
    const b = pickPresenceCheckTimes(start, end, 2, 60, seeded(2));
    expect(a).not.toEqual(b);
  });

  it("returns nothing for zero checks or a shift too short for the gaps", () => {
    expect(pickPresenceCheckTimes(start, start + 8 * HOUR, 0, 60)).toEqual([]);
    expect(pickPresenceCheckTimes(start, start + 2 * HOUR, 2, 60)).toEqual([]);
    expect(pickPresenceCheckTimes(start, start + 2 * HOUR, 1, 59)).toHaveLength(1);
  });

  it("matches the database picker's constants", () => {
    const sql = readFileSync(
      "db/prod-migrations/20261212232000_presence_checks_geofence_logout.sql",
      "utf8",
    );
    expect(sql).toContain(`_m := _slot * ${PRESENCE_SLOT_MARGIN};`);
    expect(sql).toContain("IF _hi - _lo < 60 * _count THEN");
  });
});

describe("presence check settings", () => {
  it("defaults to 2 checks, 15 min to answer, reminders every 15 min, switched off", () => {
    expect(DEFAULT_PRESENCE_SETTINGS).toMatchObject({
      enabled: false,
      checks_per_shift: 2,
      response_window_minutes: 15,
      reminder_interval_minutes: 15,
    });
    expect(minutesUntilMissed(DEFAULT_PRESENCE_SETTINGS)).toBe(45);
    expect(presenceSettingsError(DEFAULT_PRESENCE_SETTINGS)).toBeNull();
  });

  it("rejects values outside the table limits", () => {
    expect(presenceSettingsError({ ...DEFAULT_PRESENCE_SETTINGS, checks_per_shift: 7 })).toMatch(
      /0 to 6/,
    );
    expect(
      presenceSettingsError({ ...DEFAULT_PRESENCE_SETTINGS, response_window_minutes: 2 }),
    ).toMatch(/5 to 120/);
  });
});

describe("overtime pace and opened alerts", () => {
  it("keeps the pace of the duty, between 1 and 3 hours", () => {
    expect(overtimeStretchMinutes(8, 4)).toBe(120);
    expect(overtimeStretchMinutes(12, 3)).toBe(180);
    expect(overtimeStretchMinutes(8, 6)).toBe(80);
    expect(overtimeStretchMinutes(4, 6)).toBe(60);
    expect(overtimeStretchMinutes(8, 0)).toBe(0);
  });
  it("opens the camera once, only for the check that was tapped", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    expect(markPresenceOpened("/admin/tasks")).toBe(false);
    expect(markPresenceOpened(`/admin/dashboard?presence=${id}`)).toBe(true);
    expect(takePresenceOpened("other")).toBe(false);
    expect(takePresenceOpened(id)).toBe(true);
    expect(takePresenceOpened(id)).toBe(false);
  });
});
