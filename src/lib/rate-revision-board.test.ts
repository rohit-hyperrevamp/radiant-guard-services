import { describe, expect, it } from "vitest";
import { revisionStage } from "./rate-revision-board";
import { summariseArrears } from "./rate-revision-backdate";
import { paymentStatus } from "./invoice-payments";

describe("revisionStage", () => {
  it("puts the rep's own next step first", () => {
    expect(revisionStage("drafting", true)).toEqual({ label: "Enter the revised rates", action: "Revise rates", tone: "you" });
    expect(revisionStage("accepted", true).action).toBe("Send to leadership");
  });
  it("shows others' revisions as waiting with a plain Open", () => {
    expect(revisionStage("drafting", false)).toEqual({ label: "Enter the revised rates", action: "Open", tone: "waiting" });
    expect(revisionStage("submitted", true).tone).toBe("waiting");
    expect(revisionStage("asked", true).label).toBe("Waiting for leadership to allow");
    expect(revisionStage("changes", true).label).toBe("Client asked for changes");
    expect(revisionStage("changes", true, true).label).toBe("Leadership sent it back");
  });
});

describe("summariseArrears", () => {
  const pay = (id: string, amount: number, net: number, start = "2026-09-01", end = "2026-09-30") => ({
    candidate_id: id, employee_code: id, full_name: id, period_start: start, period_end: end,
    old_gross: 0, new_gross: amount, amount, deductions: 0, net, employer: 0, heads: [],
  });
  it("adds client arrears per period and counts only staff who gain", () => {
    const s = summariseArrears([
      { resource_id: "a", label: "Guard", first_open: "2026-10-01", lines: [{ period_start: "2026-09-01", period_end: "2026-09-30", old_amount: 100, new_amount: 160.555, amount: 60.555 }], pay_lines: [pay("p1", 40, 35), pay("p2", -5, -5)] },
      { resource_id: "b", label: "Supervisor", first_open: "2026-10-01", lines: [{ period_start: "2026-09-01", period_end: "2026-09-30", old_amount: 50, new_amount: 70, amount: 20 }], pay_lines: [pay("p1", 10, 9)] },
    ]);
    expect(s.clientTotal).toBe(80.56);
    expect(s.staffTotal).toBe(50);
    expect(s.staffNet).toBe(44);
    expect(s.staffPeople).toBe(1);
    expect(s.months).toEqual([{ start: "2026-09-01", end: "2026-09-30", client: 80.56, staff: 50 }]);
  });
  it("is empty without closed months", () => {
    expect(summariseArrears([])).toEqual({ clientTotal: 0, staffTotal: 0, staffNet: 0, staffPeople: 0, months: [] });
  });
});

describe("paymentStatus", () => {
  const p = (amount: number, tds = 0, closes = false, on = "2026-12-01") => ({ amount, tds, closes_invoice: closes, received_on: on });
  it("is unpaid with no payment", () => {
    expect(paymentStatus(1000, []).state).toBe("unpaid");
  });
  it("counts TDS the client kept towards the total", () => {
    const s = paymentStatus(1000, [p(980, 20)]);
    expect(s.state).toBe("paid");
    expect(s.due).toBe(0);
  });
  it("allows one rupee of rounding", () => {
    expect(paymentStatus(1000.6, [p(1000)]).state).toBe("paid");
    expect(paymentStatus(1002, [p(1000)]).state).toBe("part");
  });
  it("shows what is still due and the last date on a part payment", () => {
    const s = paymentStatus(1000, [p(300, 0, false, "2026-11-01"), p(200, 0, false, "2026-12-05")]);
    expect(s).toMatchObject({ state: "part", received: 500, due: 500, lastOn: "2026-12-05" });
  });
  it("is complete when finance closes a short payment", () => {
    expect(paymentStatus(1000, [p(900, 0, true)]).state).toBe("paid");
  });
});
