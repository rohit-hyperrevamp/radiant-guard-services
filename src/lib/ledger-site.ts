/**
 * Money written for a person without naming a client (addition, deduction) counts at their home client only,
 * so someone who works at two clients is never paid or charged twice for one entry.
 */
export const countsAtThisSite = (row: { unit_id?: string | null; candidate_id: string }, homeHere: ReadonlySet<string>): boolean =>
  !!row.unit_id || homeHere.has(String(row.candidate_id));
