import { generateText } from "ai";

import type {
  MigrationSheetDay,
  MigrationSheetEmployee,
  MigrationSheetInput,
  MigrationSheetResult,
} from "./sheet-ocr-types";
import { runVision } from "./ai-provider.server";
import { datesForPrompt, otCellToDuties, SHEET_GRID_RULES, SHEET_MARK_RULES } from "./attendance-ocr-v2.server";
import {
  acceptRecheckedRow,
  countRow,
  disagreeingDates,
  impossibleOtHours,
  isOffCode,
  presentGap,
  readsShort,
  type CheckCell,
} from "./sheet-read-checks";

/**
 * Migration Utility sheet reader.
 *
 * Unlike the muster-roll reader (which matches an image against employees that
 * already exist), this reads a legacy attendance sheet for a unit whose
 * employees are NOT in the system yet. It returns the employees printed on the
 * sheet plus their day-wise attendance so the utility can create them.
 */

const SYSTEM_PROMPT = `You read printed or hand-written monthly attendance / muster-roll sheets from an Indian security-services company.
You are given the exact period dates, the allowed attendance codes and the allowed designations for the unit.

RULES:
1. Emit one entry per EMPLOYEE ROW visible on the sheet. Read the printed name, employee code (if any) and mobile number (if any).
2. VISIBLE DAYS ONLY — only emit a day cell you can actually see filled in. Never extrapolate or pattern-fill.
3. "code" must be one of the allowed codes, or "" for an extra-duty-only day.
4. Each day carries "ot" (the overtime amount, 0 when none) and "ot_unit" ("d" duties or "h" hours), read by the rules below.
${SHEET_GRID_RULES}${SHEET_MARK_RULES}
5. "p" is the row's PRINTED present-days total exactly as written on the sheet (the P / P Days / Total Present column), or null when the sheet has no such total.
6. "designation_id" must be copied verbatim from one of the allowed designations, matched on the designation written on the sheet. If only one designation is allowed, use it. If you cannot tell, use "".
7. Return ONLY one JSON object, no markdown fences, no prose.`;

/**
 * Printed-total check (same rule as the muster reader): when fewer present days are
 * read than the row's printed P total, some worked days were read as weekly off.
 * Those off cells are blanked (code "") and their dates returned as unclear, so they
 * are never saved as WO. Mutates `days`.
 */
export function flagOffCellsAgainstPrintedTotal(
  days: { entry_date: string; code: string; ot_hours?: number }[],
  printed: number | null,
): string[] {
  if (printed == null || !(printed > 0)) return [];
  if (!readsShort(days.map((d) => ({ code: d.code, ot: d.ot_hours ?? 0 })), printed)) return [];
  const out: string[] = [];
  for (const d of days) {
    // A worked weekly off (off mark + extra duty) is already counted as worked.
    if (isOffCode(d.code) && !((d.ot_hours ?? 0) > 0)) {
      out.push(d.entry_date);
      d.code = "";
    }
  }
  return out;
}

export type SheetPerson = Omit<MigrationSheetEmployee, "unclear_dates" | "printed_p"> & {
  printed_p: number | null;
  /** Days with a mark the reader could not name, or a clock time in the OT line. */
  unclear: string[];
};

/** One raw reply -> the people on the sheet, before any total check. */
export function parseSheetPeople(
  text: string,
  data: Pick<MigrationSheetInput, "dates" | "codes" | "designations">,
): { people: SheetPerson[]; notes: string } {
  const out = parseJson(text);
  const validDates = new Set(data.dates);
  const codeMap = new Map(data.codes.map((c) => [c.code.trim().toUpperCase(), c.code]));
  const desigById = new Map(data.designations.map((d) => [d.id, d.name]));
  const onlyDesig = data.designations.length === 1 ? data.designations[0]! : null;
  const shiftById = new Map(data.designations.map((d) => [d.id, d.shift_hours ?? 8] as const));
  const people: SheetPerson[] = [];
  for (const raw of Array.isArray(out.employees) ? out.employees : []) {
    const r = raw as Record<string, unknown>;
    const name = String(r.name ?? "").trim();
    if (!name) continue;
    const desigRaw = String(r.designation_id ?? "").trim();
    const designation_id = desigById.has(desigRaw) ? desigRaw : onlyDesig?.id ?? null;
    const shift = (designation_id && shiftById.get(designation_id)) || 8;
    const days: MigrationSheetDay[] = [];
    const unclear = new Set<string>();
    const hourDates: string[] = [];
    let clockTimes = false;
    for (const d of Array.isArray(r.days) ? r.days : []) {
      const dd = d as Record<string, unknown>;
      const entry_date = String(dd.entry_date ?? "").trim();
      if (!validDates.has(entry_date)) continue;
      const written = String(dd.code ?? "").trim();
      const code = codeMap.get(written.toUpperCase()) ?? "";
      if (written && !code) {
        unclear.add(entry_date);
        continue;
      }
      // Older replies carry ot_hours (already duties); new ones carry ot + ot_unit.
      const ot = dd.ot !== undefined ? otCellToDuties(dd.ot, dd.ot_unit, shift) : num(dd.ot_hours);
      if (ot > 0 && String(dd.ot_unit ?? "").trim().toLowerCase().startsWith("h")) {
        hourDates.push(entry_date);
        if (impossibleOtHours(num(dd.ot), code, shift)) clockTimes = true;
      }
      if (!code && !(ot > 0)) continue;
      days.push({ entry_date, code, ot_hours: ot });
    }
    if (clockTimes) for (const date of hourDates) unclear.add(date);
    people.push({
      name,
      employee_code: String(r.employee_code ?? "").trim(),
      mobile: String(r.mobile ?? "").replace(/\D/g, "").slice(-10),
      designation_id,
      designation_name: designation_id ? desigById.get(designation_id) ?? "" : "",
      days,
      printed_p: r.p == null || r.p === "" ? null : num(r.p),
      unclear: [...unclear],
    });
  }
  return { people, notes: String(out.notes ?? "") };
}

const cellsOf = (p: SheetPerson): Map<string, CheckCell> =>
  new Map(p.days.map((d) => [d.entry_date, { code: d.code, ot: d.ot_hours }]));

/** The same printed row in another reading: by ID, else by name; each row is used once. */
export function pairPeople(a: SheetPerson[], b: SheetPerson[]): Array<SheetPerson | null> {
  const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const free = new Set(b);
  const pairs: Array<SheetPerson | null> = a.map(() => null);
  const take = (match: (x: SheetPerson, y: SheetPerson) => boolean) =>
    a.forEach((x, i) => {
      if (pairs[i]) return;
      for (const y of free) {
        if (!match(x, y)) continue;
        pairs[i] = y;
        free.delete(y);
        return;
      }
    });
  take((x, y) => !!flat(x.employee_code) && flat(x.employee_code) === flat(y.employee_code) && flat(x.name) === flat(y.name));
  take((x, y) => !!flat(x.employee_code) && flat(x.employee_code) === flat(y.employee_code));
  take((x, y) => flat(x.name) === flat(y.name));
  // Same number of rows: a name spelled differently still sits on the same printed line.
  if (a.length === b.length) take((x, y) => a.indexOf(x) === b.indexOf(y));
  return pairs;
}

/**
 * Two independent readings: days they disagree on become unclear. A second reading that agrees
 * on less than half of the cells misread the sheet as a whole and is ignored. Mutates `people`.
 */
export function flagDisagreements(people: SheetPerson[], second: SheetPerson[]): boolean {
  const pairs = pairPeople(people, second);
  const diffs = people.map((p, i) => (pairs[i] ? disagreeingDates(cellsOf(p), cellsOf(pairs[i]!)) : null));
  let cells = 0;
  let same = 0;
  people.forEach((p, i) => {
    const total = pairs[i] ? new Set([...cellsOf(p).keys(), ...cellsOf(pairs[i]!).keys()]).size : p.days.length;
    cells += total;
    if (diffs[i]) same += total - diffs[i]!.length;
  });
  if (!cells || same < cells * 0.5) return false;
  people.forEach((p, i) => {
    for (const date of diffs[i] ?? []) if (!p.unclear.includes(date)) p.unclear.push(date);
  });
  return true;
}

const missesTotal = (p: SheetPerson) =>
  p.printed_p != null && p.printed_p > 0 && presentGap(cellsOf(p).values(), p.printed_p) > 0.01;

/** Take the re-read marks of rows that missed their printed total, when they explain it honestly. */
export function mergeRecheckedPeople(people: SheetPerson[], again: SheetPerson[]): SheetPerson[] {
  const wanted = people.filter(missesTotal);
  const pairs = pairPeople(wanted, again);
  return people.map((p) => {
    const redo = pairs[wanted.indexOf(p)];
    if (!redo) return p;
    const ok = acceptRecheckedRow(
      { cells: cellsOf(p), printed: p.printed_p! },
      { cells: cellsOf(redo), printed: redo.printed_p },
    );
    return ok ? { ...p, days: redo.days, printed_p: redo.printed_p, unclear: redo.unclear } : p;
  });
}

function stripFences(text: string) {
  const t = text.trim();
  if (!t.startsWith("```")) return t;
  return t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

function parseJson(text: string): Record<string, unknown> {
  const cleaned = stripFences(text);
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  }
  throw new Error("The sheet could not be read. Please try a clearer image.");
}

function num(value: unknown) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

export async function runMigrationSheetExtraction(
  data: MigrationSheetInput,
): Promise<MigrationSheetResult> {
  const verify = data.verify === true && (Boolean(data.imageDataUrl) || data.imageDataUrls?.length === 1);

  const prompt = [
    `Allowed attendance codes: ${data.codes.map((c) => `${c.code} = ${c.label}`).join(", ")}`,
    `Allowed designations (use the id verbatim):\n${data.designations.map((d) => `- id=${d.id} | ${d.name}${d.shift_hours ? ` | duty=${d.shift_hours}h` : ""}`).join("\n") || "- (none)"}`,
    `Period dates: ${datesForPrompt(data.dates)}`,
    `Return JSON exactly in this shape:`,
    `{"employees":[{"name":"","employee_code":"","mobile":"","designation_id":"","p":null,"days":[{"entry_date":"YYYY-MM-DD","code":"P","ot":0,"ot_unit":"d"}]}],"notes":"visible_days=NN"}`,
    ...(verify
      ? [`Whenever a rule above says confident=false, or a mark is visible but you cannot tell which code it is, use code "?" for that day: a person will mark it.`]
      : []),
  ].join("\n\n");

  const images = data.imageDataUrls?.length
    ? data.imageDataUrls
    : data.imageDataUrl
      ? [data.imageDataUrl]
      : [];
  const toImage = (url: string) => {
    const m = url.match(/^data:[^;]+;base64,(.+)$/);
    if (!m) return new URL(url);
    return Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0));
  };
  const content = images.length
    ? [
        {
          type: "text" as const,
          text:
            images.length > 1
              ? `${prompt}\n\nThere are ${images.length} page images of the SAME sheet. Read them all and merge into one employee list; if a row continues across pages, merge its day cells.`
              : prompt,
        },
        ...images.map((url) => ({ type: "image" as const, image: toImage(url) })),
      ]
    : [
        { type: "text" as const, text: prompt },
        {
          type: "text" as const,
          text: `Spreadsheet contents (tab-separated rows, exactly as in the uploaded file):\n\n${data.sheetText}`,
        },
      ];

  const read = async (extra?: string) => {
    const { text } = await runVision((model) =>
      generateText({
        model,
        system: SYSTEM_PROMPT,
        temperature: 0,
        messages: [{ role: "user", content: extra ? [...content, { type: "text" as const, text: extra }] : content }],
      }),
    );
    return parseSheetPeople(text, data);
  };

  // Second, independent reading, started together with the first so it adds little waiting.
  const crossRead = verify
    ? read(
        "Work COLUMN BY COLUMN: take each printed day number in turn, go down that column and read the mark of every row before moving to the next day. Then assemble the same JSON.",
      ).catch(() => null)
    : null;
  const main = await read();
  let people = main.people;

  const missed = verify ? people.filter(missesTotal) : [];
  if (missed.length) {
    const lines = missed.map(
      (p) => `${p.name}${p.employee_code ? ` (${p.employee_code})` : ""}: ${countRow(cellsOf(p).values()).present} present days read, ${p.printed_p} printed`,
    );
    const again = await read(
      `ONLY THESE ROWS need a second look; their marks do not add up to the printed total: ${lines.join("; ")}. Go across their day columns one by one from the printed day-number header and correct a shifted, missed, extra or misread cell that you can see. The paper's own total may be the mistake, or may have been misread: if the marks are right, return them unchanged and never invent a mark to reach the total. Return the same JSON with ONLY these rows.`,
    ).catch(() => null);
    if (again) people = mergeRecheckedPeople(people, again.people);
  }
  const second = await crossRead;
  if (second) flagDisagreements(people, second.people);

  const employees = people.map(({ unclear, ...p }): MigrationSheetEmployee => {
    // Printed-total check (same rule as the muster reader): fewer present days read
    // than the sheet prints means some worked days were read as weekly off. Those
    // off cells come back blank and listed as unclear, never saved as WO.
    const offs = flagOffCellsAgainstPrintedTotal(p.days, p.printed_p);
    const hold = new Set(unclear);
    return {
      ...p,
      days: p.days.filter((d) => !hold.has(d.entry_date) && (d.code || d.ot_hours > 0)),
      unclear_dates: [...new Set([...unclear, ...offs])].sort(),
    };
  });
  return { employees, notes: main.notes };
}
