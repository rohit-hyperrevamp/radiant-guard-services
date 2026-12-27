import { describe, expect, it } from "vitest";
import { plainLocationError } from "./self-attendance";

describe("location messages", () => {
  it("never shows the browser's own words", () => {
    expect(plainLocationError({ code: 1 })).toMatch(/Allow location/);
    expect(plainLocationError({ code: 3 })).toMatch(/could not find its location/);
    expect(plainLocationError(null)).not.toMatch(/timeout|geolocation/i);
  });
});
