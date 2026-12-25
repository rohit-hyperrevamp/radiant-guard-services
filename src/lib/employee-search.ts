/** Employee searches answered by the database: pickers never download the directory. */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { namesLookAlike, nameTokens } from "@/lib/deduction-attendance-check";
import { employeeCodePrefix, employeePickerSearchFilters, mergeEmployeeMatches } from "@/lib/employee-picker-search";
import { fetchInChunks } from "@/lib/supabase-batch";

export type EmployeeLite = { id: string; full_name: string; employee_code: string; mobile: string };
/**
 * Who a picker may offer. `coded` = anyone with an employee ID, whatever their status (Additions);
 * `working` = active or approved people only (Deductions).
 */
export type PickRule = "coded" | "working";

export const EMPLOYEE_LITE_COLS = "id,full_name,employee_code,mobile";
type Row = { id: string; full_name: string | null; employee_code: string | null; mobile?: string | null };

/**
 * Searches people by name (any word order), employee ID or phone. `apply` adds the caller's own rules and
 * runs on both reads, so the separate employee-ID read never offers anyone the main one would not.
 */
export async function searchCandidates<T extends Row>(options: {
  term: string;
  select: string;
  limit: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apply?: (query: any) => any;
  groupOf?: (row: T) => number;
  /** Other text columns the words may be in, beside name, employee ID and phone. */
  extraFields?: string[];
}): Promise<T[]> {
  const { term, select, limit, apply = (q) => q, groupOf, extraFields } = options;
  const base = () => apply(supabase.from("candidates").select(select));
  let search = base();
  for (const filter of employeePickerSearchFilters(term, extraFields)) search = search.or(filter);
  const code = employeeCodePrefix(term);
  const [found, coded] = await Promise.all([
    search.order("full_name").order("id").limit(limit),
    code ? base().ilike("employee_code", `${code}%`).order("employee_code").order("id").limit(10) : { data: [], error: null },
  ]);
  if (found.error) throw found.error;
  if (coded.error) throw coded.error;
  return mergeEmployeeMatches<T>(term, (coded.data ?? []) as T[], (found.data ?? []) as T[], groupOf);
}

const toLite = (r: Row): EmployeeLite => ({
  id: r.id,
  full_name: r.full_name ?? "",
  employee_code: r.employee_code ?? "",
  mobile: r.mobile ?? "",
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const pickRuleFilter = (rule: PickRule) => (q: any) =>
  rule === "coded" ? q.not("employee_code", "is", null) : q.in("status", ["approved", "active"]);

export async function fetchEmployeesByIds(ids: string[]): Promise<Map<string, EmployeeLite>> {
  const rows = await fetchInChunks<Row>(ids, (chunk, from, to) =>
    supabase.from("candidates").select(EMPLOYEE_LITE_COLS).in("id", chunk).order("id").range(from, to),
  );
  return new Map(rows.map((r) => [r.id, toLite(r)]));
}

/** Names and employee IDs of the people already picked. */
export function useEmployeesByIds(ids: string[]) {
  const key = [...ids].sort();
  return useQuery({
    queryKey: ["employees-by-id", key],
    enabled: key.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: (previous) => previous,
    queryFn: () => fetchEmployeesByIds(key),
  });
}

/** Working people whose name looks like this one (first 15, A–Z) — the usual duplicate-record trap. */
export async function fetchLookAlikes(person: EmployeeLite): Promise<EmployeeLite[]> {
  const filter = lookAlikeFilter(person.full_name);
  if (!filter) return [];
  const { data, error } = await pickRuleFilter("working")(supabase.from("candidates").select(EMPLOYEE_LITE_COLS))
    .or(filter)
    .order("full_name")
    .order("id")
    .limit(1000);
  if (error) throw error;
  return ((data ?? []) as Row[])
    .map(toLite)
    .filter((e) => e.id !== person.id && namesLookAlike(e.full_name, person.full_name))
    .slice(0, 15);
}

/** Narrows the look-alike read to names sharing two words, or a one-word name; namesLookAlike decides. */
export function lookAlikeFilter(name: string): string {
  const words = [...new Set(nameTokens(name))].slice(0, 6);
  if (words.length <= 1) return words.map((w) => `full_name.ilike.%${w}%`).join();
  const pairs = words.flatMap((a, i) => words.slice(i + 1).map((b) => `and(full_name.ilike.%${a}%,full_name.ilike.%${b}%)`));
  // One-word names, also with an initial: "Ravi", "Ravi K", "K Ravi".
  const single = words.flatMap((w) => [w, `${w} _`, `_ ${w}`].map((v) => `full_name.ilike.${v}`));
  return [...pairs, ...single].join();
}
