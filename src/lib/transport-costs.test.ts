import { describe, expect, it } from "vitest";
import { insuranceCost, isCostRecord, markSameBills, serviceCost, tollCost } from "./transport-costs";
import { summarizeExpenses } from "./transport";

const service = serviceCost({ id: "s1", vehicle_id: "v1", service_date: "2026-12-10", cost: "4500.50", workshop: "Sample Motors", work_done: "Oil", invoice_photo_path: "vehicles/v1/a.jpg" });
const policy = insuranceCost({ id: "i1", vehicle_id: "v1", start_date: "2026-12-01", premium_amount: 8514, insurance_company: "Sample Insurance", policy_number: "P1" });
const toll = tollCost({ id: "t1", vehicle_id: "v1", amount: 120, happened_at: "2026-12-09T20:00:00Z", toll_plaza: "Sample Toll", submitted_by: "d1" });
const total = (rows: ReturnType<typeof serviceCost>[], extra: Parameters<typeof summarizeExpenses>[0] = []) =>
  summarizeExpenses([...extra, ...rows.filter((r) => !r.not_counted).map((r) => ({ ...r, status: "approved" }))]);

describe("transport costs in one list", () => {
  it("adds service bills and premiums, each under its own type", () => {
    const s = total([service, policy]);
    expect(s.byCategory).toEqual({ fuel: 0, fastag: 0, service: 4500.5, insurance: 8514, other: 0 });
    expect(s.total).toBe(13014.5);
    expect(s.owed.count).toBe(0); // company costs are never owed to a person
  });
  it("lists a toll on its India date without counting it over the recharge", () => {
    expect([toll.entry_date, toll.entry_time]).toEqual(["2026-12-10", "01:30:00"]);
    const recharge = { id: "r", amount: 500, status: "approved", payment_mode: "Company", expense_type: "fastag", vehicle_id: "v1", submitted_by: null };
    expect(total([toll], [recharge]).total).toBe(500);
  });
  it("counts one service bill once when it is also an expense", () => {
    const e = { vehicle_id: "v1", entry_date: "2026-12-10", amount: 4500.5, expense_type: "service", status: "approved" };
    expect(markSameBills([service], [e])[0].not_counted).not.toBe("");
    expect(markSameBills([service], [{ ...e, status: "rejected" }])[0].not_counted).toBe("");
    expect(markSameBills([service], [{ ...e, amount: 4500 }])[0].not_counted).toBe("");
    // one expense can only stand for one bill
    expect(markSameBills([service, { ...service, id: "s2" }], [e]).filter((c) => c.not_counted)).toHaveLength(1);
  });
  it("knows its own rows", () => {
    expect([isCostRecord("office"), isCostRecord("fastag_toll"), isCostRecord(null)]).toEqual([false, true, false]);
  });
});
