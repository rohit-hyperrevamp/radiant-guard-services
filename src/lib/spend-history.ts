/**
 * One person's transport history for a period — expenses (drivers and field officers), booked trips,
 * field-officer travel and client visits — grouped by day. Shared by the history dialog and its PDF so
 * both always show the same days, items and totals.
 */

export type HistoryExpense = {
  id: string;
  entry_date: string;
  entry_time: string | null;
  expense_type: string;
  label: string; // "Fuel", "Parking", "Field travel"…
  vehicle: string; // vehicle number or "Own vehicle"
  amount: number;
  amount_known: boolean; // false = travel claim waiting for a rate
  payment: string;
  status: "submitted" | "approved" | "rejected" | "reimbursed";
  status_label: string;
  owed: boolean;
  detail: string; // litres / description / km summary
  where: string; // place typed or "lat,lng"
  geo: { lat: number; lng: number } | null;
  km: number; // field-travel km (0 for others)
  proofs: { label: string; value: string }[];
  reject_reason: string;
  claim_id: string | null;
};

export type HistoryTrip = {
  id: string;
  trip_date: string;
  start_time: string | null;
  end_time: string | null;
  from: string;
  to: string;
  purpose: string;
  vehicle: string;
  status: string;
  km: number | null; // end_km - start_km when both read
  decline_reason: string;
};

export type HistoryTravel = {
  id: string;
  travel_date: string;
  started_at: string;
  ended_at: string | null;
  vehicle_type: string;
  kind: "tracked" | "manual";
  km: number;
  note: string;
  proof_path: string;
};

export type HistoryVisit = {
  id: string;
  visit_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  place: string;
  purpose: string;
  outcome: string;
};

export type HistoryDay = {
  date: string;
  expenses: HistoryExpense[];
  trips: HistoryTrip[];
  travel: HistoryTravel[];
  visits: HistoryVisit[];
  spend: number; // not counting rejected
  km: number; // trip km + field travel km
};

export type HistoryTotals = {
  spend: number;
  waiting: number;
  approved: number;
  owed: number;
  paidBack: number;
  rejected: number;
  km: number;
  expenseCount: number;
  tripCount: number;
  visitCount: number;
  days: number;
  byType: { label: string; amount: number; count: number }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The same kilometres as the Trips page: the two odometer readings, else the saved route. */
export function tripKm(start: number | null | undefined, end: number | null | undefined, route?: number | string | null): number | null {
  const d = start == null || end == null ? NaN : Number(end) - Number(start);
  if (Number.isFinite(d) && d > 0) return d;
  const r = Number(route ?? 0);
  return r > 0 ? r : d === 0 ? 0 : null;
}

export function buildHistoryDays(input: {
  expenses: HistoryExpense[];
  trips: HistoryTrip[];
  travel: HistoryTravel[];
  visits: HistoryVisit[];
}): HistoryDay[] {
  const days = new Map<string, HistoryDay>();
  const day = (d: string) => {
    let x = days.get(d);
    if (!x) {
      x = { date: d, expenses: [], trips: [], travel: [], visits: [], spend: 0, km: 0 };
      days.set(d, x);
    }
    return x;
  };
  for (const e of input.expenses) {
    const d = day(e.entry_date);
    d.expenses.push(e);
    if (e.status !== "rejected") d.spend += e.amount;
  }
  for (const t of input.trips) {
    const d = day(t.trip_date);
    d.trips.push(t);
    if (t.km != null && !/^(cancelled|declined)$/i.test(t.status)) d.km += t.km;
  }
  for (const t of input.travel) {
    const d = day(t.travel_date);
    d.travel.push(t);
    d.km += t.km;
  }
  for (const v of input.visits) day(v.visit_date).visits.push(v);
  const out = [...days.values()];
  for (const d of out) {
    d.spend = round2(d.spend);
    d.km = round2(d.km);
    d.expenses.sort((a, b) => (a.entry_time ?? "").localeCompare(b.entry_time ?? ""));
    d.trips.sort((a, b) => (a.start_time ?? "").localeCompare(b.start_time ?? ""));
    d.travel.sort((a, b) => a.started_at.localeCompare(b.started_at));
    d.visits.sort((a, b) => (a.check_in_at ?? "").localeCompare(b.check_in_at ?? ""));
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export function historyTotals(days: HistoryDay[]): HistoryTotals {
  const t: HistoryTotals = {
    spend: 0, waiting: 0, approved: 0, owed: 0, paidBack: 0, rejected: 0, km: 0,
    expenseCount: 0, tripCount: 0, visitCount: 0, days: days.length, byType: [],
  };
  const types = new Map<string, { label: string; amount: number; count: number }>();
  for (const d of days) {
    t.km += d.km;
    t.tripCount += d.trips.length;
    t.visitCount += d.visits.length;
    for (const e of d.expenses) {
      t.expenseCount += 1;
      if (e.status === "rejected") { t.rejected += e.amount; continue; }
      t.spend += e.amount;
      if (e.status === "submitted") t.waiting += e.amount;
      if (e.status === "approved") t.approved += e.amount;
      if (e.owed) t.owed += e.amount;
      if (e.status === "reimbursed") t.paidBack += e.amount;
      const g = types.get(e.label) ?? { label: e.label, amount: 0, count: 0 };
      g.amount += e.amount;
      g.count += 1;
      types.set(e.label, g);
    }
  }
  for (const k of ["spend", "waiting", "approved", "owed", "paidBack", "rejected", "km"] as const) t[k] = round2(t[k]);
  t.byType = [...types.values()].map((g) => ({ ...g, amount: round2(g.amount) })).sort((a, b) => b.amount - a.amount);
  return t;
}

/** Google Maps link for a saved point (opens in a new tab). */
export function mapsLink(lat: number, lng: number) {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}
