import { describe, expect, it } from "vitest";
import { deploymentState, deploymentWhen, moveWeek, overviewCards, weekLabel, dutyOver, needText, shiftOfStart, shiftTimes, visitAskedState } from "@/lib/deployments";
import { ringKindOf } from "@/lib/phone-ring";

const n = (total: number, live = 0) => ({ total, live, present: live, absent: total - live, leave: 0, unmarked: 0 });
describe("control room dashboard", () => {
  it("shows drivers only when the server sends them, and joins managers and office", () => {
    expect(overviewCards({ at: "", kinds: { guard: n(5, 2), field_officer: n(3) } }).map((c) => c.kind)).toEqual(["guard", "field_officer"]);
    const all = overviewCards({ at: "", kinds: { guard: n(5), field_officer: n(3), driver: n(8, 6), ops: n(2, 1), staff: n(4, 3) } });
    expect(all.map((c) => c.kind)).toEqual(["guard", "field_officer", "driver", "others"]);
    expect(all[3]!.n).toMatchObject({ total: 6, live: 4, absent: 2 });
  });
  it("moves week by week over a new year", () => {
    expect(moveWeek("2026-12-28", 1)).toBe("2027-01-04");
    expect(moveWeek("2027-01-04", -1)).toBe("2026-12-28");
    expect(weekLabel("2026-12-28")).toBe("28 Dec to 3 Jan");
  });
});
describe("deployment alert", () => {
  const d = { status: "sent" as const, people_needed: 2, people: [] as never[] };
  it("tells the control room when nobody answers", () => {
    expect(deploymentState(d).tone).toBe("wait");
    expect(deploymentState({ ...d, no_answer_at: "x" })).toEqual({ label: "No answer, please call", tone: "bad" });
    expect(deploymentState({ ...d, status: "done", placed: 1 }).label).toBe("Done, 1 of 2 placed");
    expect(deploymentState({ ...d, status: "declined", sent_again: true }).tone).toBe("off");
  });
  it("says when", () => {
    expect(deploymentWhen({ start_date: "2026-12-31", end_date: "2026-12-31", start_time: "20:00" })).toBe("31 Dec, 8:00 pm");
    expect(deploymentWhen({ start_date: "2026-12-31", end_date: "2027-01-02" })).toBe("31 Dec to 2 Jan");
  });
  it("uses a link today's phone app opens full screen on a locked phone", () => {
    const link = "/admin/deployment?duty=11111111-1111-4111-8111-111111111111";
    expect(ringKindOf(link)).toBe("duty");
    expect(link).toMatch(/^\/admin\/[a-z/-]*\?(presence|trip|duty|task|visit|night)=[0-9a-fA-F-]{36}$/);
  });
});
describe("control room request", () => {
  it("writes what is needed and the duty times", () => {
    expect(needText({ people_needed: 3, lines: [{ designation_id: "a", role: "Security Guard", hours: 12, qty: 2 }, { designation_id: "b", role: "Lady Guard", hours: 8, qty: 1 }] })).toBe("2 Security Guard, 1 Lady Guard");
    expect(needText({ people_needed: 1 })).toBe("1 guard");
    expect(deploymentWhen({ start_date: "2027-01-02", end_date: "2027-01-03", start_time: "20:00", end_time: "08:00" })).toBe("2 Jan to 3 Jan, 8:00 pm to 8:00 am");
    expect(shiftTimes(12)).toEqual([{ label: "Day", start: "08:00", end: "20:00" }, { label: "Night", start: "20:00", end: "08:00" }]);
    expect(shiftTimes(8)[2]).toEqual({ label: "Night", start: "23:00", end: "07:00" });
    expect(["20:00", "07:00", "10:00", "15:00", "02:00"].map(shiftOfStart)).toEqual(["night", "morning", "general", "evening", "night"]);
  });
  it("knows a duty that is already over today", () => {
    expect(dutyOver("2027-01-01", "07:00", "15:00", "2027-01-01", "20:30")).toBe(true);
    expect(dutyOver("2027-01-02", "07:00", "15:00", "2027-01-01", "20:30")).toBe(false);
    expect(dutyOver("2027-01-01", "20:00", "08:00", "2027-01-01", "20:30")).toBe(false);
    expect(dutyOver("2027-01-01", "15:00", "23:00", "2027-01-01", "20:30")).toBe(false);
  });
  it("says where an urgent visit stands", () => {
    expect(visitAskedState({ grp: "open", status: "pending" }).label).toBe("Waiting for answer");
    expect(visitAskedState({ grp: "open", status: "pending", no_answer_at: "x" }).tone).toBe("bad");
    expect(visitAskedState({ grp: "open", status: "acknowledged", answered_at: "x" }).label).toBe("Accepted, on the way");
    expect(visitAskedState({ grp: "open", status: "in_progress", reached_at: "x" }).label).toBe("At the client");
  });
});
