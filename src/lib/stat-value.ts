/**
 * Reads a tile's printed value ("₹3.81Cr", "1,686", "38%") as a real number with its kind, so a
 * chart only ever compares like with like: rupees with rupees, people with people.
 */
export type StatKind = "money" | "percent" | "count";
export type StatValue = { n: number; kind: StatKind };

const UNITS: Record<string, number> = { k: 1e3, l: 1e5, lakh: 1e5, lac: 1e5, m: 1e6, cr: 1e7, crore: 1e7 };

export function readStat(v: unknown): StatValue | null {
  if (typeof v === "number") return Number.isFinite(v) ? { n: v, kind: "count" } : null;
  if (typeof v !== "string") return null;
  const m = v.replace(/,/g, "").match(/([-−]?)\s*(₹|rs\.?\s*)?\s*([-−]?)(\d+(?:\.\d+)?)\s*(crore|cr|lakh|lac|l|k|m)?(?![a-z])/i);
  if (!m) return null;
  const size = Number(m[4]) * (m[5] ? UNITS[m[5].toLowerCase()] : 1);
  const n = m[1] || m[3] ? -size : size;
  const kind: StatKind = m[2] ? "money" : /^\s*%/.test(v.replace(/,/g, "").slice((m.index ?? 0) + m[0].length)) ? "percent" : "count";
  return { n, kind };
}

/** The tiles that may share one chart: those counted in the same thing as the first readable one. */
export function sameKind<T extends { value: unknown }>(stats: T[]): Array<T & { stat: StatValue }> {
  const read = stats.flatMap((s) => {
    const stat = readStat(s.value);
    return stat ? [{ ...s, stat }] : [];
  });
  return read.filter((s) => s.stat.kind === read[0].stat.kind);
}
