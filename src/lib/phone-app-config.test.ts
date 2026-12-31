import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the Android app keeps the phone's normal typing connection, so every keyboard can type", () => {
  const config = readFileSync("capacitor.config.ts", "utf8");
  expect(config).toMatch(/captureInput: false/);
  expect(config).not.toMatch(/captureInput: true/);
});
