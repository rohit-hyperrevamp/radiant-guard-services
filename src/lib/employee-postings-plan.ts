type Posting = { unit_id: string; designation_id: string | null };

/**
 * What "Billing type & postings" has to change. Only what the user changed is sent: the home site moves only when
 * the billing type or the first posting changed, and every other site, post and duty length stays as it is.
 */
export function postingSavePlan(a: {
  wasNonBillable: boolean; nonBillable: boolean;
  /** Home site on the employee record. */
  homeUnit: string | null;
  /** Radiant office a non-billable person is paid from. */
  officeUnit: string;
  mainDesignation: string; oldMainDesignation: string | null;
  original: Posting[]; postings: Posting[];
}) {
  const typeChanged = a.wasNonBillable !== a.nonBillable;
  const was = new Map(a.original.map((p) => [p.unit_id, p]));
  const keep = new Set(a.postings.map((p) => p.unit_id));
  const removed = a.original.filter((p) => !keep.has(p.unit_id)).map((p) => p.unit_id);
  // Back to billable: the office is no longer where this person is posted.
  if (typeChanged && !a.nonBillable && a.officeUnit && !keep.has(a.officeUnit)) removed.push(a.officeUnit);

  const firstChanged = a.postings[0]?.unit_id !== a.original[0]?.unit_id;
  const homeUnit = a.nonBillable ? (typeChanged ? a.officeUnit : a.homeUnit === a.officeUnit ? a.homeUnit : a.officeUnit)
    : typeChanged || firstChanged ? a.postings[0]?.unit_id ?? a.homeUnit : a.homeUnit;
  const edited = (p: Posting) => !was.has(p.unit_id) || was.get(p.unit_id)!.designation_id !== p.designation_id;
  const changedLines = a.postings.filter(edited);
  const homeMoved = typeChanged || homeUnit !== a.homeUnit;
  const homePostChanged = a.nonBillable && a.mainDesignation !== a.oldMainDesignation;
  const changesPostings = removed.length > 0 || changedLines.length > 0 || homeMoved || homePostChanged;

  // The save makes the first line the main site, so the home site always leads.
  const line = (p: Posting) => ({ unit_id: p.unit_id, designation_id: p.designation_id, changed: edited(p) });
  const lines = a.nonBillable
    ? [{ unit_id: a.officeUnit, designation_id: a.mainDesignation as string | null, changed: homePostChanged || homeMoved }, ...a.postings.map(line)]
    : a.postings.map(line);
  return { homeUnit, removed, lines: changesPostings ? lines : [], changesPostings };
}
