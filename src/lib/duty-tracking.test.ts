import { describe, expect, it } from "vitest";
import { trackingStep } from "@/lib/duty-tracking";

describe("live location follows the duty", () => {
  const off = { running: false, duty: "" };
  it("starts with the duty and stays on", () => {
    expect(trackingStep("d1", true, off)).toBe("start");
    expect(trackingStep("d1", true, { running: true, duty: "d1" })).toBe("none");
  });
  it("comes back when the phone closed it", () => expect(trackingStep("d1", true, { running: false, duty: "d1" })).toBe("start"));
  it("stops when the duty ends, and never runs without a duty", () => {
    expect(trackingStep("d1", false, { running: true, duty: "d1" })).toBe("stop");
    expect(trackingStep(null, false, { running: false, duty: "d1" })).toBe("stop");
    expect(trackingStep(null, false, off)).toBe("none");
  });
  it("another person's duty on the same phone is replaced", () => expect(trackingStep("d2", true, { running: true, duty: "d1" })).toBe("start"));
});
