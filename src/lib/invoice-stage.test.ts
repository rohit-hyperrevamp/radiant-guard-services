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
  it("unapproved attendance stays Open even with a real invoice uploaded or marked processed", () => {
    expect(invoiceStageOf({ approved: false, finalised: false, realInvoice: true })).toBe("open");
    expect(invoiceStageOf({ approved: false, finalised: false, realInvoice: false, markedProcessed: true })).toBe("open");
  });
  it("processed only when attendance is approved and the main invoice is generated", () => {
    expect(invoiceStageOf({ approved: false, finalised: true, realInvoice: true })).toBe("open");
    expect(invoiceStageOf({ approved: true, finalised: false, partFinalised: true, realInvoice: false })).toBe("in_progress");
  });
});
