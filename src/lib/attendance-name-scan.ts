import { isNameMismatch, type NameCheck } from "@/lib/attendance-name-check";

/**
 * Compare the names on the ATTACHED attendance sheet with the employees saved at the site
 * (owner 24-Dec). Reads only: attendance is never changed here. A sheet that is scanned or
 * imported gets this check anyway; this covers sheets that were only attached.
 */
export type SheetPerson = { id: string; name: string | null; code: string | null };

const digits = (v: unknown) =>
  String(v ?? "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");

/** Rows of a spreadsheet: the cell equal to an employee ID decides the person, the name is the text beside it. */
export function namesFromSheetRows(rows: unknown[][], people: SheetPerson[]): NameCheck[] {
  const byCode = new Map(people.filter((p) => digits(p.code)).map((p) => [digits(p.code), p]));
  const out: NameCheck[] = [];
  for (const row of rows) {
    const cells = (row ?? []).slice(0, 8).map((v) => String(v ?? "").trim());
    const at = cells.findIndex((c) => /^\D*\d{3,}\D*$/.test(c) && byCode.has(digits(c)));
    if (at < 0) continue;
    const person = byCode.get(digits(cells[at]))!;
    const isName = (c: string | undefined) => !!c && /[a-z]{3,}/i.test(c) && !/\d/.test(c);
    const sheetName = [...cells.slice(at + 1), ...cells.slice(0, at)].find(isName) ?? null;
    out.push(toCheck(person, sheetName, cells[at] ?? null));
  }
  return out;
}

export const toCheck = (p: SheetPerson, sheetName: string | null, sheetCode: string | null): NameCheck => ({
  candidateId: p.id,
  sheetName,
  sheetCode,
  systemName: p.name,
  systemCode: p.code,
});

/** One line for the toast after a check. */
export function nameCheckMessage(checks: NameCheck[], people: number): string {
  const read = new Set(checks.map((c) => c.candidateId)).size;
  const bad = new Set(checks.filter(isNameMismatch).map((c) => c.candidateId)).size;
  const rest = people - read;
  return `${read} name${read === 1 ? "" : "s"} compared with the sheet · ${bad ? `${bad} different (marked !)` : "all match"}${rest > 0 ? ` · ${rest} not found on the sheet` : ""}`;
}
