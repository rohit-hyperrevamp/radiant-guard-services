import { describe, expect, it } from "vitest";
import { matchesInvoiceStage, type PeriodStatus } from "./period-status";

const st = (p: Partial<PeriodStatus>): PeriodStatus => ({
  unitId: "u", attendance: "approved", handedOff: false, payroll: "ready", invoice: "ready", runId: null, ...p,
});

describe("invoice stage filter", () => {
  it("keeps a real-invoice upload apart from a generated final invoice", () => {
    const realOnly = st({ invoice: "processed", realInvoice: true, finalised: false });
    expect(matchesInvoiceStage(realOnly, "real_only")).toBe(true);
    expect(matchesInvoiceStage(realOnly, "generated")).toBe(false);
    expect(matchesInvoiceStage(realOnly, "to_generate")).toBe(true);
    expect(matchesInvoiceStage(realOnly, "processed")).toBe(true);
  });
  it("splits generated invoices by real invoice upload", () => {
    const gen = st({ invoice: "processed", finalised: true, realInvoice: false });
    expect(matchesInvoiceStage(gen, "generated")).toBe(true);
    expect(matchesInvoiceStage(gen, "generated_no_real")).toBe(true);
    expect(matchesInvoiceStage(gen, "generated_real")).toBe(false);
    expect(matchesInvoiceStage(gen, "to_generate")).toBe(false);
  });
  it("open means attendance not approved", () => {
    expect(matchesInvoiceStage(st({ attendance: "submitted", invoice: "open" }), "open")).toBe(true);
    expect(matchesInvoiceStage(st({}), "open")).toBe(false);
  });
});
