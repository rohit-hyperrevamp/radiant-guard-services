import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const lite = read("./perf-lite.css");
/** Attribute + class count, enough to compare these selectors. */
const weight = (selector: string) => (selector.match(/\[[^\]]+\]|\.[\w-]+/g) ?? []).length;

describe("lite styles", () => {
  it("only ever apply under html[data-perf=lite], or html[data-blur=off] for the blur part", () => {
    for (const m of lite.matchAll(/([^{}]+)\{/g)) {
      const selector = m[1].trim();
      if (selector.startsWith("@")) continue;
      expect(/^html\[data-(perf="lite"|blur="off")\]/.test(selector), selector).toBe(true);
    }
    expect(lite).not.toMatch(/animate-spin|animate-pulse|notice-countdown|data-export-bar/);
  });

  it("switch off every !important backdrop blur of the other sheets", () => {
    const none = lite.match(/([^{}]+)\{[^{}]*backdrop-filter: none !important/)![1].split(",")[0];
    for (const file of ["../styles.css", "./overlays.css", "./mobile-app.css", "./glass.css"])
      for (const m of read(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/backdrop-filter:(?!\s*none)[^;]*!important/.test(m[2])) continue;
        for (const s of m[1].split(",")) expect(weight(none), `${file}: ${s.trim()}`).toBeGreaterThanOrEqual(weight(s));
      }
  });
});
