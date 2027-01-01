import { generateText } from "ai";

import type {
  AttendanceOcrInput,
  AttendanceOcrResult,
  AttendanceOcrRow,
  AttendanceOcrRowSummary,
} from "./sheet-ocr-types";
import { aiKeyConfigured, runVision } from "./ai-provider.server";
import { roundDutyDays } from "./duty-days";
import {
  acceptRecheckedRow,
  countRow,
  dutyTotalWithoutOffs,
  impossibleOtHours,
  isOffCode,
  presentGap,
  printedOtInDuties,
  readsShort,
  turnForTopEdge,
  type CheckCell,
} from "./sheet-read-checks";

/** Finding the right day column and the right row, shared by every sheet reader. */
export const SHEET_GRID_RULES = `GRID — anchor every mark before reading it:
   - The photo may lie sideways, tilted or be a photo of a screen. Find the printed day-number header and read along it, whichever way the sheet lies.
   - A mark belongs to the day number printed at the head of ITS column. Follow the vertical grid lines, and re-anchor at every weekly off and at the change of month: the grid is often bent by a fold or by perspective, so never assign days by counting marks.
   - A printed day that is not in the Dates list (a "31" column in a 30-day month) is a column to IGNORE. Skip it and keep the next column on its own number; never shift the row to fill it. The unlabelled column after the last day is not a day either.
   - Each person has an attendance line and usually a second (OT) line. Marks written in the lower half still belong to that person. But TWO NAMES or TWO IDs are always TWO PEOPLE: when a different name or ID is hand-written in the next box or in the lower half (often a reliever added by hand, or a new name beside a crossed-out one), it starts a new person, and the marks on the line level with that name are that person's, never overtime of the person above. When a row has marks only in its second line and nothing in the first, use the printed totals to decide (rule 7).
   - The P / OT / W/O / T totals are often written one column off or in the next box; tell them apart by their value and wording ("25 days", "1 hour"). A total covering several rows, a phone number, a signature number, a stamp or a page number is not a row total.
   - Employee IDs: copy digit by digit; 1/7, 4/9, 0/6, 3/8 and 5/6 are easily confused. Do not "correct" a written ID to one you expect.
`;

/** Mark and overtime rules shared by every sheet reader (muster and roster-less). */
export const SHEET_MARK_RULES = `6. MARKS — read what is written in EACH cell; never assume a pattern.
   - Never assume Sundays (or any weekday) are off: a Sunday cell marked P is "P". Each date below carries its weekday only so you can check your column alignment — weekly offs usually repeat on one weekday.
   - Weekly-off marks: W/O, WO, W, S, SUN, SUNDAY, OFF, H on a weekly-off day, a regional word for Sunday/off, or a single dash that appears ONLY on the weekly-off days -> "WO" (or "W" when the sheet literally writes W and W is a provided code).
   - A dash, dot or a long line drawn through WORKING days means the person was not deployed -> emit NOTHING for those dates.
   - WORKED WEEKLY OFF — a weekly-off mark together with a P (W/P, W/O with a P written over or under it in the same cell, or W/O in the attendance line with a P under it in the OT/second line) means the person worked their weekly off: that is OVERTIME, never a regular present day. Emit code "WO" (or "W") with ot [1,"d"] — keep the weekly off visible and count the worked day only as extra duty, even when the row's P Days total happens to include it. P with H written over/under it, P/H, PH -> "PH". A struck-out or overwritten mark: use the final (last written) mark; if you cannot tell, code "" with confident=false.
   - A row whose whole line is struck through is not counted: emit no cells for it.
   - The letter H alone: if it repeats on one weekday, or the P total leaves those days out, it is the weekly off -> "WO". Only treat it as a half day when the total counts it as 0.5.
   - LOOK-ALIKES (made-up examples; judge a mark by comparing it with the same writer's other marks):
     · a P with a closed or low loop looks like D, O, 8 or 9 -> "P" when this writer's other P marks look the same. In an attendance line a lone "8" or "12" is the hours of a normal duty -> "P" with ot 0. "P/8" or "P/12" = P on an 8- or 12-hour duty, not overtime.
     · one P crossed by its own slash or grid line ("P/") is one P; two separate letters "PP" in one cell are P plus one extra duty -> "P" with ot [1,"d"].
     · A has a crossbar and two feet, 4 has an open top and one leg. Letters belong to the attendance line, digits to the OT line: "A" above "0" and "P" above "4" is absent / present with 4 hours.
     · weekly off is written many ways: W over O, "W/" in red, a W or O above a slash with a "3", "0" or sideways W below it (the two halves of W/O stacked in one cell, NOT 3 hours of overtime and NOT a P), "Sunday" running down the column through several rows (it belongs to every row it crosses only where that row has no mark of its own).
     · ditto marks (", 〃, "do") or an arrow drawn across = the same mark as the cell before it, only for the cells it visibly covers; confident=false if its end is unclear.
     · scribbled-out blot = cancelled: emit nothing for it unless a new mark is written beside, above or below it. A CIRCLED mark is not cancelled: read the mark inside.
     · A in the attendance line with a P under it: the correction wins only if the P total counts that day; otherwise confident=false.
     · "N" or "NT" in the attendance line with a P total that counts it = present on night duty -> "P". The word NIGHT / DAY written across cells is a note, not marks.
     · an empty box, a speck or a fold is blank -> emit nothing. A short deliberate stroke is a dash (see above).
7. OVERTIME — the sub-row under a person (often labelled OT, ED or Extra) holds overtime. Report each OT cell as [amount, unit]:
   - unit "d" = duties: "P", "D", "1" meaning one extra duty -> 1 d; "1/2" or "½" meaning half a duty -> 0.5 d.
   - unit "h" = hours: "2", "2HR", "2:00", "1:30", "1-30", "1.30", "30 min", "/30", "50:00" when it plainly means 50 minutes -> convert to decimal HOURS (1:30 -> 1.5, 30 min -> 0.5, 50 minutes -> 0.8333).
   - Decide the unit with the OT total written at the right of the row: if it says hours/HRS/":mm" or is clearly a sum of hours, every OT cell of that row is hours (so "1/2" there means half an HOUR -> 0.5 h). If it counts duties (e.g. OT 06 with six P marks), the cells are duties.
   - CLOCK TIMES are not overtime: "18:00", "19:30", "6:45", "7:00" under almost every P, near the same hour each day, are log-out times -> ot 0. Overtime amounts are short, vary, and add up to the printed OT total.
   - A total such as "2.4" or "12.4" beside cells of "4" means 2 duties 4 hours / 12 duties 4 hours: the cells are hours. Copy the total exactly as written.
   - Notes or sentences in any language written across the grid, and times inside them, are not marks.
   - Shift letters (N, D, NT, "night", "day", "alt") and repeated weekly-off marks in the OT line are NOT overtime: emit nothing for them.
   - P marks written in the OT line on dates where the attendance line is BLANK (not a weekly-off mark — see WORKED WEEKLY OFF): if the printed P Days / T Days total counts them as present days, they are attendance -> emit code "P" with ot 0. Only when the totals count them as OT are they extra duty -> code "" with ot [1,"d"].
   - SPECIAL CASE — shorthand "D" or "ED" in the attendance cell (optionally with a number, e.g. "D ,1") means PRESENT plus that many extra duties: code "P", ot [number or 1, "d"]. Never emit code "D" or "ED".
   - EXTRA-DUTY-ONLY DAY — attendance cell BLANK but an OT amount under it: emit code "" with that ot and confident=true. Never turn a blank attendance cell into "P" just because OT sits under it.
   - RADIANT'S PRINTED BLANK SHEET — its foot says "Second line = OT / ED ... write HOURS only" and each person's two lines are labelled "Regular" and "OT / ED hours". On that sheet only:
     · every number in the OT / ED line is clock HOURS, also a lone "1" -> [1,"h"]; "8" -> [8,"h"]. Only a hand-written P there is one duty [1,"d"].
     · a pale grey printed "WO" stands on every Sunday for everyone. Left untouched in a row that has hand-written marks -> "WO"; but when the same person has a hand-written WO in the six days before it, that was the weekly off -> emit nothing for the Sunday. In a row with no hand-written mark at all -> emit nothing for the whole row.
     · P written over the grey WO: plain "P" with ot 0 — the printed WO is not the writer's mark, so this is NOT a worked weekly off. Extra duty only when the OT / ED line of that day says so.
`;

const SYSTEM_PROMPT = `You are a meticulous OCR engine reading a hand-written or printed monthly attendance / muster-roll sheet from India. This data drives payroll and client invoicing: a single wrong cell causes a financial error, so accuracy matters far more than speed.
You will be given a NUMBERED list of employees (each with a number, name, employee_code, designation) and the exact list of period dates.

ABSOLUTE RULES:
1. DAY COLUMN HEADERS FIRST — Read the day-number headers printed across the top of the grid (they often run e.g. 21,22,...,30 then 1,2,...,20 for a 21st-to-20th period). Map every cell you read to the correct date from the provided Dates list by matching that column's day number. Never shift a row left or right: count columns carefully, including blank ones.
${SHEET_GRID_RULES}2. VISIBLE DAYS ONLY — Do not emit a cell for a day column that is not printed on the sheet.
3. NEVER EXTRAPOLATE — Only emit a cell you can actually SEE filled in. Blank cell = no entry. Never pattern-fill or assume continuation. A row that ends early (struck through with a line) stops there.
4. Identify each printed row by its PRINTED EMPLOYEE ID first: when the ID printed on the row equals an employee's employee_code, that is the employee — even if the printed name is different — and output that employee's NUMBER in "e". Only when the row has no ID, or its ID matches nobody, match by name (minor spelling/handwriting differences are fine when the person is clearly the same). Never output UUIDs. For every row also copy the name exactly as written into "w" and the ID exactly as written into "i" ("" when none) — a person compares them with the employee list. If a printed row matches no employee by ID or name, put its visible name in "u" and emit no cells for it.
5. "code" MUST be one of the provided code strings. If a mark is visible but you cannot decide which code it is, output code "" with confident=false so a human corrects it — never guess.
${SHEET_MARK_RULES}8. SELF-CHECK BEFORE ANSWERING — For every row, count your own emitted present-type cells and compare with the handwritten totals on the RIGHT of that row (P Days, OT, T Days). If your count does not match P Days, look at that row again. Change a cell only when you can SEE you misread it: the total written on paper is itself sometimes wrong, so never add, drop or change a mark to make the numbers agree. A mismatch that stays is useful information. Report those printed totals in "s" exactly as written.
9. Confidence — set confident=true when the mark is legible and unambiguous, false when messy, faint, overwritten or contradictory. A person checks every false cell in seconds; a wrong cell marked true becomes a wrong salary.
10. Return ONLY a single JSON object, no markdown fences, no prose, with exactly these keys:
{"r":[{"e":1,"w":"name as written","i":"ID as written","c":[["YYYY-MM-DD","P",0,"d",true]]}],"s":[{"e":1,"p":26,"o":"8","t":27,"k":true}],"u":[],"n":"visible_days=NN"}
   - r = per-employee cells; w / i = the row's name and ID exactly as written; c items are [entry_date, code, ot_amount, ot_unit ("d" duties or "h" hours), confident]. ot_amount 0 when there is no OT.
   - s = printed right-side totals per employee: p=P Days, o=OT total exactly as written (text), t=T Days, k=true only when those totals are clearly legible. Use null for an unreadable total.
   - u = visible names that matched no employee. n = number of visible day columns.`;

/** Every cell of a raw reply as "e|date" -> "code|ot", weekly-off spellings folded together. */
export function readCellMap(text: string): Map<string, string> | null {
  let output: Record<string, unknown>;
  try {
    output = extractJsonObject(text);
  } catch {
    return null;
  }
  const map = new Map<string, string>();
  for (const g of Array.isArray(output.r) ? output.r : []) {
    const e = Math.round(toNumber(Array.isArray(g) ? g[0] : (g as { e?: unknown } | null)?.e));
    const cells = Array.isArray(g) ? g[1] : (g as { c?: unknown } | null)?.c;
    if (!Number.isFinite(e) || !Array.isArray(cells)) continue;
    for (const cell of cells) {
      const a = Array.isArray(cell) ? cell : null;
      const o = cell as { entry_date?: unknown; code?: unknown; ot?: unknown; ot_unit?: unknown } | null;
      const date = String(a ? a[0] : o?.entry_date ?? "");
      let code = String(a ? a[1] : o?.code ?? "").trim().toUpperCase();
      if (isOffCode(code)) code = "WO";
      const unit = a ? (typeof a[3] === "string" ? a[3] : "d") : o?.ot_unit ?? "d";
      const ot = otCellToDuties(a ? a[2] : o?.ot, unit, 8);
      if (!code && !(ot > 0)) continue;
      map.set(`${e}|${date}`, `${code}|${ot}`);
    }
  }
  return map;
}

type RawRow = { cells: Map<string, CheckCell>; printed: number | null; groups: number };

/** One raw reply per employee number: the marks read and the P Days printed for them. */
function rawRows(text: string): Map<number, RawRow> | null {
  const map = readCellMap(text);
  if (!map) return null;
  const output = extractJsonObject(text);
  const rows = new Map<number, RawRow>();
  for (const g of Array.isArray(output.r) ? output.r : []) {
    const e = Math.round(toNumber(Array.isArray(g) ? g[0] : (g as { e?: unknown } | null)?.e));
    const cells = Array.isArray(g) ? g[1] : (g as { c?: unknown } | null)?.c;
    if (!Number.isFinite(e) || !Array.isArray(cells)) continue;
    const row = rows.get(e) ?? { cells: new Map(), printed: null, groups: 0 };
    row.groups += 1;
    rows.set(e, row);
  }
  for (const [key, value] of map) {
    const [e, date] = key.split("|");
    const [code, ot] = value.split("|");
    rows.get(Number(e))?.cells.set(date!, { code: code!, ot: Number(ot) });
  }
  for (const item of Array.isArray(output.s) ? output.s : []) {
    const o = item as { e?: unknown; p?: unknown; k?: unknown } | unknown[] | null;
    const row = rows.get(Math.round(toNumber(Array.isArray(o) ? o[0] : o?.e)));
    const printed = toDayNumber(Array.isArray(o) ? o[1] : o?.p);
    if (row && printed != null && toBoolean(Array.isArray(o) ? o[4] : o?.k)) row.printed = printed;
  }
  return rows;
}

/**
 * Rows of a raw reply whose present-type cells disagree with the P Days the sheet
 * prints for them. gap = total distance, rowsRead = rows with any cells. A person
 * printed on two rows is skipped: one total cannot be tied to both.
 */
export function rowCountMismatches(text: string): {
  parsed: boolean;
  rowsRead: number;
  gap: number;
  rows: Array<{ e: number; read: number; printed: number }>;
} {
  const all = rawRows(text);
  if (!all) return { parsed: false, rowsRead: 0, gap: Infinity, rows: [] };
  const rows: Array<{ e: number; read: number; printed: number }> = [];
  let total = 0;
  for (const [e, row] of all) {
    if (row.printed == null || row.groups > 1) continue;
    const gap = presentGap(row.cells.values(), row.printed);
    if (gap <= 0.01) continue;
    rows.push({ e, read: countRow(row.cells.values()).present, printed: row.printed });
    total += gap;
  }
  return { parsed: true, rowsRead: all.size, gap: total, rows };
}

const entryNumber = (x: unknown) =>
  Math.round(toNumber(Array.isArray(x) ? x[0] : (x as { e?: unknown } | null)?.e));

/** The first reading's own JSON for the given employee numbers only. */
export function rowsOnly(text: string, numbers: number[]): string {
  const o = extractJsonObject(text);
  const pick = (list: unknown) => (Array.isArray(list) ? list.filter((x) => numbers.includes(entryNumber(x))) : []);
  return JSON.stringify({ r: pick(o.r), s: pick(o.s) });
}

/** Put accepted re-read rows into the first reading; every other row stays exactly as first read. */
export function mergeRecheckedRows(firstText: string, recheckText: string, numbers: number[]): string {
  const before = rawRows(firstText);
  const after = rawRows(recheckText);
  if (!before || !after) return firstText;
  const accepted = numbers.filter((e) => {
    const b = before.get(e);
    const a = after.get(e);
    return !!b && !!a && b.printed != null && b.groups === 1 && a.groups === 1 &&
      acceptRecheckedRow({ cells: b.cells, printed: b.printed }, a);
  });
  if (!accepted.length) return firstText;
  const base = extractJsonObject(firstText);
  const redo = extractJsonObject(recheckText);
  const swap = (key: "r" | "s") =>
    (Array.isArray(base[key]) ? (base[key] as unknown[]) : []).map((x) => {
      const e = entryNumber(x);
      if (!accepted.includes(e)) return x;
      const fresh = (Array.isArray(redo[key]) ? (redo[key] as unknown[]) : []).find((y) => entryNumber(y) === e);
      // Name and ID always stay as first read; only marks and totals are replaced.
      return fresh && key === "r" && !Array.isArray(x) && !Array.isArray(fresh)
        ? { ...(x as object), c: (fresh as { c?: unknown }).c }
        : fresh ?? x;
    });
  return JSON.stringify({ ...base, r: swap("r"), s: swap("s") });
}

function stripMarkdownFences(text: string) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function extractJsonObject(text: string): Record<string, unknown> {
  const cleaned = stripMarkdownFences(text);
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to balanced-brace extraction.
  }

  for (let start = 0; start < cleaned.length; start++) {
    if (cleaned[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{") depth += 1;
      if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          const candidate = cleaned.slice(start, i + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              return parsed as Record<string, unknown>;
            }
          } catch {
            break;
          }
        }
      }
    }
  }

  throw new Error("OCR returned unreadable JSON");
}

function toNumber(value: unknown) {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const cleaned = value.trim().replace(/[^\d.\-]/g, "");
    return cleaned ? Number(cleaned) : 0;
  }
  return Number(value ?? 0);
}

/** The period dates as every prompt lists them: each with its weekday, to check alignment. */
export const datesForPrompt = (dates: string[]) => dates.map((d) => `${d} (${weekdayOf(d)})`).join(", ");

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function weekdayOf(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : WEEKDAYS[d.getUTCDay()]!;
}

function shiftOf(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 && n <= 24 ? n : 8;
}

/**
 * One OT cell as the sheet wrote it -> extra-duty DAYS. Hours are divided by the
 * line's contract duty length (an 8-hour guard's "2:00" = 0.25 duty), duties stay
 * as they are. Same 4-decimal rule as every other duty count.
 */
export function otCellToDuties(amount: unknown, unit: unknown, shiftHours: number): number {
  const n = toNumber(amount);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const u = String(unit ?? "").trim().toLowerCase();
  const duties = u === "h" || u.startsWith("hour") || u === "hr" ? n / shiftOf(shiftHours) : n;
  return roundDutyDays(Math.min(2, duties));
}

/** A printed OT total in hours ("57:10", "22 HRS", "7.30") -> duties for the line. */
export function otTotalHoursToDuties(value: unknown, shiftHours: number): number | null {
  if (value == null) return null;
  const raw = String(value).trim().toLowerCase();
  if (!raw) return null;
  const hm = raw.match(/(\d+)\s*[:\-]\s*(\d{1,2})/);
  const hours = hm ? Number(hm[1]) + Number(hm[2]) / 60 : Number(raw.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(hours)) return null;
  return roundDutyDays(hours / shiftOf(shiftHours));
}

function toBoolean(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "true" || normalized === "yes" || normalized === "y";
  }
  return Boolean(value);
}

function toDayNumber(value: unknown) {
  if (value == null) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.max(0, value) : null;
  }
  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw) return null;
    const mixed = raw.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
    if (mixed) {
      const days = Number(mixed[1]);
      const hours = Number(mixed[2]);
      if (Number.isFinite(days) && Number.isFinite(hours)) {
        return Math.max(0, days + hours / 8);
      }
    }
    const cleaned = raw.replace(/[^\d.\-]/g, "");
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.max(0, num) : null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, num) : null;
}

export async function runAttendanceOcr(data: AttendanceOcrInput): Promise<AttendanceOcrResult> {
  return runAttendanceOcrInternal(data);
}

async function runAttendanceOcrInternal(
  data: AttendanceOcrInput,
  modelIds?: readonly string[],
): Promise<AttendanceOcrResult> {
  // Company Google Gemini key only — billed to the company's Google account.
  if (!aiKeyConfigured()) {
    throw new Error(
      "Sheet reading is not available: the Google Gemini key is not configured.",
    );
  }

  // One numbered entry per distinct person. The model outputs the NUMBER, never
  // an identifier, so no row can be lost to a mis-copied UUID.
  const numberedEmployees: Array<{ id: string; designation_id: string | null; shift: number }> = [];
  const numberByCandidate = new Map<string, number>();
  const employeeLines: string[] = [];
  for (const e of data.employees) {
    if (numberByCandidate.has(e.id)) continue;
    numberedEmployees.push({ id: e.id, designation_id: e.designation_id ?? null, shift: shiftOf(e.shift_hours) });
    const number = numberedEmployees.length;
    numberByCandidate.set(e.id, number);
    employeeLines.push(
      `${number}. ${e.name}${e.employee_code ? ` | code=${e.employee_code}` : ""}${e.designation ? ` | designation=${e.designation}` : ""} | duty=${shiftOf(e.shift_hours)}h`,
    );
  }
  const employeeList = employeeLines.join("\n");
  const codeList = data.codes.map((c) => `${c.code} = ${c.label}`).join(", ");
  const dateList = datesForPrompt(data.dates);

  const promptText = `Codes: ${codeList}\nDates (in day-column order as printed): ${dateList}\nEmployees (use the leading number in "e"):\n${employeeList}\n\nRead every visible cell for the rows printed on this sheet, map columns to dates by their printed day number, compare each row with its printed P Days / OT / T Days totals, then return the JSON object described in your instructions. JSON only.`;


  const readOnce = (prompt: string, models: readonly string[] | undefined) => runVision((model) =>
    generateText({
      model,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "text" as const, text: prompt },
            {
              type: "image" as const,
              image: (() => {
                const m = data.imageDataUrl.match(/^data:[^;]+;base64,(.+)$/);
                if (!m) return new URL(data.imageDataUrl);
                const b64 = m[1]!;
                return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
              })(),
            },
          ],
        },
      ],
      temperature: 0,
      // Our own runVision loop owns retries and model fallback, so the SDK must
      // not silently replay the same busy model for minutes first.
      maxRetries: 0,
    }),
    models,
  );

  // TWICE-REVIEW — a second, independent reading made column by column runs alongside the
  // first. Cells the two readings agree on are saved; a cell they disagree on is returned
  // as unclear (left blank, marked red for a person) instead of being saved wrong.
  const crossRead = readOnce(
    `${promptText}\n\nWork COLUMN BY COLUMN: take each printed day number in turn, go down that column and read the mark of every row in it before moving to the next day. Then assemble the same JSON.`,
    modelIds,
  ).catch(() => null);
  let { text } = await readOnce(promptText, modelIds);
  // A dim, tilted or soft photo sometimes gets "nothing visible" back in a second or two. Ask once
  // more (other model first) before telling the officer the sheet could not be read.
  const looksEmpty = (t: string) => {
    try {
      const o = extractJsonObject(t);
      const r = Array.isArray(o.r) ? o.r : Array.isArray(o.rows) ? o.rows : [];
      return r.length === 0;
    } catch {
      return true;
    }
  };
  if (looksEmpty(text)) {
    const order = modelIds && modelIds.length > 1 ? [...modelIds].reverse() : ["gemini-3.5-flash", "gemini-3.6-flash"];
    const retry = await readOnce(
      `${promptText}\n\nThis photo IS an attendance sheet and it is readable even if it is dim, soft or slightly tilted. Find the day-number header row, then read every row's cells. Only report visible_days=0 if there is truly no table in the image.`,
      order,
    ).catch(() => null);
    if (retry && !looksEmpty(retry.text)) text = retry.text;
  }

  // SECOND LOOK — rows whose read present days disagree with the P Days printed on the
  // sheet are almost always a shifted column or a missed mark. Ask once more for those
  // rows only, keeping the corrected reply only when it agrees better with the paper.
  const first = rowCountMismatches(text);
  if (first.rows.length > 0) {
    const numbers = first.rows.map((m) => m.e);
    const lines = first.rows.map((m) => `e=${m.e}: ${m.read} present days read, ${m.printed} printed`).join("; ");
    const recheck = await readOnce(
      `${promptText}\n\nONLY THESE ROWS need a second look; their marks do not add up to the P Days on the sheet: ${lines}.\nFor each, go across the day columns one by one from the printed day-number header and correct a shifted, missed, extra or misread cell that you can see. The paper's own total may be the mistake, or may have been misread: if the marks are right, return them unchanged and never invent a mark to reach the total. Return the same JSON format with ONLY these rows in "r" and "s".\nFirst reading of these rows: ${rowsOnly(text, numbers)}`,
      modelIds,
    ).catch(() => null);
    if (recheck) text = mergeRecheckedRows(text, recheck.text, numbers);
  }

  const output = extractJsonObject(text);
  const crossText = (await crossRead)?.text ?? null;
  const crossCells = crossText ? readCellMap(crossText) : null;
  const mainCells = readCellMap(text);
  /** A usable second reading: it read rows, and at least half its cells agree (else it misread the sheet as a whole). */
  const crossUsable = (() => {
    if (!crossCells || !mainCells || crossCells.size === 0) return false;
    let same = 0;
    for (const [k, v] of mainCells) if (crossCells.get(k) === v) same++;
    return same >= Math.max(mainCells.size, crossCells.size) * 0.5;
  })();
  const disputed = new Set<string>();
  if (crossUsable && crossCells && mainCells) {
    for (const k of new Set([...mainCells.keys(), ...crossCells.keys()])) {
      if (mainCells.get(k) !== crossCells.get(k)) disputed.add(k);
    }
  }

  const validIds = new Set(data.employees.map((e) => e.id));
  const validPairs = new Set(data.employees.map((e) => `${e.id}|${e.designation_id ?? ""}`));
  const primaryDesigByCand = new Map<string, string | null>();
  for (const e of data.employees) {
    if (!primaryDesigByCand.has(e.id)) {
      primaryDesigByCand.set(e.id, e.designation_id ?? null);
    }
  }
  const validDates = new Set(data.dates);
  const shiftByCandidate = new Map(numberedEmployees.map((e) => [e.id, e.shift] as const));
  const validCodeMap = new Map(data.codes.map((c) => [c.code.trim().toUpperCase(), c.code]));

  const notesStr = String(output.n ?? output.notes ?? "");

  /** Resolve an employee number (1-based) back to its candidate + designation. */
  const resolveNumber = (value: unknown) => {
    const num = Math.round(toNumber(value));
    if (!Number.isFinite(num) || num < 1 || num > numberedEmployees.length) return null;
    return numberedEmployees[num - 1] ?? null;
  };

  const compactGroups = Array.isArray(output.r) ? output.r : [];
  /** Each row's name / ID exactly as written, for the name check on the page. */
  const sheetNames: Array<{ candidate_id: string; name: string | null; code: string | null }> = [];
  /** Lines whose OT the sheet writes in hours — their printed OT total is hours too. */
  const hoursRows = new Set<string>();
  /** Lines with an OT amount no one could work: the sheet wrote clock times there. */
  const clockRows = new Set<string>();
  const compactRows: Array<Record<string, unknown>> = [];
  for (const group of compactGroups) {
    const numberValue = Array.isArray(group)
      ? group[0]
      : (group as { e?: unknown } | null)?.e;
    const cells = Array.isArray(group) ? group[1] : (group as { c?: unknown } | null)?.c;
    const resolved = resolveNumber(numberValue);
    if (!resolved || !Array.isArray(cells)) continue;
    if (!Array.isArray(group) && group && typeof group === "object") {
      const g = group as { w?: unknown; i?: unknown };
      const written = typeof g.w === "string" ? g.w.trim() : "";
      const code = g.i == null ? "" : String(g.i).trim();
      if ((written || code) && !sheetNames.some((x) => x.candidate_id === resolved.id))
        sheetNames.push({ candidate_id: resolved.id, name: written || null, code: code || null });
    }
    for (const cell of cells) {
      const isArr = Array.isArray(cell);
      const c = cell as { entry_date?: unknown; code?: unknown; ot?: unknown; confident?: unknown };
      const arr = isArr ? (cell as unknown[]) : null;
      // New shape: [date, code, ot_amount, ot_unit, confident]; older replies: [date, code, ot_days, confident].
      const withUnit = arr ? arr.length >= 5 || typeof arr[3] === "string" : false;
      const otDuties = arr
        ? otCellToDuties(arr[2], withUnit ? arr[3] : "d", resolved.shift)
        : otCellToDuties(c?.ot, (c as { ot_unit?: unknown } | null)?.ot_unit ?? "d", resolved.shift);
      const inHours = !!arr && withUnit && String(arr[3] ?? "").trim().toLowerCase().startsWith("h") && toNumber(arr[2]) > 0;
      if (inHours) {
        hoursRows.add(resolved.id);
        if (impossibleOtHours(toNumber(arr![2]), String(arr![1] ?? ""), resolved.shift)) clockRows.add(resolved.id);
      }
      const entryDate = arr ? arr[0] : c?.entry_date;
      const cellKey = `${Math.round(toNumber(numberValue))}|${String(entryDate ?? "")}`;
      const agreed = !disputed.has(cellKey);
      disputed.delete(cellKey);
      compactRows.push({
        candidate_id: resolved.id,
        designation_id: resolved.designation_id ?? "",
        entry_date: entryDate,
        code: arr ? arr[1] : c?.code,
        ot_hours: otDuties,
        confident: agreed && toBoolean(arr ? (withUnit ? arr[4] : arr[3]) : c?.confident),
        disputed: !agreed,
        in_hours: inHours,
      });
    }
  }
  for (const key of disputed) {
    const [num, entry_date] = key.split("|");
    const resolved = resolveNumber(num);
    if (resolved) compactRows.push({ candidate_id: resolved.id, designation_id: resolved.designation_id ?? "", entry_date, code: "", ot_hours: 0, confident: false, disputed: true });
  }
  const rows = compactRows.length > 0 ? compactRows : Array.isArray(output.rows) ? output.rows : [];
  const cleanedRows: AttendanceOcrRow[] = [];
  const seenCell = new Map<string, AttendanceOcrRow>();
  for (const r of rows) {
    const candidate_id = String((r as { candidate_id?: unknown }).candidate_id ?? "");
    const desigRaw = String((r as { designation_id?: unknown }).designation_id ?? "").trim();
    const entry_date = String((r as { entry_date?: unknown }).entry_date ?? "");
    const codeRaw = String((r as { code?: unknown }).code ?? "").trim();
    const ot = toNumber((r as { ot_hours?: unknown }).ot_hours ?? 0);
    const confidentRaw = toBoolean((r as { confident?: unknown }).confident);

    if (!validIds.has(candidate_id) || !validDates.has(entry_date)) continue;
    let designation_id: string | null = null;
    if (desigRaw && validPairs.has(`${candidate_id}|${desigRaw}`)) {
      designation_id = desigRaw;
    } else if (validPairs.has(`${candidate_id}|`)) {
      designation_id = null;
    } else {
      designation_id = primaryDesigByCand.get(candidate_id) ?? null;
    }
    const code = codeRaw === "" ? "" : (validCodeMap.get(codeRaw.toUpperCase()) ?? "");
    const codeValid = codeRaw === "" || code !== "";
    const ot_hours = Number.isFinite(ot) ? Math.max(0, Math.min(2, ot)) : 0;
    const isDisputed =
      (r as { disputed?: unknown }).disputed === true ||
      ((r as { in_hours?: unknown }).in_hours === true && clockRows.has(candidate_id));
    // A mark the reader saw but could not name comes back as "" + not confident (or as an unknown
    // code): it must reach the person as an unclear cell. Only a truly empty cell is dropped.
    if (!code && ot_hours <= 0 && !isDisputed && codeRaw === "" && confidentRaw) continue;
    // The same person on two printed rows with a mark on the same day in both: one line can hold
    // only one of them, so a person decides.
    const cellKey = `${candidate_id}|${designation_id ?? ""}|${entry_date}`;
    const twice = seenCell.get(cellKey);
    if (twice) {
      twice.confident = false;
      continue;
    }
    const cleaned: AttendanceOcrRow = {
      candidate_id,
      designation_id,
      entry_date,
      code,
      ot_hours,
      // A blank attendance cell with OT under it is a real extra-duty-only day, not an unread mark.
      confident: !isDisputed && confidentRaw && codeValid && (code !== "" || (codeRaw === "" && ot_hours > 0)),
    };
    seenCell.set(cellKey, cleaned);
    cleanedRows.push(cleaned);
  }

  const compactSummaries = Array.isArray(output.s)
    ? output.s
        .map((item) => {
          const isArr = Array.isArray(item);
          const o = item as { e?: unknown; p?: unknown; o?: unknown; t?: unknown; k?: unknown } | null;
          const resolved = resolveNumber(isArr ? (item as unknown[])[0] : o?.e);
          if (!resolved) return null;
          return {
            candidate_id: resolved.id,
            designation_id: resolved.designation_id ?? "",
            p_days: isArr ? (item as unknown[])[1] : o?.p,
            ot_days: isArr ? (item as unknown[])[2] : o?.o,
            t_days: isArr ? (item as unknown[])[3] : o?.t,
            confident: isArr ? (item as unknown[])[4] : o?.k,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : [];
  const summaryItems = compactSummaries.length > 0
    ? compactSummaries
    : Array.isArray(output.row_summaries) ? output.row_summaries : [];
  const cellsOf = (candidate_id: string): CheckCell[] =>
    cleanedRows.filter((c) => c.candidate_id === candidate_id).map((c) => ({ code: c.code, ot: c.ot_hours }));
  const summaries = summaryItems.length > 0
    ? summaryItems
        .map((item) => {
          const summary = item as {
            candidate_id?: unknown;
            designation_id?: unknown;
            p_days?: unknown;
            ot_days?: unknown;
            t_days?: unknown;
            confident?: unknown;
          };
          const candidate_id = String(summary.candidate_id ?? "");
          if (!validIds.has(candidate_id)) return null;
          const desigRaw = String(summary.designation_id ?? "").trim();
          let designation_id: string | null = null;
          if (desigRaw && validPairs.has(`${candidate_id}|${desigRaw}`)) {
            designation_id = desigRaw;
          } else if (validPairs.has(`${candidate_id}|`)) {
            designation_id = null;
          } else {
            designation_id = primaryDesigByCand.get(candidate_id) ?? null;
          }
          const cells = cellsOf(candidate_id);
          const shift = shiftByCandidate.get(candidate_id) ?? 8;
          const otRead = countRow(cells).ot;
          const otHours = hoursRows.has(candidate_id) ? printedOtInDuties(summary.ot_days, shift, otRead) : null;
          // "7.4" beside an OT total of "2.4" is 7 duties 4 hours as well.
          const tDays = otHours?.dutiesDotHours
            ? printedOtInDuties(summary.t_days, shift, countRow(cells).present + otRead)?.duties ?? null
            : toDayNumber(summary.t_days);
          return {
            candidate_id,
            designation_id,
            p_days: toDayNumber(summary.p_days),
            ot_days: hoursRows.has(candidate_id) ? otHours?.duties ?? null : toDayNumber(summary.ot_days),
            t_days: tDays == null ? null : dutyTotalWithoutOffs(tDays, cells),
            confident: toBoolean(summary.confident),
          } satisfies AttendanceOcrRowSummary;
        })
        .filter((item): item is AttendanceOcrRowSummary => item !== null)
    : [];

  const unmatchedRaw = Array.isArray(output.u) ? output.u : output.unmatched_names;
  const unmatched = Array.isArray(unmatchedRaw)
    ? unmatchedRaw.map((n) => String(n)).slice(0, 50)
    : [];

  // Reconcile visible cells against the handwritten total. Preserve the actual
  // cells when the paper contradicts itself and report the row-level conflict;
  // never replace visible attendance with blanks to force a handwritten total.
  const reconcileNotes: string[] = [];
  for (const summary of summaries) {
    if (!summary.confident || summary.p_days == null) continue;
    const cells = cleanedRows.filter((r) => r.candidate_id === summary.candidate_id);
    if (cells.length === 0) continue;
    const checked = cells.map((c) => ({ code: c.code, ot: c.ot_hours }));
    if (readsShort(checked, summary.p_days)) {
      // Fewer present days than the paper prints: the missing ones can only be among the
      // cells read as weekly off (a worked Sunday read as "off" is the usual slip). Return
      // those as unclear so a person checks them, rather than saving them as WO.
      for (const cell of cells) {
        if (isOffCode(cell.code) && !(cell.ot_hours > 0)) cell.confident = false;
      }
    }
    if (presentGap(checked, summary.p_days) > 0.01) {
      reconcileNotes.push(
        `row_check_failed candidate=${summary.candidate_id} read=${countRow(checked).present} printed=${summary.p_days}`,
      );
    }
  }
  if (clockRows.size) reconcileNotes.push(`clock_times_in_ot_line=${clockRows.size}`);

  return {
    rows: cleanedRows,
    row_summaries: summaries,
    unmatched_names: unmatched,
    sheet_names: sheetNames,
    notes: [notesStr, ...reconcileNotes].filter(Boolean).join(" | "),
  };
}

/** Which way a sideways photo must be turned (clockwise degrees). Any failure = leave it as it is. */
export async function readSheetTurn(imageDataUrl: string): Promise<{ turn: 0 | 90 | 180 | 270 }> {
  const m = imageDataUrl.match(/^data:[^;]+;base64,(.+)$/);
  if (!m || !aiKeyConfigured()) return { turn: 0 };
  const { text } = await runVision((model) =>
    generateText({
      model,
      temperature: 0,
      maxRetries: 0,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text" as const,
              text: "This photo shows a printed attendance sheet that may lie sideways. Which edge of the PHOTO does the TOP of the sheet (its printed title and day-number header) face? Go by the printed text, not the handwriting. Answer with one word: top, right, bottom or left.",
            },
            { type: "image" as const, image: Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0)) },
          ],
        },
      ],
    }),
  );
  return { turn: turnForTopEdge(text) };
}
