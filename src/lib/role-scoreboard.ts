// Role scoreboard on the attendance sheet (owner 24-Dec): people on duty and duties per role, added up from the
// sheet's own row totals so it always equals the Grand Total.
import { roundDutyDays } from "./duty-days";

export type RoleScoreRow = { empCode: string; name: string; designation: string; present: number; edDays: number; total: number };
export type RoleScore = { role: string; people: number; present: number; ed: number; total: number };

export function roleScoreboard(rows: readonly RoleScoreRow[]): { roles: RoleScore[]; people: number; total: number } {
  const who = (r: RoleScoreRow) => r.empCode.trim() || r.name.trim();
  const map = new Map<string, RoleScore & { ids: Set<string> }>();
  const everyone = new Set<string>();
  for (const r of rows) {
    const role = r.designation.trim() || "No designation";
    const g = map.get(role) ?? { role, people: 0, present: 0, ed: 0, total: 0, ids: new Set<string>() };
    map.set(role, g);
    g.present += r.present;
    g.ed += r.edDays;
    g.total += r.total;
    // A person with two lines of one role (regular + reliever) is one head; no duty = not counted.
    if (r.total > 0) {
      g.ids.add(who(r));
      everyone.add(who(r));
    }
  }
  const roles = [...map.values()]
    .map(({ ids, ...g }) => ({ ...g, people: ids.size, present: roundDutyDays(g.present), ed: roundDutyDays(g.ed), total: roundDutyDays(g.total) }))
    .sort((a, b) => b.total - a.total || a.role.localeCompare(b.role));
  return { roles, people: everyone.size, total: roundDutyDays(roles.reduce((s, r) => s + r.total, 0)) };
}
