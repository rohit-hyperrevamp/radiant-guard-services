/** Cells of the phone attendance sheet: what a tap, a held drag, a day or a person covers. */
export type SheetLine = "mark" | "ot";
export type SheetRow = { key: string; doj: string; /** Reliever / extra-duty line: takes OT, never a mark. */ otOnly: boolean; vacant?: boolean };
export type Box = { line: SheetLine; r1: number; r2: number; d1: number; d2: number };

/** Never a future day, a day before joining or a vacant post; no mark on an extra-duty-only line. */
export const cellOpen = (row: SheetRow, date: string, line: SheetLine, todayStr: string): boolean =>
  !row.vacant && date <= todayStr && (!row.doj || date >= row.doj) && (line === "ot" || !row.otOnly);

/** Cells ("rowKey|date") inside a box dragged in any direction, closed ones left out. */
export function boxCells(rows: SheetRow[], dates: string[], box: Box, todayStr: string): string[] {
  const out: string[] = [];
  for (let r = Math.min(box.r1, box.r2); r <= Math.min(Math.max(box.r1, box.r2), rows.length - 1); r += 1) {
    for (let d = Math.min(box.d1, box.d2); d <= Math.min(Math.max(box.d1, box.d2), dates.length - 1); d += 1) {
      if (rows[r] && dates[d] && cellOpen(rows[r], dates[d], box.line, todayStr)) out.push(`${rows[r].key}|${dates[d]}`);
    }
  }
  return out;
}

const EVERYDAY = ["P", "A", "WO", "HD"];
/** P, A, WO and HD first, the rest in the sheet's own order. */
export const everydayFirst = <T extends { code: string }>(codes: T[]): T[] => {
  const rank = (c: T) => (EVERYDAY.indexOf(c.code) + 1 || EVERYDAY.length + 1);
  return [...codes].sort((a, b) => rank(a) - rank(b));
};
