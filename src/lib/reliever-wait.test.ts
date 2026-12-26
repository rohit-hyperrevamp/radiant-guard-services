import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { relieverStage, waitedMs } from "./reliever-wait";

const end = "2026-12-26T14:30:00Z";
const at = (min: number) => Date.parse(end) + min * 60_000;
const w = { duty_end: end, asked_at: null, came_at: null, told: null };

describe("reliever wait", () => {
  it("offers the button only from 15 minutes before the duty ends", () => {
    expect(relieverStage(null, at(0))).toBeNull();
    expect(relieverStage(w, at(-16))).toBeNull();
    expect(relieverStage(w, at(-15))).toBe("ask");
    expect(relieverStage(w, at(90))).toBe("ask");
  });
  it("shows the wait once told, and goes away when the reliever comes", () => {
    expect(relieverStage({ ...w, asked_at: end }, at(5))).toBe("waiting");
    expect(relieverStage({ ...w, asked_at: end, came_at: end }, at(5))).toBeNull();
  });
  it("counts only time after the duty", () => {
    expect(waitedMs(end, null, at(-10))).toBe(0);
    expect(waitedMs(end, new Date(at(45)).toISOString(), at(300))).toBe(45 * 60_000);
  });
});
