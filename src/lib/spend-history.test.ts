import { describe, expect, it } from "vitest";
import { buildHistoryDays, historyTotals, tripKm, type HistoryExpense } from "./spend-history";

const exp = (o: Partial<HistoryExpense>): HistoryExpense => ({
  id: Math.random().toString(36), entry_date: "2026-12-10", entry_time: "10:00", expense_type: "fuel", label: "Fuel",
  vehicle: "MH12AB1234", amount: 100, amount_known: true, payment: "Cash", status: "approved", status_label: "Approved",
  owed: false, detail: "", where: "", geo: null, km: 0, proofs: [], reject_reason: "", claim_id: null, ...o,
});

describe("spend history", () => {
  it("groups by day, newest first, and keeps rejected out of spend", () => {
    const days = buildHistoryDays({
      expenses: [
        exp({ entry_date: "2026-12-10", amount: 500, owed: true }),
        exp({ entry_date: "2026-12-11", amount: 200, status: "submitted" }),
        exp({ entry_date: "2026-12-11", amount: 999, status: "rejected" }),
        exp({ entry_date: "2026-12-09", amount: 50, status: "reimbursed", label: "Parking" }),
      ],
      trips: [{ id: "t", trip_date: "2026-12-10", start_time: "09:00", end_time: null, from: "A", to: "B", purpose: "", vehicle: "V", status: "Completed", km: 38, decline_reason: "" }],
      travel: [{ id: "f", travel_date: "2026-12-11", started_at: "2026-12-11T04:00:00Z", ended_at: null, vehicle_type: "Bike", kind: "tracked", km: 12.5, note: "", proof_path: "" }],
      visits: [],
    });
    expect(days.map((d) => d.date)).toEqual(["2026-12-11", "2026-12-10", "2026-12-09"]);
    expect(days[0].spend).toBe(200);
    expect(days[0].km).toBe(12.5);
    expect(days[1].km).toBe(38);
    const t = historyTotals(days);
    expect(t.spend).toBe(750);
    expect(t.waiting).toBe(200);
    expect(t.owed).toBe(500);
    expect(t.paidBack).toBe(50);
    expect(t.rejected).toBe(999);
    expect(t.km).toBe(50.5);
    expect(t.byType[0]).toEqual({ label: "Fuel", amount: 700, count: 2 });
  });

  it("counts trip km only from sensible odometer readings", () => {
    expect(tripKm(1000, 1038)).toBe(38);
    expect(tripKm(1000, null)).toBeNull();
    expect(tripKm(1038, 1000)).toBeNull();
  });

  it("does not count cancelled or declined trips in distance", () => {
    const days = buildHistoryDays({ expenses: [], travel: [], visits: [], trips: [
      { id: "a", trip_date: "2026-12-10", start_time: null, end_time: null, from: "", to: "", purpose: "", vehicle: "", status: "Cancelled", km: 40, decline_reason: "" },
    ] });
    expect(days[0].km).toBe(0);
  });
});
