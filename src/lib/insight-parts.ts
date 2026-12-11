/**
 * Splits rows into their largest groups for an insight band: the top `n` keys by count, then
 * one "Other …" bucket for the rest, so the parts always add up to the total. Counts only —
 * pages pass rows they already loaded; nothing is fetched or estimated here.
 */
export function topBreakdown<T>(
  rows: readonly T[],
  keyOf: (row: T) => string | null | undefined,
  n = 3,
  otherLabel = "Others",
): Array<{ key: string; label: string; count: number; other?: boolean }> {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = (keyOf(r) ?? "").trim() || "Unspecified";
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const sorted = Array.from(counts, ([key, count]) => ({ key, label: key, count })).sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );
  if (sorted.length <= n + 1) return sorted;
  const head = sorted.slice(0, n);
  const rest = sorted.slice(n).reduce((s, x) => s + x.count, 0);
  return [...head, { key: "__other__", label: otherLabel, count: rest, other: true }];
}
