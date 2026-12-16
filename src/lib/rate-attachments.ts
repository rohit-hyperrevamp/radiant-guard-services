/**
 * Which rate-structure files belong to a rate period (owner 17-Dec): the contract view shows, for the period
 * picked in the rate dropdown, the client rate sheets attached to the contract (contract_copies doc_kind
 * 'contract', dated by review_period "YYYY-MM" = the payroll month the sheet was checked for) and the role's
 * billing / salary proofs (contract_structure_proofs, dated by effective_from). Older periods show the files of
 * their time; the current period shows the latest.
 */
export type RateCopy = { id: string; review_period: string | null; created_at?: string | null };
export type RateProof = { id: string; kind: string; effective_from: string | null; created_at?: string | null };

const day = (s: string | null | undefined) => (s ? String(s).slice(0, 10) : null);

/**
 * The day a copy speaks for: the 10th of its review month (inside that payroll period for calendar,
 * 21-to-20 and 26-to-25 windows alike), else the upload day.
 */
export function copyAnchor(c: RateCopy): string | null {
  if (c.review_period && /^\d{4}-\d{2}$/.test(c.review_period)) return `${c.review_period}-10`;
  return day(c.created_at);
}

/**
 * Copies for the period [from, to]: those whose anchor falls inside it; when none does, the latest one dated on
 * or before the period end (the sheet still in force), else nothing. Newest first.
 */
export function copiesForPeriod<T extends RateCopy>(copies: T[], from: string | null, to: string | null): T[] {
  const lo = day(from) ?? "0000-01-01", hi = day(to) ?? "9999-12-31";
  const dated = copies.map((c) => ({ c, at: copyAnchor(c) ?? "0000-01-01" })).sort((a, b) => b.at.localeCompare(a.at));
  const inside = dated.filter((x) => x.at >= lo && x.at <= hi).map((x) => x.c);
  if (inside.length) return inside;
  const before = dated.find((x) => x.at < lo);
  return before ? [before.c] : [];
}

/** The role's proof of one kind in force at the period: the latest effective_from on or before its end (undated counts as always). */
export function proofForPeriod<T extends RateProof>(proofs: T[], kind: string, to: string | null): T | null {
  const hi = day(to) ?? "9999-12-31";
  const mine = proofs
    .filter((p) => p.kind === kind && (day(p.effective_from) ?? "0000-01-01") <= hi)
    .sort((a, b) =>
      (day(b.effective_from) ?? "0000-01-01").localeCompare(day(a.effective_from) ?? "0000-01-01") ||
      String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
    );
  return mine[0] ?? null;
}
