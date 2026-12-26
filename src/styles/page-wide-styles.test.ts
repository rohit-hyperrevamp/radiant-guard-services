import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = ["src/styles.css", ...["glass", "mobile-app", "overlays", "perf-lite"].map((f) => `src/styles/${f}.css`)];

describe("no style rule makes phones restyle the whole page", () => {
  for (const f of files) {
    const css = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    it(`${f}: page-wide states come from PageFlag, not :has()`, () => {
      expect(css.match(/(^|[\s,(])(html|body|main|:root|#root)(\[[^\]]*\]|\.[\w-]+)*:has\([^{]*/gm) ?? []).toEqual([]);
    });
    it(`${f}: nothing looks inside style="…"`, () => {
      expect(css.match(/\[style[*^$~|]?=[^\]]*\]/g) ?? []).toEqual([]);
    });
  }
});
