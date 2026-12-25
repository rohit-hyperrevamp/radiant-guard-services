import { describe, expect, it } from "vitest";
import { DUTY_DECLINE_REASONS, DUTY_SHIFTS, dutyDatesLabel } from "./duty-assignments";
import { DUTY_CHOICES_HI, DUTY_WORDS, dutyChoice, dutyText, type DutyKey } from "./duty-words";
import { CANT_COME_REASONS, loginCelebration, logoutCelebration } from "./shift-start";
import { earlyLogoutWarning, formatHoursMinutes, logoutSummary } from "./workday";

const H = 3_600_000;
const HINDI = /[\u0900-\u097F]/;
const blanks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe("duty words", () => {
  it.each(Object.keys(DUTY_WORDS) as DutyKey[])("%s has its Hindi, with the same blanks", (key) => {
    const { en, hi } = DUTY_WORDS[key];
    expect(en.trim()).not.toBe("");
    expect(hi).toMatch(HINDI);
    expect(blanks(hi)).toEqual(blanks(en));
  });

  it("has Hindi for every reason and shift a person can pick", () => {
    for (const c of [...CANT_COME_REASONS, ...DUTY_DECLINE_REASONS, ...DUTY_SHIFTS.map((s) => s.label)])
      expect(DUTY_CHOICES_HI[c], c).toMatch(HINDI);
  });

  it("keeps the English wording as the default", () => {
    expect(dutyText("en", "startsInMinutes", { n: 10 })).toBe("Your duty starts in 10 min");
    expect(dutyChoice("en", "Other")).toBe("Other");
    expect(formatHoursMinutes(8 * H + 5 * 60_000)).toBe("8h 05m");
    expect(earlyLogoutWarning(6 * H, 8)!.description).toBe(
      "Work 2h 00m more to complete your 8-hour duty. If you end duty now, today will be marked HD (half day).",
    );
  });

  it("leaves a blank without a value in place", () => {
    expect(dutyText("en", "shiftComplete", { hours: 8 }).split("{worked}")).toHaveLength(2);
    expect(dutyText("hi", "shiftComplete", { hours: 8 }).split("{worked}")).toHaveLength(2);
  });

  it("changes only the words, never the day's result", () => {
    for (const hours of [2, 5, 8, 9.5, 12, 16]) {
      const { title: _t, line: _l, ...en } = logoutCelebration("A", hours * H, 8);
      const { title, line, ...hi } = logoutCelebration("A", hours * H, 8, "hi");
      expect(hi).toEqual(en);
      expect(title + line).toMatch(HINDI);
      expect(earlyLogoutWarning(hours * H, 8, "hi")?.code).toBe(earlyLogoutWarning(hours * H, 8)?.code);
    }
  });

  it("reads in Hindi throughout", () => {
    expect(formatHoursMinutes(8 * H + 5 * 60_000, "hi")).toBe("8 घं 05 मि");
    expect(loginCelebration("A", Date.parse("2026-12-16T08:58:00+05:30"), "hi").title).toBe("सुप्रभात, A!");
    expect(logoutSummary("A", 9 * H, H, "hi").description).toContain("ओवरटाइम");
    expect(dutyDatesLabel("2026-12-17", "2026-12-19", "hi")).toMatch(/3 दिन$/);
  });
});
