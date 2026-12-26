import { describe, expect, it } from "vitest";
import { arrearsForInvoice, grantedFrom, withNewRate, type ArrearsRow } from "./rate-arrears";
import type { RateRevisionRow } from "./rate-revisions";

describe("rate arrears", () => {
  it("puts the new rate in force for the window and drops later rates of the same role inside it", () => {
    const revs = [
      { id: "a", resource_id: "R", status: "expired", effective_from: null, effective_to: "2026-09-30", gross: 1 },
      { id: "b", resource_id: "R", status: "approved", effective_from: "2026-09-15", effective_to: "2026-12-31", gross: 2 },
      { id: "c", resource_id: "X", status: "approved", effective_from: "2026-09-15", effective_to: "2026-12-31", gross: 3 },
    ] as RateRevisionRow[];
    const out = withNewRate(revs, "R", { gross: 9 }, "2026-09-01", "2026-09-30");
    expect(out.map((r) => r.id)).toEqual(["a", "c", "arrears-R-2026-09-01"]);
    expect(out[2]).toMatchObject({ resource_id: "R", status: "approved", effective_from: "2026-09-01", effective_to: "2026-09-30", gross: 9 });
  });

  it("replaces a present rate that starts on the same day (it used to win, so arrears were 0)", () => {
    const out = withNewRate([{ id: "b", resource_id: "R", status: "approved", effective_from: "2026-12-21", effective_to: null, gross: 2 }] as RateRevisionRow[], "R", { gross: 9 }, "2026-12-21", "2027-01-20");
    expect(out.map((r) => r.gross)).toEqual([9]);
  });

  it("a second backdated change starts from the rate the first one already gave", () => {
    const line = (request_id: string | null, period_start: string, period_end: string) => ({ request_id, period_start, period_end });
    const rates = [{ effective_from: "2026-12-21", status: "expired", gross: 7 }, { effective_from: "2027-01-21", status: "approved", gross: 8 }];
    expect(grantedFrom([line("q1", "2026-12-01", "2026-12-20"), line("q1", "2026-12-01", "2026-12-20"), line(null, "2026-01-01", "2026-01-20")], rates))
      .toEqual([{ from: "2026-12-01", to: "2026-12-20", rate: rates[0] }]);
    expect(grantedFrom([], rates)).toEqual([]);
    expect(() => grantedFrom([line("q9", "2026-08-01", "2026-08-20")], rates)).toThrow(/not found/);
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
