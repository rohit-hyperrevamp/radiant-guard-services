import { describe, expect, it } from "vitest";
import { dropDaysAfterLeaving, leavingDay, visibleAttendanceCandidateIds } from "./attendance-roster-eligibility";

describe("CLI2967 attendance roster", () => {
  const candidates = ["45087", "43280", "20999", "29436", "46470"].map((id) => ({ id, unit_id: id === "45087" ? "CLI2967" : "elsewhere", is_enabled: true, status: "active" }));
  it("bills only the visible 25 Present and 1 ED, not 17 hidden ED", () => {
    const visible = new Set(visibleAttendanceCandidateIds("CLI2967", candidates, ["43280"], []));
    const days = new Map([["45087", 25], ["43280", 1], ["20999", 1], ["29436", 6], ["46470", 10]]);
    expect([...days].filter(([id]) => visible.has(id)).reduce((sum, [, qty]) => sum + qty, 0)).toBe(26);
    expect([...visible]).toEqual(["45087", "43280"]);
  });
  it("retains explicitly scoped approved staff", () => {
    expect(visibleAttendanceCandidateIds("CLI2967", [{ id: "scoped", unit_id: null, is_enabled: true, status: "approved" }], [], ["scoped"])).toEqual(["scoped"]);
  });
  it("keeps the days of people switched off since, never applicants or people of other sites", () => {
    const person = (id: string, status: string, is_enabled: boolean, unit_id = "S") => ({ id, unit_id, is_enabled, status });
    expect(visibleAttendanceCandidateIds("S", [person("left", "inactive", false), person("off", "active", false), person("applicant", "pending", false), person("elsewhere", "inactive", false, "T")], [], [])).toEqual(["left", "off"]);
  });
});

describe("days worked before leaving", () => {
  const days = ["2026-09-09", "2026-09-10", "2026-09-11"].map((entry_date) => ({ candidate_id: "p", entry_date }));
  const left = { id: "p", status: "inactive", is_enabled: false };
  it("counts up to and including the leaving date", () => {
    expect(dropDaysAfterLeaving(days, [{ ...left, offboarded_at: "2026-09-10" }]).map((d) => d.entry_date)).toEqual(["2026-09-09", "2026-09-10"]);
  });
  it("reads the leaving date in India time", () => {
    expect(leavingDay({ ...left, offboarded_at: "2026-09-09T18:30:00+00:00" })).toBe("2026-09-10");
  });
  it("counts every saved day when no leaving date is recorded", () => {
    expect(dropDaysAfterLeaving(days, [{ ...left, offboarded_at: null }])).toHaveLength(3);
  });
  it("ignores an old leaving date once the person is back", () => {
    expect(dropDaysAfterLeaving(days, [{ id: "p", status: "active", is_enabled: true, offboarded_at: "2025-01-01" }])).toHaveLength(3);
  });
});
