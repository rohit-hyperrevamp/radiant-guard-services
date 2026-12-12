import { describe, expect, it } from "vitest";
import { errorMessage } from "./form-copy";

describe("errorMessage", () => {
  it("reads database error objects, which are not Error instances", () => {
    expect(errorMessage({ message: "Write why it is rejected — the driver will see it", code: "P0001" })).toBe(
      "Write why it is rejected — the driver will see it",
    );
  });
  it("explains numbers that overflow their column", () => {
    expect(errorMessage({ message: 'value "5010055250" is out of range for type integer', code: "22003" })).toMatch(/too large/);
  });
  it("still reads Error and falls back when empty", () => {
    expect(errorMessage(new Error("Choose the vehicle"))).toBe("Choose the vehicle");
    expect(errorMessage(null)).toMatch(/Could not save/);
  });
});
