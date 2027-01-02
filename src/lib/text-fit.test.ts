// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fitFontSizes, TEXT_FIT_BOOT, textFit } from "./text-fit";

describe("large phone text", () => {
  it("leaves normal and slightly larger text alone, takes back the rest", () => {
    expect([1, 1.15, 0.85, NaN].map(textFit)).toEqual([1, 1, 1, 1]);
    for (const zoom of [1.3, 1.5, 2]) expect(zoom * textFit(zoom)).toBeCloseTo(1.15, 2);
  });
  it("every fixed font size follows the correction, sizes that follow their parent do not", () => {
    expect(fitFontSizes(".a{font-size:13px;color:red}")).toBe(".a{font-size:calc(13px*var(--text-fit,1));color:red}");
    expect(fitFontSizes(".a{font-size:var(--text-sm)!important}")).toBe(".a{font-size:calc(var(--text-sm)*var(--text-fit,1))!important}");
    expect(fitFontSizes(".a{font-size:clamp(1rem,2vw + 1px,2rem)}")).toContain("calc(clamp(1rem,2vw + 1px,2rem)*var(--text-fit,1))");
    for (const same of [".a{font-size:.8em}", ".a{font-size:100%}", ".a{font-size:inherit}", ".a{font-size:0!important}", ".a{--x-font-size:3px}"]) expect(fitFontSizes(same)).toBe(same);
    const once = fitFontSizes(".a{font-size:13px}");
    expect(fitFontSizes(once)).toBe(once);
  });
  describe("before the first drawing", () => {
    afterEach(() => { vi.restoreAllMocks(); document.documentElement.style.removeProperty("--text-fit"); });
    const boot = (size: string) => { vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: size } as CSSStyleDeclaration); new Function(TEXT_FIT_BOOT)(); return document.documentElement.style.getPropertyValue("--text-fit"); };
    it("150% phone", () => expect(boot("150px")).toBe("0.767"));
    it("normal phone", () => expect(boot("100px")).toBe(""));
  });
});
