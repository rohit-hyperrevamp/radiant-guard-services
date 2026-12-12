/**
 * "Renewals due in N days" — the same rule as `dashboard_master_counts.contractsExpiring`:
 * an active contract whose end date falls between today (India time) and today + N days.
 * The dashboard count and the Client Contracts filter both use it so the number you click
 * is the number of rows you get.
 */
export const DASHBOARD_RENEWAL_DAYS = 60;

export function todayIST(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function contractEndsWithin(
  c: { status: string | null | undefined; endDate: string | null | undefined },
  days: number,
  today: string = todayIST(),
): boolean {
  if (c.status !== "active" || !c.endDate) return false;
  const end = c.endDate.slice(0, 10);
  return end >= today && end <= addDaysISO(today, days);
}
