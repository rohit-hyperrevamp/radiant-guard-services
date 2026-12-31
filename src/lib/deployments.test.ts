import { describe, expect, it } from "vitest";
import { deploymentState, deploymentWhen, moveWeek, overviewCards, weekLabel } from "@/lib/deployments";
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
