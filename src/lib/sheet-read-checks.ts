import { roundDutyDays } from "./duty-days";

/**
 * Checks on what the sheet reader returns, shared by the muster reader and the
 * roster-less reader. No AI here: plain arithmetic between the marks read and the
 * totals the sheet itself prints. A cell that fails is handed to a person, never fixed by guess.
 */

export type CheckCell = { code: string; ot: number };

const OFF = new Set(["WO", "W", "W/O", "OFF", "S", "SUN"]);
export const isOffCode = (code: string) => OFF.has(code.trim().toUpperCase());

const EPS = 0.01;

/** present = P / PH / half days; workedOff = weekly offs worked (off mark + a whole extra duty). */
export function countRow(cells: Iterable<CheckCell>) {
  let present = 0;
  let workedOff = 0;
  let offs = 0;
  let ot = 0;
  for (const c of cells) {
    const code = c.code.trim().toUpperCase();
    ot += c.ot > 0 ? c.ot : 0;
    if (!code) continue;
    if (isOffCode(code)) {
      offs += 1;
      if (c.ot >= 1) workedOff += 1;
    } else if (code.startsWith("H")) present += 0.5;
    else if (code.startsWith("P") || code.startsWith("D") || code.startsWith("E")) present += 1;
  }
  return { present, workedOff, offs, ot };
}

/**
 * Distance between the marks read and the printed P Days. Some sites count a worked weekly
 * off in P Days and some only in OT, so both ways of counting are accepted.
 */
export function presentGap(cells: Iterable<CheckCell>, printed: number): number {
  const c = countRow(cells);
  return Math.min(Math.abs(c.present - printed), Math.abs(c.present + c.workedOff - printed));
}

/** Fewer days read than printed, however the worked weekly offs are counted. */
export function readsShort(cells: Iterable<CheckCell>, printed: number): boolean {
  const c = countRow(cells);
  return c.present + c.workedOff < printed - EPS;
}

/**
 * W/O stacked in one narrow cell ("O" over "3") is easily read as Present + 3 hours. When a row
 * reads MORE present days than it prints, and exactly that many cells are Present with the same
 * odd part-duty of OT, those cells are the weekly offs. Returns their dates, else nothing.
 */
export function stackedOffDates(cells: Map<string, CheckCell>, printed: number): string[] {
  const over = countRow(cells.values()).present - printed;
  if (over < 1 - EPS || Math.abs(over - Math.round(over)) > EPS) return [];
  const byOt = new Map<number, string[]>();
  for (const [date, c] of cells) {
    if (c.code.trim().toUpperCase() !== "P" || !(c.ot > 0) || c.ot >= 0.5) continue;
    byOt.set(c.ot, [...(byOt.get(c.ot) ?? []), date]);
  }
  const fits = [...byOt.values()].filter((d) => d.length === Math.round(over));
  return byOt.size === 1 && fits.length === 1 ? fits[0]!.sort() : [];
}

/**
 * OT hours nobody can work on top of the duty that day (18:30 beside an 8-hour P): the sheet
 * wrote a clock time (log-out time), not an amount of overtime.
 */
export function impossibleOtHours(hours: number, code: string, shiftHours: number): boolean {
  if (!(hours > 0)) return false;
  const c = code.trim().toUpperCase();
  const duty = !c || isOffCode(c) || c === "A" ? 0 : c.startsWith("H") ? shiftHours / 2 : shiftHours;
  return hours > 24 - duty + EPS;
}

/**
 * Printed OT total of a row whose OT cells are hours. Sheets write it as hours ("20", "57:10",
 * "22 HRS") or as duties.hours ("2.4" = 2 duties and 4 hours). Returns the meaning closest to
 * the cells read.
 */
export function printedOtInDuties(
  value: unknown,
  shiftHours: number,
  otRead: number,
): { duties: number; dutiesDotHours: boolean } | null {
  if (value == null) return null;
  const raw = String(value).trim().toLowerCase();
  const hm = raw.match(/(\d+)\s*[:\-]\s*(\d{1,2})/);
  const digits = raw.replace(/[^\d.]/g, "");
  const hours = hm ? Number(hm[1]) + Number(hm[2]) / 60 : digits ? Number(digits) : NaN;
  if (!Number.isFinite(hours)) return null;
  const asHours = { duties: roundDutyDays(hours / shiftHours), dutiesDotHours: false };
  const dh = /h/.test(raw) ? null : raw.match(/^(\d+)\s*[.:]\s*(\d{1,2})$/);
  if (!dh || Number(dh[2]) >= shiftHours) return asHours;
  const asDutiesHours = {
    duties: roundDutyDays(Number(dh[1]) + Number(dh[2]) / shiftHours),
    dutiesDotHours: true,
  };
  return Math.abs(asDutiesHours.duties - otRead) < Math.abs(asHours.duties - otRead)
    ? asDutiesHours
    : asHours;
}

/** T Days that also counts the weekly offs (26 P + 4 off = 30) -> the duty days inside it. */
export function dutyTotalWithoutOffs(printedT: number, cells: Iterable<CheckCell>): number {
  const c = countRow(cells);
  const idleOffs = c.offs - c.workedOff;
  const duties = c.present + c.ot;
  return idleOffs > 0 && Math.abs(duties + idleOffs - printedT) <= EPS ? roundDutyDays(duties) : printedT;
}

/**
 * Keep a re-read row only when it explains the mismatch honestly: the marks changed and now
 * fit the SAME printed total better, or the marks are unchanged and it was the total that had
 * been misread. A reply that changes both is rejected.
 */
export function acceptRecheckedRow(
  before: { cells: Map<string, CheckCell>; printed: number },
  after: { cells: Map<string, CheckCell>; printed: number | null },
): boolean {
  if (after.cells.size === 0 || after.printed == null) return false;
  if (presentGap(after.cells.values(), after.printed) >= presentGap(before.cells.values(), before.printed))
    return false;
  const samePrinted = Math.abs(after.printed - before.printed) <= EPS;
  return samePrinted || disagreeingDates(before.cells, after.cells).length === 0;
}

/** Dates on which two readings of one row differ (a day only one of them saw counts too). */
export function disagreeingDates(a: Map<string, CheckCell>, b: Map<string, CheckCell>): string[] {
  const key = (c: CheckCell | undefined) =>
    !c || (!c.code && !(c.ot > 0))
      ? ""
      : `${isOffCode(c.code) ? "WO" : c.code.trim().toUpperCase()}|${c.ot > 0 ? c.ot : 0}`;
  return [...new Set([...a.keys(), ...b.keys()])].filter((d) => key(a.get(d)) !== key(b.get(d))).sort();
}

/** Which edge of the photo the top of the sheet faces -> clockwise turn that puts it upright. */
export function turnForTopEdge(answer: string): 0 | 90 | 180 | 270 {
  const found = [...new Set(answer.toLowerCase().match(/\b(top|right|bottom|left)\b/g) ?? [])];
  if (found.length !== 1) return 0;
  return ({ top: 0, right: 270, bottom: 180, left: 90 } as const)[found[0] as "top"];
}

/** Muster rolls are wide; a clearly taller-than-wide picture is usually a sheet lying on its side. */
export const mayBeSideways = (width: number, height: number) => height > width * 1.1;
