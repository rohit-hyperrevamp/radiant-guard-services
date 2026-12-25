/** Undo for the last attendance marking: only when putting it back restores exactly what was there. */
export type UndoCell = { code: string; ot_hours: number };
type Stored = UndoCell | undefined;
export type UndoStep = { rowKey: string; date: string; before: UndoCell; after: UndoCell };

const cell = (e: Stored): UndoCell => ({ code: e?.code ?? "", ot_hours: Number(e?.ot_hours) || 0 });
const same = (a: UndoCell, b: UndoCell) => a.code === b.code && Math.abs(a.ot_hours - b.ot_hours) < 1e-6;

/**
 * The steps that take a marking back, or null when it cannot be taken back safely: the Payroll days
 * limit moved a day, the database stored something else, or a day may be Extra Duty made by that limit.
 */
export function undoPlan(
  marks: ReadonlyArray<{ rowKey: string; date: string; before: Stored; asked: UndoCell; saved: Stored }>,
  convertedDays: number,
): UndoStep[] | null {
  if (convertedDays > 0 || marks.length === 0) return null;
  // Extra Duty with no code may have been made by the Payroll days limit (the sheet cannot tell), so it is not put back by hand.
  const maybeFromLimit = (e: Stored) => !!e && !e.code && Number(e.ot_hours) > 0;
  for (const m of marks) if (maybeFromLimit(m.before) || !m.saved || !same(cell(m.saved), m.asked)) return null;
  const steps = marks
    .map((m) => ({ rowKey: m.rowKey, date: m.date, before: cell(m.before), after: m.asked }))
    .filter((s) => !same(s.before, s.after));
  return steps.length ? steps : null;
}

/** False once anyone changed one of these days again: undoing then would wipe the newer mark. */
export const undoStillFits = (steps: readonly UndoStep[], now: (rowKey: string, date: string) => Stored) =>
  steps.every((s) => same(cell(now(s.rowKey, s.date)), s.after));
