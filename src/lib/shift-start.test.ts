import { describe, expect, it } from "vitest";
import { absenceToldText, loginCelebration, logoutCelebration, minutesToStart, shiftPhase } from "./shift-start";

// 2026-12-16 08:50 IST = 03:20 UTC
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return Date.UTC(2026, 11, 16, h, m) - 330 * 60_000;
};
const H = 3_600_000;

describe("shift start phase", () => {
  it("counts minutes to start", () => {
    expect(Math.round(minutesToStart(at("08:50"), "09:00"))).toBe(10);
    expect(Math.round(minutesToStart(at("09:20"), "09:00"))).toBe(-20);
  });
  it("soon within 15 minutes, now for 3 hours", () => {
    expect(shiftPhase(at("08:40"), "09:00")).toBe("idle");
    expect(shiftPhase(at("08:50"), "09:00")).toBe("soon");
    expect(shiftPhase(at("09:00"), "09:00")).toBe("now");
    expect(shiftPhase(at("11:59"), "09:00")).toBe("now");
    expect(shiftPhase(at("12:30"), "09:00")).toBe("idle");
    expect(shiftPhase(at("09:00"), null)).toBe("idle");
  });
});

describe("celebrations", () => {
  it("greets by time of day", () => {
    expect(loginCelebration("Ravi", at("08:58")).title).toBe("Good morning, Ravi!");
    expect(loginCelebration("", at("19:00")).icon).toBe("moon");
  });
  it("full shift = 1 duty, OT half shifts add 0.5", () => {
    expect(logoutCelebration("A", 8 * H, 8)).toMatchObject({ duties: 1, otDuties: 0, code: "P", celebrate: true });
    expect(logoutCelebration("A", 9.5 * H, 8)).toMatchObject({ duties: 1, otDuties: 0 });
    // The muster marks 0.5 OT from 2 h after an 8-hour duty: the screen must say the same.
    expect(logoutCelebration("A", 10 * H, 8)).toMatchObject({ duties: 1.5, otDuties: 0.5 });
    expect(logoutCelebration("A", 14 * H, 12)).toMatchObject({ duties: 1, otDuties: 0 });
    expect(logoutCelebration("A", 12 * H, 8)).toMatchObject({ duties: 1.5, otDuties: 0.5 });
    expect(logoutCelebration("A", 16 * H, 8).line).toMatch(/Double duty/);
  });
  it("short days do not celebrate", () => {
    expect(logoutCelebration("A", 5 * H, 8)).toMatchObject({ code: "HD", celebrate: false });
    expect(logoutCelebration("A", 2 * H, 8)).toMatchObject({ code: "A", celebrate: false });
  });
});

describe("can't come today", () => {
  it("names the people really told, and is honest when nobody was", () => {
    expect(absenceToldText(["Asha Test", "Ravi Test"])).toBe("Told: Asha Test, Ravi Test. They will call you.");
    expect(absenceToldText([])).toMatch(/nobody could be told/);
    expect(absenceToldText(null)).toMatch(/Sent to/);
    expect(absenceToldText(["Asha Test"], "hi")).toContain("Asha Test");
  });
});
