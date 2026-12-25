import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

/**
 * A route file that exports anything besides `Route` cannot be split by the router, so its whole
 * page lands in the first download of every visitor (login included). Shared code belongs in
 * src/components or src/lib. Types are fine: they vanish in the build.
 */
function valueExports(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  for (const st of source.statements) {
    if (ts.isExportAssignment(st)) out.push("default");
    if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
      if (!st.exportClause || !ts.isNamedExports(st.exportClause)) out.push("*");
      else for (const e of st.exportClause.elements) if (!e.isTypeOnly) out.push(e.name.text);
    }
    if (ts.isTypeAliasDeclaration(st) || ts.isInterfaceDeclaration(st)) continue;
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined;
    if (!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(st)) out.push(...st.declarationList.declarations.map((d) => d.name.getText(source)));
    else out.push((st as ts.FunctionDeclaration).name?.text ?? "default");
  }
  return out.filter((n) => n !== "Route");
}

const pages = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pages(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
  );

it("route files export only Route", () => {
  const files = pages("src/routes");
  expect(files.length).toBeGreaterThan(100);
  const offenders = files
    .map((f) => ({ f, names: valueExports(f, readFileSync(f, "utf8")) }))
    .filter((r) => r.names.length)
    .map((r) => `${r.f}: ${r.names.join(", ")}`);
  expect(offenders).toEqual([]);
});

it("the check sees every way of exporting", () => {
  const sample = `export const Route = 1; export type A = string; export function b() {} export const c = 1, d = 2;
    const e = 1; export { e, type A as F }; export * from "./x"; export default b;`;
  expect(valueExports("x.tsx", sample)).toEqual(["b", "c", "d", "e", "*", "default"]);
});
