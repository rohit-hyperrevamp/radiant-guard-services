import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { accessState, addDays, lastDay, temporaryRequest } from "./temporary-access";

describe("temporary guard days", () => {
  it("counts the first day", () => {
    expect(lastDay("2026-12-30", 1)).toBe("2026-12-30");
    expect(lastDay("2026-12-30", 3)).toBe("2027-01-01");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });
  it("says where the app access stands", () => {
    const a = { starts_on: "2026-12-30", ends_on: "2027-01-01", stopped_at: null };
    expect(accessState(a, "2026-12-29").state).toBe("upcoming");
    expect(accessState(a, "2026-12-30")).toEqual({ state: "on", daysLeft: 3 });
    expect(accessState(a, "2027-01-01")).toEqual({ state: "on", daysLeft: 1 });
    expect(accessState(a, "2027-01-02").state).toBe("over");
    expect(accessState({ ...a, stopped_at: "x" }, "2026-12-30").state).toBe("stopped");
    expect(accessState(null, "2026-12-30").state).toBe("none");
  });
  it("knows a request from a person who already has an ID", () => {
    const d = { hire_kind: "temporary", temporary: { days: 3, starts_on: "2026-12-30", ends_on: "2027-01-01" } };
    expect(temporaryRequest({ employee_code: "", onboarding_details: d })).toEqual({ days: 3, startsOn: "2026-12-30", endsOn: "2027-01-01" });
    expect(temporaryRequest({ employee_code: "TEMP001", onboarding_details: d })).toBeNull();
    expect(temporaryRequest({ employee_code: null, onboarding_details: { hire_kind: "regular" } })).toBeNull();
    expect(temporaryRequest({ employee_code: null, onboarding_details: null })).toBeNull();
  });
});
