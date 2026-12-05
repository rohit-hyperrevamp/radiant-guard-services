import { describe, expect, it } from "vitest";
import { computeAttendanceTotals, type AttendanceCodeLike, type AttendanceEntryLike } from "@/lib/payroll-calc";
import { roundDutyDays } from "@/lib/duty-days";

// The attendance sheet's former private formula (kept here only to prove the shared one gives the same totals).
type Cell = { code: string; ot_hours?: number };
const codes: AttendanceCodeLike[] = [
  { code: "P", counts_as_present: true, is_paid: true, day_value: 1 },
  { code: "HD", counts_as_present: true, is_paid: true, day_value: 0.5 },
  { code: "A", counts_as_present: false, is_paid: false, day_value: 1 },
  { code: "WO", counts_as_present: false, is_paid: true, day_value: 1 },
  { code: "W", counts_as_present: false, is_paid: false, day_value: 1 },
  { code: "PH", counts_as_present: false, is_paid: true, day_value: 1 },
  { code: "L", counts_as_present: false, is_paid: false, day_value: 1 },
  { code: "", counts_as_present: false, is_paid: false, day_value: 0 },
] as never;
const codeMap = new Map(codes.map((c) => [c.code, c]));
function oldSheet(cells: Map<string, Cell>, dates: string[], o: { phEnabled: boolean; edOnly: boolean; holidays: Set<string>; dayOff: Set<string>; mult: number; phDayValue: number | null; wo: boolean; join?: string }) {
  let pDays = 0, ot = 0, phCount = 0, unitPh = 0, woDays = 0;
  for (const d of dates) {
    const e = cells.get(d); if (!e) continue;
    ot += Number(e.ot_hours) || 0;
    const c = codeMap.get(e.code) as { day_value: number; counts_as_present: boolean } | undefined; if (!c) continue;
    if (o.phEnabled && !o.edOnly && e.code !== "PH" && o.holidays.has(d) && !o.dayOff.has(d) && (!o.join || d >= o.join)) unitPh += o.mult;
    if (e.code === "PH") { phCount += o.phDayValue != null ? o.phDayValue : c.day_value; continue; }
    if (e.code === "WO" || e.code === "W") { woDays += c.day_value || 1; continue; }
    if (c.counts_as_present) pDays += c.day_value;
  }
  const phDays = Math.round((phCount + unitPh) * 100) / 100;
  return { pDays, otDays: roundDutyDays(ot), phDays, tDays: roundDutyDays(pDays + (o.wo ? woDays : 0) + phDays + roundDutyDays(ot)) };
}
function shared(cells: Map<string, Cell>, dates: string[], o: Parameters<typeof oldSheet>[2]) {
  const entries: AttendanceEntryLike[] = []; let woDays = 0;
  for (const d of dates) { const e = cells.get(d); if (!e) continue; entries.push({ candidate_id: "c", entry_date: d, code: e.code, ot_hours: e.ot_hours ?? 0 } as never); if (e.code === "WO" || e.code === "W") woDays += 1; }
  const hol = o.phEnabled && !o.edOnly ? Array.from(o.holidays).filter((d) => !o.dayOff.has(d)) : [];
  const t = computeAttendanceTotals("c", dates, entries, codes, hol.length ? { dates: hol, multiplier: o.mult } : null, o.join ?? null, o.phEnabled ? o.phDayValue : 0, o.wo);
  return { pDays: o.wo ? Math.round((t.pDays - woDays) * 100) / 100 : t.pDays, otDays: t.otDays, phDays: t.phDays, tDays: t.tDays };
}

describe("attendance sheet, payroll and invoice use one duty formula", () => {
  const dates = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
  const pick = ["P", "P", "P", "HD", "A", "WO", "W", "PH", "L", "", "P"];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  it("gives identical totals across 400 random month patterns", () => {
    for (let n = 0; n < 400; n++) {
      const cells = new Map<string, Cell>();
      for (const d of dates) { if (rnd() < 0.08) continue; const code = pick[Math.floor(rnd() * pick.length)]; cells.set(d, { code, ot_hours: rnd() < 0.2 ? [0.5, 1, 0.125, 2][Math.floor(rnd() * 4)] : 0 }); }
      const phEnabled = rnd() < 0.6;
      const o = { phEnabled, edOnly: rnd() < 0.15, holidays: new Set(["2026-09-04", "2026-09-14"]), dayOff: new Set(rnd() < 0.3 ? ["2026-09-14"] : []), mult: [1, 2][Math.floor(rnd() * 2)], phDayValue: phEnabled ? (rnd() < 0.5 ? null : 1) : 0, wo: rnd() < 0.4, join: rnd() < 0.2 ? "2026-09-10" : undefined };
      expect(shared(cells, dates, o)).toEqual(oldSheet(cells, dates, o));
    }
  });
});
