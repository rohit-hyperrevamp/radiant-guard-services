type EmploymentState = { is_enabled?: boolean | null; status?: string | null; offboarded_at?: string | null };
type Candidate = EmploymentState & { id: string; unit_id: string | null };

/** Statuses whose saved attendance can count (applicants and rejected joiners never do). */
export const SHEET_STATUSES = ["active", "approved", "inactive"] as const;

/** Working here now: enabled and active / approved. */
export function isCurrentEmployee(c: EmploymentState): boolean {
  return c.is_enabled === true && (c.status === "active" || c.status === "approved");
}

const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Last day (India date) that counts for someone who has left; null = no limit
 * (still employed, or no leaving date recorded).
 */
export function leavingDay(c: EmploymentState): string | null {
  if (isCurrentEmployee(c) || !c.offboarded_at) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(c.offboarded_at)) return c.offboarded_at;
  const at = Date.parse(c.offboarded_at);
  return Number.isNaN(at) ? null : new Date(at + INDIA_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * People whose saved attendance counts at this site: assigned here (home,
 * posting or scope), whether still employed or switched off since. Days worked
 * before leaving stay paid and billed (owner 24-Dec) — see `dropDaysAfterLeaving`.
 */
export function visibleAttendanceCandidateIds(
  unitId: string,
  candidates: Candidate[],
  linkedIds: Iterable<string>,
  scopedIds: Iterable<string>,
): string[] {
  const assigned = new Set([...linkedIds, ...scopedIds]);
  return candidates
    .filter((c) => SHEET_STATUSES.some((s) => s === c.status) && (c.unit_id === unitId || assigned.has(c.id)))
    .map((c) => c.id);
}

/** Saved days without the ones dated after a person's leaving day. */
export function dropDaysAfterLeaving<E extends { candidate_id: string; entry_date: string }>(
  entries: E[],
  people: Iterable<EmploymentState & { id: string }>,
): E[] {
  const last = new Map<string, string>();
  for (const p of people) {
    const day = leavingDay(p);
    if (day) last.set(p.id, day);
  }
  if (!last.size) return entries;
  return entries.filter((e) => {
    const day = last.get(e.candidate_id);
    return !day || e.entry_date <= day;
  });
}
