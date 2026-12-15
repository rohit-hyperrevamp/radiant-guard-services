import { describe, expect, it } from "vitest";
import { agreementDateText } from "./client-agreements";

describe("agreementDateText", () => {
  it("shows ISO dates day-first like the agreement list", () => {
    expect(agreementDateText("2027-03-31")).toBe("31-03-2027");
    expect(agreementDateText("2026-04-01T00:00:00Z")).toBe("01-04-2026");
  });
  it("gives an empty string for nothing", () => {
    expect(agreementDateText(null)).toBe("");
    expect(agreementDateText("")).toBe("");
  });
});
