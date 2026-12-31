import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import {
  driverGroups,
  rupees,
  expenseCategory,
  expiryState,
  isReimbursable,
  nextTripAction,
  normalizeFuelType,
  normalizePaymentMode,
  serviceDue,
  summarizeExpenses,
  timesOverlap,
  tripPurposeLabel, rideSteps, tripKm, tripKmText, tripStage } from "./transport";

describe("transport naming rules", () => {
  it("normalises the old lowercase driver values the dashboard missed", () => {
    expect(normalizePaymentMode("cash")).toBe("Cash");
    expect(normalizePaymentMode("Fuel card")).toBe("PetroCard");
    expect(normalizePaymentMode("upi")).toBe("UPI");
    expect(normalizeFuelType("diesel")).toBe("Diesel");
    expect(normalizeFuelType("cng")).toBe("CNG");
  });

  it("owes money back only for self-paid expenses", () => {
    expect(isReimbursable("cash")).toBe(true);
    expect(isReimbursable("UPI")).toBe(true);
    expect(isReimbursable("PetroCard")).toBe(false);
    expect(isReimbursable("Company")).toBe(false);
  });

  it("puts every expense type in one of five buckets", () => {
    expect(expenseCategory("fuel")).toBe("fuel");
    expect(expenseCategory("fastag")).toBe("fastag");
    expect(expenseCategory("toll")).toBe("fastag");
    expect(expenseCategory("maintenance")).toBe("service");
    expect(expenseCategory("repair")).toBe("service");
    expect(expenseCategory("insurance")).toBe("insurance");
    expect(expenseCategory("parking")).toBe("other");
    expect(expenseCategory(null)).toBe("other");
  });
});

describe("summarizeExpenses", () => {
  const rows = [
    { id: "1", amount: 500, status: "submitted", payment_mode: "Cash", expense_type: "fuel", vehicle_id: "v1", submitted_by: "d1" },
    { id: "2", amount: 200, status: "approved", payment_mode: "UPI", expense_type: "parking", vehicle_id: "v1", submitted_by: "d1" },
    { id: "3", amount: 1000, status: "approved", payment_mode: "PetroCard", expense_type: "fuel", vehicle_id: "v2", submitted_by: "d2" },
    { id: "4", amount: 300, status: "rejected", payment_mode: "Cash", expense_type: "repair", vehicle_id: "v2", submitted_by: "d2" },
    { id: "5", amount: 750, status: "reimbursed", payment_mode: "Cash", expense_type: "service", vehicle_id: "v2", submitted_by: "d2" },
    { id: "6", amount: 400, status: "approved", payment_mode: "Company", expense_type: "fastag", vehicle_id: "v1", submitted_by: null },
  ];
  const s = summarizeExpenses(rows);

  it("never counts rejected claims as spend", () => {
    expect(s.total).toBe(500 + 200 + 1000 + 750 + 400);
    expect(s.count).toBe(5);
  });

  it("splits by fuel / FASTag / service / other", () => {
    expect(s.byCategory).toEqual({ fuel: 1500, fastag: 400, service: 750, insurance: 0, other: 200, stationery: 0, pantry: 0 });
  });

  it("knows what waits for review and what is owed", () => {
    expect(s.toReview).toEqual({ count: 1, amount: 500 });
    expect(s.owed).toEqual({ count: 1, amount: 200 });
    expect(s.paidBack).toBe(750);
  });

  it("totals per driver and vehicle, most money pending first", () => {
    expect(s.byDriver[0]).toMatchObject({ key: "d1", total: 700, toReview: 500, owed: 200 });
    expect(s.byDriver.find((g) => g.key === "office")?.total).toBe(400);
    expect(s.byVehicle.find((g) => g.key === "v2")?.total).toBe(1750);
  });
});

describe("trip rules", () => {
  it("matches the database overlap rule", () => {
    expect(timesOverlap("10:00", "12:00", "11:00", "13:00")).toBe(true);
    expect(timesOverlap("10:00", "12:00", "12:00", "13:00")).toBe(false);
    expect(timesOverlap(null, null, "18:00", null)).toBe(true); // a trip with no time books the day
    expect(timesOverlap("09:00", "10:00", null, "08:59")).toBe(false);
  });

  it("gives the driver one next step", () => {
    expect(nextTripAction("pending")?.action).toBe("accept");
    expect(nextTripAction("accepted")?.action).toBe("start");
    expect(nextTripAction("started")?.action).toBe("complete");
    expect(nextTripAction("completed")).toBeNull();
    expect(tripPurposeLabel("pickup")).toBe("Airport / station pickup");
  });
});

describe("due dates", () => {
  it("flags insurance / PUC ending soon or ended", () => {
    expect(expiryState("2026-12-20", "2026-12-12")).toEqual({ state: "soon", days: 8 });
    expect(expiryState("2026-12-01", "2026-12-12")).toEqual({ state: "expired", days: -11 });
    expect(expiryState("2027-06-01", "2026-12-12").state).toBe("ok");
    expect(expiryState(null, "2026-12-12").state).toBe("none");
  });

  it("uses the real odometer for service due", () => {
    expect(serviceDue(49500, 50000, null, "2026-12-12")).toEqual({ state: "soon", kmLeft: 500, daysLeft: null });
    expect(serviceDue(50100, 50000, null, "2026-12-12").state).toBe("expired");
    expect(serviceDue(40000, 50000, "2027-03-01", "2026-12-12").state).toBe("ok");
    expect(serviceDue(40000, 50000, "2026-12-20", "2026-12-12").state).toBe("soon");
    expect(serviceDue(null, null, null, "2026-12-12").state).toBe("none");
  });
});

describe("rupees", () => {
  it("shows the exact amount, never a rounded one", () => {
    expect(rupees(850.5)).toBe("₹850.50");
    expect(rupees(2787.75)).toBe("₹2,787.75");
    expect(rupees(60)).toBe("₹60");
    expect(rupees(0.1 + 0.2)).toBe("₹0.30");
    expect(rupees(null)).toBe("₹0");
  });
});

describe("job steps", () => {
  const go = { status: "started", trip_kind: "round_trip" };
  it("one way: reached, then complete", () => {
    expect(rideSteps({ status: "started", trip_kind: "one_way" })).toEqual(["reached"]);
    expect(rideSteps({ status: "started", trip_kind: "one_way", reached_at: "x" })).toEqual(["complete"]);
  });
  it("round trip: reached, waiting (may be skipped), start return, complete", () => {
    expect(rideSteps(go)).toEqual(["reached"]);
    expect(rideSteps({ ...go, reached_at: "x" })).toEqual(["return", "waiting"]);
    expect(rideSteps({ ...go, reached_at: "x", waiting_at: "x" })).toEqual(["return"]);
    expect(rideSteps({ ...go, reached_at: "x", return_at: "x" })).toEqual(["complete"]);
    expect(tripStage({ ...go, reached_at: "x", waiting_at: "x" })).toBe("Waiting there");
    expect(tripStage({ ...go, reached_at: "x", waiting_at: "x", return_at: "x" })).toBe("On the way back");
  });
  it("a car for the day has only complete, and nothing before it is started", () => {
    expect(rideSteps({ status: "started", trip_kind: null })).toEqual(["complete"]);
    expect(rideSteps({ status: "accepted", trip_kind: "one_way" })).toEqual([]);
    expect(tripStage({ status: "completed", reached_at: "x" })).toBe("Completed");
  });
  it("km from the odometer first, else the saved route", () => {
    expect(tripKm({ status: "completed", start_km: 100, end_km: 142, route_km: "40.2" })).toEqual({ km: 42, from: "odometer" });
    expect(tripKmText({ status: "completed", start_km: 100, end_km: null, route_km: "40.2" })).toBe("about 40.2 km");
    expect(tripKmText({ status: "completed", route_km: null })).toBe("");
  });
});

describe("trip form: driver list", () => {
  const d = (full_name: string, present: boolean | null, busy_with: string | null = null) => ({ id: full_name, full_name, employee_code: null, mobile: null, present, busy_with });
  it("present on top, absent at the bottom, A to Z inside", () => {
    const g = driverGroups([d("Zed", false), d("Bala", true), d("Chetan", true, "Pune 10:00"), d("Asha", true), d("Amit", false)]);
    expect(g.map((x) => [x.key, x.drivers.map((y) => y.full_name)])).toEqual([["present", ["Asha", "Bala"]], ["busy", ["Chetan"]], ["absent", ["Amit", "Zed"]]]);
  });
  it("a trip on another day never calls anybody absent", () => {
    expect(driverGroups([d("Asha", null)]).map((x) => x.key)).toEqual(["later"]);
  });
});
