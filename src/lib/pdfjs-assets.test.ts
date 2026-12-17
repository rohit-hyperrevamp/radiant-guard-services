import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");

describe("pdfjs-assets", () => {
  it("public/pdfjs matches the installed pdfjs-dist version", () => {
    const installed = JSON.parse(
      fs.readFileSync(path.join(root, "node_modules/pdfjs-dist/package.json"), "utf8"),
    ).version;
    expect(fs.readFileSync(path.join(root, "public/pdfjs/VERSION"), "utf8").trim()).toBe(installed);
    for (const f of ["wasm/jbig2.wasm", "wasm/openjpeg.wasm", "wasm/qcms_bg.wasm"]) {
      const a = fs.readFileSync(path.join(root, "public/pdfjs", f));
      const b = fs.readFileSync(path.join(root, "node_modules/pdfjs-dist", f));
      expect(a.equals(b)).toBe(true);
    }
  });

  it("every getDocument call passes the decoder assets", () => {
    const files = [
      "src/components/FileViewer.tsx",
      "src/components/TrainingStepViewer.tsx",
      "src/lib/pdf-pages.ts",
      "src/routes/admin.migration-utility.tsx",
    ];
    for (const f of files) {
      const src = fs.readFileSync(path.join(root, f), "utf8");
      for (const m of src.matchAll(/getDocument\(\{[^}]*\}/g)) expect(m[0]).toContain("PDFJS_ASSETS");
    }
  });
});
