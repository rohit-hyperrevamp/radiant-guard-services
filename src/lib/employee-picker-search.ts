import { rankBySearch, serverSearchWords } from "./search-match";

/** Numeric input may be an employee ID or a phone number, never phone-only. */
export function employeePickerSearchFilters(term: string, extraFields: readonly string[] = []): string[] {
  const extra = (value: string) => extraFields.map((field) => `,${field}.ilike.%${value}%`).join("");
  const digits = term.replace(/\D/g, "");
  if (digits.length >= 4 && /^[\d\s+()-]+$/.test(term.trim())) {
    const phone = digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits;
    return [`employee_code.ilike.%${digits}%,mobile.ilike.%${phone}%${extra(digits)}`];
  }
  return serverSearchWords(term).map(
    (word) => `full_name.ilike.%${word}%,employee_code.ilike.%${word}%,mobile.ilike.%${word}%${extra(word)}`,
  );
}

/**
 * The typed text when it can be an employee ID ("28199", "TEMP001"), else null. A limited name / phone
 * search can cut the exact ID off its list, so IDs starting with this are asked for separately.
 */
export function employeeCodePrefix(term: string): string | null {
  const t = term.trim();
  return /^[a-z0-9-]{1,20}$/i.test(t) && /\d/.test(t) ? t : null;
}

type Found = { id: string; employee_code: string | null; full_name: string | null; mobile?: string | null };

/** One list from both searches: the exact employee ID first, then best matches, nobody twice or lost. */
export function mergeEmployeeMatches<T extends Found>(
  term: string,
  byCode: readonly T[],
  bySearch: readonly T[],
  groupOf?: (row: T) => number,
): T[] {
  const rows = [...new Map([...bySearch, ...byCode].map((r) => [r.id, r])).values()];
  const ranked = rankBySearch(rows, term, (r) => [r.employee_code, r.full_name, r.mobile], groupOf);
  const code = term.trim().toLowerCase();
  const exact = rows.filter((r) => code !== "" && r.employee_code?.trim().toLowerCase() === code);
  return [...new Set([...exact, ...ranked, ...rows])];
}
