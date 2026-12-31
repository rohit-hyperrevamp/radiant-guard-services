import { describe, expect, it } from "vitest";
import { flexAsk, flexOvertimeMs, flexWorkedMs, type FlexDuty } from "./flex-duty";

const at = (t: string) => `2026-12-31T${t}:00+05:30`;
const ms = (t: string) => new Date(at(t)).getTime();
const H = 3_600_000;
const day: FlexDuty = {
  punch_id: "p", tracked: true, can_start_again: false, on_duty: true, done_ms: 4 * H, part_start: at("17:00"), regular_end_at: at("21:00"),
  ot_from: null, ot_confirmed_at: null, ask_due_at: at("21:00"), ot_ms: 0, closed_reason: null,
  parts: [{ start: at("01:00"), end: at("05:00") }, { start: at("17:00"), end: null }],
};
describe("flexible duty", () => {
  it("adds the parts of a day together", () => expect(flexWorkedMs(day, ms("19:00"))).toBe(6 * H));
  it("shows no overtime before Continue", () => expect(flexOvertimeMs(day, ms("22:00"))).toBe(0));
  it("counts overtime from the regular end after Continue", () => expect(flexOvertimeMs({ ...day, ot_from: at("21:00") }, ms("22:30"))).toBe(1.5 * H));
  it("does not count the break between two parts", () => {
    const f = { ...day, ot_from: at("10:00"), parts: [{ start: at("01:00"), end: at("11:00") }, { start: at("20:00"), end: null }] };
    expect(flexOvertimeMs(f, ms("21:00"))).toBe(2 * H);
  });
  it("asks at the end, with a new ring every 15 minutes, 4 in all", () => {
    expect(flexAsk(day, ms("20:59"))).toBeNull();
    const ids = ["21:00", "21:14", "21:15", "21:30", "21:45", "22:10"].map((t) => flexAsk(day, ms(t))!.id);
    expect(new Set(ids).size).toBe(4);
    expect(flexAsk({ ...day, ot_from: at("21:00"), ask_due_at: at("22:00") }, ms("22:01"))?.kind).toBe("overtime");
  });
  it("never asks someone off duty or on an old-style day", () => {
    expect(flexAsk({ ...day, on_duty: false }, ms("22:00"))).toBeNull();
    expect(flexAsk({ ...day, tracked: false }, ms("22:00"))).toBeNull();
    expect(flexAsk(null, ms("22:00"))).toBeNull();
  });
});
