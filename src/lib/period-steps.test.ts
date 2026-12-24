import { describe, expect, it } from "vitest";
import { periodSteps } from "./period-steps";
import type { PeriodStatus } from "./period-status";

const st = (p: Partial<PeriodStatus>): PeriodStatus => ({ unitId: "u", attendance: "none", handedOff: false, payroll: "open", invoice: "open", runId: null, ...p });
const states = (p: Partial<PeriodStatus>, pay: "none" | "unpaid" | "part" | "paid" = "none") => periodSteps(st(p), pay).map((x) => x.state).join(",");

describe("period-steps", () => {
  it("nothing starts before attendance is approved", () => {
    expect(states({})).toBe("now,wait,wait,wait");
    expect(states({ attendance: "submitted" })).toBe("now,wait,wait,wait");
    expect(periodSteps(undefined, "none")[0].note).toBe("To be marked");
  });
  it("approval opens payroll and invoice together", () => {
    expect(states({ attendance: "approved", payroll: "ready", invoice: "ready" })).toBe("done,now,now,wait");
  });
  it("payment turns done only when fully paid", () => {
    const done = { attendance: "approved", payroll: "processed", invoice: "processed" } as const;
    expect(states(done, "unpaid")).toBe("done,done,done,now");
    expect(states(done, "part")).toBe("done,done,done,now");
    expect(states(done, "paid")).toBe("done,done,done,done");
  });
});
