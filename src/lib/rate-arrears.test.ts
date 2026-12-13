import { describe, expect, it } from "vitest";
import { arrearsForInvoice, withNewRate, type ArrearsRow } from "./rate-arrears";
import type { RateRevisionRow } from "./rate-revisions";

describe("rate arrears", () => {
  it("puts the new rate in force for the window and drops later rates of the same role inside it", () => {
    const revs = [
      { id: "a", resource_id: "R", status: "expired", effective_from: null, effective_to: "2026-09-30", gross: 1 },
      { id: "b", resource_id: "R", status: "approved", effective_from: "2026-09-15", effective_to: "2026-12-31", gross: 2 },
      { id: "c", resource_id: "X", status: "approved", effective_from: "2026-09-15", effective_to: "2026-12-31", gross: 3 },
    ] as RateRevisionRow[];
    const out = withNewRate(revs, "R", { gross: 9 }, "2026-09-01", "2026-09-30");
    expect(out.map((r) => r.id)).toEqual(["a", "c", "arrears-R"]);
    expect(out[2]).toMatchObject({ resource_id: "R", status: "approved", effective_from: "2026-09-01", effective_to: "2026-09-30", gross: 9 });
  });

  it("shows pending arrears of earlier months and the ones added to this invoice", () => {
    const base = { request_id: null, contract_id: "c", resource_id: "r", unit_id: "u", role_label: "", old_amount: 0, new_amount: 0, reason: "", extra_charge_id: null, billed_note: "", deferrals: [] };
    const rows = [
      { ...base, id: "1", period_start: "2026-09-01", period_end: "2026-09-30", amount: 100, status: "pending", billed_period_start: null, billed_period_end: null },
      { ...base, id: "2", period_start: "2026-10-01", period_end: "2026-10-31", amount: 50, status: "pending", billed_period_start: null, billed_period_end: null },
      { ...base, id: "3", period_start: "2026-08-01", period_end: "2026-08-31", amount: 70, status: "added", billed_period_start: "2026-10-01", billed_period_end: "2026-10-31" },
      { ...base, id: "4", period_start: "2026-07-01", period_end: "2026-07-31", amount: 20, status: "separate", billed_period_start: null, billed_period_end: null },
    ] as ArrearsRow[];
    const r = arrearsForInvoice(rows, "2026-10-01", "2026-10-31");
    expect(r.pending.map((x) => x.id)).toEqual(["1"]);
    expect(r.added.map((x) => x.id)).toEqual(["3"]);
    expect(r.pendingTotal).toBe(100);
  });
});
