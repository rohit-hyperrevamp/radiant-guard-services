import { describe, expect, it } from "vitest";
import { hiringSides, nextHiringStep } from "./recruitment";

const access = (on: string[]) => (_m: string, s: string) => on.includes(s);

describe("sides of hiring", () => {
  it("limits a person to the side that is switched on", () => {
    expect(hiringSides(access(["staff_hiring"]))).toEqual(["non_billable"]);
    expect(hiringSides(access(["field_hiring"]))).toEqual(["billable"]);
  });
  it("gives both sides when neither or both are switched on", () => {
    expect(hiringSides(access([]))).toEqual(["billable", "non_billable"]);
    expect(hiringSides(access(["staff_hiring", "field_hiring"]))).toEqual(["billable", "non_billable"]);
  });
});

describe("next hiring step", () => {
  const at = (stage: string, cleared = 0, details = {}) => ({ stage, rounds_cleared: cleared, total_rounds: 2, employee_details: details }) as Parameters<typeof nextHiringStep>[0];
  it("names the one thing to do now", () => {
    expect(nextHiringStep(at("new"), false)).toBe("Schedule round 1 of 2.");
    expect(nextHiringStep(at("round_2", 1), true)).toBe("Give the result of round 2.");
    expect(nextHiringStep(at("hr_approved", 2), false)).toBe("Fill the employee details.");
    expect(nextHiringStep(at("pending_onboarding", 2), false)).toBe("Offer sent. Waiting for approval.");
    expect(nextHiringStep(at("onboarded", 2), false)).toMatch(/^Done/);
  });
});
