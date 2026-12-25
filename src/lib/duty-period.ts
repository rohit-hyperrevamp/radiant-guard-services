/** The attendance / salary period holding a date, from the contract's window days (21–20, 1–31…). Same rule as the database's `attendance_period_bounds`. */
export function dutyPeriodAt(date: string, startDay?: number | null, endDay?: number | null): { start: string; end: string; dates: string[] } {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const utc = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd));
  const last = (yy: number, mm: number) => utc(yy, mm + 1, 0).getUTCDate();
  const s = Number(startDay) || 1, e = Number(endDay) || 0;
  let a: Date, b: Date;
  if (s > 1 && e > 0 && e < s) {
    const k = d >= s ? m - 1 : m - 2;
    const from = utc(y, k, 1), yy = from.getUTCFullYear(), mm = from.getUTCMonth();
    const nx = utc(yy, mm + 1, 1);
    a = utc(yy, mm, Math.min(s, last(yy, mm)));
    b = utc(nx.getUTCFullYear(), nx.getUTCMonth(), Math.min(e, last(nx.getUTCFullYear(), nx.getUTCMonth())));
  } else { a = utc(y, m - 1, 1); b = utc(y, m, 0); }
  const dates: string[] = [];
  for (let t = a.getTime(); t <= b.getTime(); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  return { start: dates[0], end: dates[dates.length - 1], dates };
}

/** The period ending in a month ("2026-12"). */
export function dutyPeriodEndingIn(month: string, startDay?: number | null, endDay?: number | null) {
  return dutyPeriodAt(`${month.slice(0, 7)}-01`, startDay, endDay);
}
