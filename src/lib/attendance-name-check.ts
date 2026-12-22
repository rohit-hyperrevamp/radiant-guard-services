import { supabase } from "@/integrations/supabase/client";

/**
 * Attendance sheet name check (owner 22-Dec).
 *
 * The employee ID on a sheet row decides who the attendance belongs to. When the
 * name written on the sheet is not clearly the same person as the employee who
 * owns that ID (or a name match carries a different ID), the days still go to the
 * Radiant employee and the row is flagged with a "!" until someone confirms it.
 */

const parts = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3);

const partMatches = (a: string, b: string) =>
  a === b ||
  (a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4)) ||
  a.startsWith(b) ||
  b.startsWith(a);

/**
 * True when the two names are clearly the same person: one contains the other, or
 * every name part of the shorter name appears in the longer one (any order;
 * first four letters, so small handwriting slips pass). "Devendra Singh" vs
 * "Devendra Kumar" is NOT the same.
 */
export function namesClearlySame(sheetName: string, systemName: string): boolean {
  const a = sheetName.toLowerCase().replace(/[^a-z]/g, "");
  const b = systemName.toLowerCase().replace(/[^a-z]/g, "");
  if (!a || !b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  const pa = parts(sheetName);
  const pb = parts(systemName);
  if (!pa.length || !pb.length) return true;
  const [short, long] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
  return short.every((x) => long.some((y) => partMatches(x, y)));
}

const digits = (s: string | null | undefined) =>
  String(s ?? "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");

/** True when the sheet's ID is a different number from the employee's ID. */
export function codesDiffer(
  sheetCode: string | null | undefined,
  systemCode: string | null | undefined,
): boolean {
  const a = digits(sheetCode);
  const b = digits(systemCode);
  return !!a && !!b && a !== b;
}

export type NameCheck = {
  candidateId: string;
  sheetName: string | null;
  sheetCode: string | null;
  systemName: string | null;
  systemCode: string | null;
};

export type NameMismatchRow = {
  id: string;
  unit_id: string;
  period_start: string;
  period_end: string;
  candidate_id: string;
  sheet_name: string;
  sheet_code: string | null;
  system_name: string | null;
  system_code: string | null;
  created_at: string;
};

/** A check is a mismatch when the written name is not the same person, or the written ID differs. */
export function isNameMismatch(c: NameCheck): boolean {
  const nameOff =
    !!c.sheetName &&
    /[a-z]{3,}/i.test(c.sheetName) &&
    !!c.systemName &&
    !namesClearlySame(c.sheetName, c.systemName);
  return nameOff || codesDiffer(c.sheetCode, c.systemCode);
}

export const nameMismatchQueryKey = (unitId: string, start: string, end: string) =>
  ["attendance-name-mismatches", unitId, start, end] as const;

export async function fetchNameMismatches(
  unitId: string,
  start: string,
  end: string,
): Promise<NameMismatchRow[]> {
  const { data, error } = await supabase
    .from("attendance_name_mismatches" as never)
    .select(
      "id, unit_id, period_start, period_end, candidate_id, sheet_name, sheet_code, system_name, system_code, created_at",
    )
    .eq("unit_id", unitId)
    .eq("period_start", start)
    .eq("period_end", end);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as NameMismatchRow[];
}

/**
 * Record the outcome of one scan / import: people read cleanly lose an old flag,
 * mismatched people get (or keep) one. Returns the mismatches saved.
 */
export async function saveNameChecks(opts: {
  unitId: string;
  periodStart: string;
  periodEnd: string;
  checks: NameCheck[];
}): Promise<NameCheck[]> {
  const byPerson = new Map<string, NameCheck>();
  for (const c of opts.checks) {
    const prev = byPerson.get(c.candidateId);
    // A person listed twice: keep the mismatching reading.
    if (!prev || (!isNameMismatch(prev) && isNameMismatch(c))) byPerson.set(c.candidateId, c);
  }
  const all = Array.from(byPerson.values());
  const bad = all.filter(isNameMismatch);
  const clean = all.filter((c) => !isNameMismatch(c)).map((c) => c.candidateId);
  if (clean.length) {
    await supabase
      .from("attendance_name_mismatches" as never)
      .delete()
      .eq("unit_id", opts.unitId)
      .eq("period_start", opts.periodStart)
      .eq("period_end", opts.periodEnd)
      .in("candidate_id", clean);
  }
  if (bad.length) {
    const { error } = await supabase.from("attendance_name_mismatches" as never).upsert(
      bad.map((c) => ({
        unit_id: opts.unitId,
        period_start: opts.periodStart,
        period_end: opts.periodEnd,
        candidate_id: c.candidateId,
        sheet_name: c.sheetName || "(no name written)",
        sheet_code: c.sheetCode,
        system_name: c.systemName,
        system_code: c.systemCode,
      })) as never,
      { onConflict: "unit_id,period_start,period_end,candidate_id" },
    );
    if (error) throw new Error(error.message);
  }
  return bad;
}

/** "It's the same person" — clear the flag. */
export async function clearNameMismatch(id: string) {
  const { error } = await supabase
    .from("attendance_name_mismatches" as never)
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
}
