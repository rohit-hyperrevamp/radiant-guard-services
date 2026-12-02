/**
 * Cross-checks the identity on one imported attendance row.
 *
 * The sheet import resolves a row from the first cell that matches an employee on the muster
 * (ID or name). A mistyped ID can match a *different* person than the name written on the same
 * row (e.g. "44370 Chandan Yadav" keyed as 44340, another guard). Posting that row would pay
 * and bill the wrong guard, so the row is reported instead of imported.
 *
 * Returns a short reason when the row conflicts, otherwise null. Deliberately conservative:
 * only a cell that matches a different muster employee, or a Name-column value that shares no
 * name part with the matched employee, counts as a conflict.
 */
export type ImportIdentityRow = { candidateId: string; emp: { full_name?: string | null; employee_code?: string | null } };

const nameParts = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3);

/** True when two names plausibly refer to the same person (shared part, or one contains the other). */
export function namesPlausiblySame(a: string, b: string): boolean {
  const flatA = a.toLowerCase().replace(/[^a-z]/g, "");
  const flatB = b.toLowerCase().replace(/[^a-z]/g, "");
  if (!flatA || !flatB) return true;
  if (flatA.includes(flatB) || flatB.includes(flatA)) return true;
  const pa = nameParts(a);
  const pb = nameParts(b);
  if (!pa.length || !pb.length) return true;
  return pa.some((x) => pb.some((y) => x.slice(0, 4) === y.slice(0, 4)));
}

export function importRowIdentityConflict<T extends ImportIdentityRow>(
  row: unknown[],
  matched: T,
  matchCell: (normalized: string) => T | "ambiguous" | undefined,
  nameCol: number,
  norm: (s: string) => string,
): string | null {
  const label = (m: T) => `${m.emp.employee_code ? m.emp.employee_code + " " : ""}${m.emp.full_name ?? ""}`.trim();
  for (let c = 0; c < Math.min(row.length, 6); c++) {
    const v = row[c];
    if (v == null) continue;
    const n = norm(String(v).trim());
    if (!n) continue;
    const hit = matchCell(n);
    if (hit && hit !== "ambiguous" && hit.candidateId !== matched.candidateId) {
      return `ID and name point to different employees: ${label(matched)} / ${label(hit)}`;
    }
  }
  if (nameCol >= 0) {
    const written = String(row[nameCol] ?? "").trim();
    if (/[a-z]{3,}/i.test(written) && matched.emp.full_name && !namesPlausiblySame(written, matched.emp.full_name)) {
      return `name "${written}" does not match ${label(matched)} — check the employee ID`;
    }
  }
  return null;
}
