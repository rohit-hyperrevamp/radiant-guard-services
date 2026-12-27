import { describe, expect, it } from "vitest";
import { applyClientFinalOt, clientFinalOtFor } from "./client-final-ot";
import { applyRateRevisionsWith } from "./rate-revisions";
import { invoiceExtraDutyHours, invoiceExtraDutyRate, restateBillingLinesUnit, splitInvoiceDuties } from "./invoice-duty-rates";

const sum = (l: { ot_hours?: unknown }[]) => l.reduce((a, e) => a + (Number(e.ot_hours) || 0), 0);
const E = (candidate_id: string, entry_date: string, ot_hours: number, code = "P") => ({ candidate_id, entry_date, ot_hours, code });

describe("client's final OT (invoice only)", () => {
  it("reads only the exact period", () => {
    const v = { "2026-11-21": { duties: 22, source: "Client sheet" } };
    expect(clientFinalOtFor(v, "2026-11-21")).toEqual({ duties: 22, source: "Client sheet" });
    expect(clientFinalOtFor(v, "2026-12-21")).toBeNull();
    expect(clientFinalOtFor(null, "2026-11-21")).toBeNull();
    expect(clientFinalOtFor({ "2026-11-21": { duties: "" } }, "2026-11-21")).toBeNull();
    expect(clientFinalOtFor({ "2026-11-21": { duties: 0 } }, "2026-11-21")?.duties).toBe(0);
  });
  it("lowers to the client's count from the latest dates and leaves the saved entries alone", () => {
    const list = [E("a", "2026-12-01", 1), E("a", "2026-12-05", 1), E("b", "2026-12-09", 1)];
    const r = applyClientFinalOt(list, 1.5);
    expect(sum(r.entries)).toBe(1.5);
    expect(r.entries.map((e) => e.ot_hours)).toEqual([1, 0.5, 0]);
    expect(sum(list)).toBe(3);
    expect(r.ours).toBe(3);
  });
  it("adds missing duties to the guard with the most OT, and zero really means zero", () => {
    const list = [E("a", "2026-12-01", 0), E("b", "2026-12-05", 2), E("b", "2026-12-09", 0)];
    expect(applyClientFinalOt(list, 4).entries.filter((e) => e.candidate_id === "b").reduce((a, e) => a + e.ot_hours, 0)).toBe(4);
    expect(sum(applyClientFinalOt(list, 0).entries)).toBe(0);
  });
  it("same count changes nothing", () => {
    const list = [E("a", "2026-12-01", 1)];
    expect(applyClientFinalOt(list, 1)).toEqual({ entries: list, ours: 1, changed: false });
  });
});

describe("invoice OT rate dated with the rate revision", () => {
  const role = { id: "r", designation_id: "d", components: [], benefits: [], employer_contributions: [], ot_basis: "hourly", ot_hourly_rate: 100, invoice_ed_rate_formula: null };
  const rev = { id: "v", resource_id: "r", status: "approved", effective_from: "2026-11-21", effective_to: null, components: [], benefits: [], employer_contributions: [], invoice_ed_rate_formula: "monthly_billing / billing_days" };
  it("applies only from the revision's date", () => {
    const [now] = applyRateRevisionsWith([role], [rev] as never, "2026-11-21", "2026-12-20") as Record<string, unknown>[];
    expect(now.invoice_ed_formula_first).toBe(true);
    const [old] = applyRateRevisionsWith([role], [rev] as never, "2026-10-21", "2026-11-20") as Record<string, unknown>[];
    expect(old.invoice_ed_formula_first).toBeUndefined();
  });
  it("bills the day rate per OT duty while an undated formula keeps the per-hour rate first", () => {
    const o = { monthlyBilling: 26000, billingDays: 26, edRateFormula: "monthly_billing / billing_days", hourlyEd: { rate: 125, esic: 0, shiftHours: 12 } };
    expect(invoiceExtraDutyRate([], { ...o, edFormulaFirst: true } as never)).toBe(1000);
    expect(invoiceExtraDutyRate([], o as never)).toBe(1500);
  });
  it("prints the OT duty with the client's hours: day rate ÷ per-hour rate", () => {
    const h = { rate: 134.74, esic: 0, shiftHours: 12 };
    expect(invoiceExtraDutyHours(1077.93, h, true, 12)).toBe(8);
    expect(invoiceExtraDutyHours(1616.88, h, false, 12)).toBe(12);
    expect(invoiceExtraDutyHours(1000, h, true, 12)).toBe(12);
    const s = splitInvoiceDuties({ billedDays: 3, otDays: 3, regularRate: 1077.93, extraDutyRate: 1077.93, shiftHours: 12, extraDutyHours: 8, extraDutyHourly: true, exactExtraDutyRate: true });
    expect([s.edQuantity, s.edRate, s.edAmount]).toEqual([24, 134.74, 3233.79]);
    expect(restateBillingLinesUnit([{ kind: "Extra Duty", rate: 134.74, quantity: 24, amount: 3233.79, unitLabel: "hrs" }], "days", 12, 8)[0].quantity).toBe(3);
  });
});
