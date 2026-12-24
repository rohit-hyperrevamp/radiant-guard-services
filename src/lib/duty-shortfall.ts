/**
 * Duty shortfall (owner 17-Dec): actual billed duties against the agreement's standard duties
 * (contract people × each role's billing days). For a period still running, standard counts only
 * the days passed so far, so day 5 never looks like a big loss. "Short" = 10% or more below.
 */
export const DUTY_SHORT_THRESHOLD = 0.1;

export type DutyShortfall = {
  /** Standard duties for the whole period (agreement). */
  standard: number;
  /** Standard duties up to today (whole period once it has ended). */
  expected: number;
  actual: number;
  /** actual − expected (negative = short). */
  gap: number;
  /** gap ÷ expected (−0.17 = 17% short); null when nothing is expected. */
  pct: number | null;
  short: boolean;
  /** Period still running: expected is pro-rated. */
  partial: boolean;
  /** A running period with no duty saved yet: not marked, not a shortfall. */
  unmarked: boolean;
};

const dayNum = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000);

export function dutyShortfall(
  committed: number | null | undefined,
  billed: number | null | undefined,
  period: { start: string; end: string },
  today: string,
): DutyShortfall | null {
  if (committed == null || billed == null || !(committed > 0)) return null;
  const total = dayNum(period.end) - dayNum(period.start) + 1;
  const passed = Math.min(total, Math.max(0, dayNum(today) - dayNum(period.start) + 1));
  if (total <= 0 || passed <= 0) return null;
  const partial = passed < total;
  const expected = Math.round(committed * (passed / total) * 100) / 100;
  const gap = Math.round((billed - expected) * 100) / 100;
  const pct = expected > 0 ? gap / expected : null;
  return {
    standard: committed,
    expected,
    actual: billed,
    gap,
    pct,
    unmarked: partial && billed === 0,
    short: pct != null && pct <= -DUTY_SHORT_THRESHOLD,
    partial,
  };
}

/** Today's date in India (YYYY-MM-DD). */
export function indiaToday(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
}
