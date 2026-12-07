import { describe, expect, it } from "vitest";
import { invoiceStageOf } from "./period-status";

describe("invoice stage", () => {
  it("processed once the final invoice is generated, real invoice or not", () => {
    expect(invoiceStageOf({ approved: true, finalised: true, realInvoice: true })).toBe("processed");
    expect(invoiceStageOf({ approved: true, finalised: true, realInvoice: false })).toBe("processed");
  });
  it("in progress when the real invoice is uploaded but no final invoice is generated", () => {
    expect(invoiceStageOf({ approved: true, finalised: false, realInvoice: true })).toBe("in_progress");
  });
  it("ready = approved with nothing done; open = attendance not approved", () => {
    expect(invoiceStageOf({ approved: true, finalised: false, realInvoice: false })).toBe("ready");
    expect(invoiceStageOf({ approved: false, finalised: false, realInvoice: false })).toBe("open");
  });
});
