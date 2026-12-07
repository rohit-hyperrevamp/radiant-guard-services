import { describe, expect, it } from "vitest";
import { invoiceStageOf } from "./period-status";

describe("invoice stage", () => {
  it("processed only when final invoice is generated AND the real invoice is uploaded", () => {
    expect(invoiceStageOf({ approved: true, finalised: true, realInvoice: true })).toBe("processed");
  });
  it("in progress when only one of the two is done", () => {
    expect(invoiceStageOf({ approved: true, finalised: false, realInvoice: true })).toBe("in_progress");
    expect(invoiceStageOf({ approved: true, finalised: true, realInvoice: false })).toBe("in_progress");
  });
  it("ready = approved with nothing done; open = attendance not approved", () => {
    expect(invoiceStageOf({ approved: true, finalised: false, realInvoice: false })).toBe("ready");
    expect(invoiceStageOf({ approved: false, finalised: false, realInvoice: false })).toBe("open");
  });
});
