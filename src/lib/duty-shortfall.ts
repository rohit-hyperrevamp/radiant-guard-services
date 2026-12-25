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

export type DutySiteRow = {
  internal: boolean;
  totals_status: string;
  committed_duties: number | null;
  billed_duties: number | null;
  period_start: string;
  period_end: string;
};

/**
 * Sites short on duty, worst first — the one list behind the dashboard card and the Morning brief.
 * A running period with nothing marked yet is "not marked" (`unmarked`), not a 100% shortfall.
 */
export function shortDutySites<T extends DutySiteRow>(rows: readonly T[], today: string) {
  const list = rows
    .filter((r) => !r.internal && r.totals_status === "ready")
    .map((r) => ({
      r,
      s: dutyShortfall(
        r.committed_duties,
        r.billed_duties,
        { start: r.period_start, end: r.period_end },
        today,
      ),
    }))
    .filter((x): x is { r: T; s: DutyShortfall } => !!x.s);
  const short = list
    .filter((x) => x.s.short && !x.s.unmarked)
    .sort((a, b) => (a.s.pct ?? 0) - (b.s.pct ?? 0));
  return {
    short,
    checked: list.length,
    missing: short.reduce((t, x) => t - x.s.gap, 0),
    unmarked: list.filter((x) => x.s.unmarked).length,
  };
}
