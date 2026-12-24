import { describe, expect, it } from "vitest";
import { roleScoreboard } from "./role-scoreboard";
const row = (empCode: string, designation: string, present: number, edDays: number) => ({ empCode, name: empCode, designation, present, edDays, total: present + edDays });

describe("role scoreboard", () => {
  it("counts people and duties per role, a guard with two lines once", () => {
    const s = roleScoreboard([row("1", "Security Guard", 26, 0), row("1", "Security Guard", 0, 2.5), row("2", "Security Guard", 20, 1), row("3", "Supervisor", 26, 0), row("4", "Security Guard", 0, 0)]);
    expect(s.roles).toEqual([
      { role: "Security Guard", people: 2, present: 46, ed: 3.5, total: 49.5 },
      { role: "Supervisor", people: 1, present: 26, ed: 0, total: 26 },
    ]);
    expect([s.people, s.total]).toEqual([3, 75.5]);
  });
  it("counts someone who worked two roles in both, but once in the total", () => {
    const s = roleScoreboard([row("1", "Security Guard", 20, 0), row("1", "Supervisor", 6, 0)]);
    expect(s.roles.map((r) => r.people)).toEqual([1, 1]);
    expect([s.people, s.total]).toEqual([1, 26]);
  });
});
