import { describe, expect, it } from "vitest";
import { normaliseNetwork } from "./office-network";

describe("normaliseNetwork", () => {
  it("turns a single address into a /32", () => expect(normaliseNetwork(" 122.170.1.203 ")).toBe("122.170.1.203/32"));
  it("keeps a small office range", () => expect(normaliseNetwork("122.170.1.0/24")).toBe("122.170.1.0/24"));
  it("refuses a whole provider range", () => expect(normaliseNetwork("122.0.0.0/8")).toBeNull());
  it("refuses bad numbers and text", () => {
    expect(normaliseNetwork("300.1.1.1")).toBeNull();
    expect(normaliseNetwork("office")).toBeNull();
  });
  it("accepts IPv6", () => expect(normaliseNetwork("2401:4900::1")).toBe("2401:4900::1/128"));
});
