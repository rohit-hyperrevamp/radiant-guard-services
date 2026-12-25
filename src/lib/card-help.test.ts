import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CARD_HELP, PAGE_HELP, helpAsWhy, pageHelp, tileHelpKey, type CardHelp } from "@/lib/card-help";
import { RBAC_MODULES } from "@/lib/rbac-modules";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const all: [string, CardHelp][] = [...Object.entries(CARD_HELP), ...Object.entries(PAGE_HELP)];

describe("What is this?", () => {
  it("explains every dashboard widget that Access Control can switch", () => {
    const widgets = RBAC_MODULES.find((m) => m.key === "dashboard")!.subModules.filter((s) => s.key.startsWith("w_"));
    expect(widgets.length).toBeGreaterThan(30);
    expect(widgets.map((w) => w.key.slice(2)).filter((k) => !(k in CARD_HELP))).toEqual([]);
  });

  it("explains every tile of the main dashboard", () => {
    const page = read("src/routes/admin.dashboard.tsx");
    const keys = [...page.matchAll(/t\.push\(\{\s*key: "([^"]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(12);
    expect(keys.filter((k) => !tileHelpKey(k))).toEqual([]);
  });

  it("explains every list page of the main modules", () => {
    const want = ["organizations", "contracts", "sales_marketing", "recruitment", "employees", "vehicles", "assets", "inventory", "attendance", "payroll", "invoice", "tasks", "legal_cases", "field_sense"];
    // Section pages without a list of their own, redirects, and rule / settings screens.
    const skip = new Set(["/admin/dashboard", "/admin/field-dashboard", "/admin/customers", "/admin/assets", "/admin/inventory", "/admin/inventory/dashboard", "/admin/inventory/workflows", "/admin/field-sense"]);
    const missing: string[] = [];
    for (const key of want) {
      const m = RBAC_MODULES.find((x) => x.key === key);
      expect(m, key).toBeTruthy();
      for (const path of [m!.path, ...m!.subModules.map((s) => s.path)]) {
        const p = path.split("#")[0];
        if (p && !skip.has(p) && !pageHelp(p)) missing.push(p);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it("points only at pages that exist", () => {
    const tree = read("src/routeTree.gen.ts");
    expect(Object.keys(PAGE_HELP).filter((p) => !tree.includes(`'${p}'`))).toEqual([]);
  });

  it("always says what, from where, for whom and what to do, in short plain lines", () => {
    for (const [key, h] of all) {
      for (const f of ["title", "shows", "from", "covers", "fix"] as const) expect(h[f].trim(), `${key}.${f}`).not.toBe("");
      expect(Math.max(h.shows.length, h.from.length, h.covers.length, h.fix.length), key).toBeLessThan(230);
      const words = Object.values(h).join(" ");
      expect(words, key).not.toMatch(/\b(RLS|RPC|SKU|query|database|snapshot|MTD|null|widget)\b/i);
    }
  });

  it("uses the shape of the one reason pop-up", () => {
    const w = helpAsWhy(CARD_HELP.att);
    expect(w.facts?.map((f) => f.label)).toEqual(["Where it comes from", "What it counts"]);
    expect(w.fixLabel).toBe("If it looks wrong");
    expect(pageHelp("/admin/tasks/")?.title).toBe("Tasks");
    expect(pageHelp("/admin/payroll/some-site")).toBeNull();
  });
});
