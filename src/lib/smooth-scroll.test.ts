import { describe, expect, it } from "vitest";
import { shouldSmoothScroll } from "./smooth-scroll";

describe("smooth scroll", () => {
  it("runs only on computers with a mouse/trackpad and motion allowed", () => {
    expect(shouldSmoothScroll({ finePointer: true, reducedMotion: false, nativeApp: false })).toBe(true);
    expect(shouldSmoothScroll({ finePointer: false, reducedMotion: false, nativeApp: false })).toBe(false);
    expect(shouldSmoothScroll({ finePointer: true, reducedMotion: true, nativeApp: false })).toBe(false);
    expect(shouldSmoothScroll({ finePointer: true, reducedMotion: false, nativeApp: true })).toBe(false);
    expect(shouldSmoothScroll({ finePointer: true, reducedMotion: false, nativeApp: false, lite: true })).toBe(false);
  });
});
