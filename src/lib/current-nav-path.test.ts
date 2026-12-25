import { describe, expect, it } from "vitest";
import { currentNavPath } from "./current-nav-path";

const paths = ["/admin/inventory", "/admin/inventory/stock", "/admin/inventory/stock-ledger", "/admin/inventory/distribution"];
const at = (pathname: string) =>
  currentNavPath(paths, (p) => pathname === p || pathname.startsWith(p + "/"));

describe("currentNavPath", () => {
  it("highlights only the open page, not the module front page too", () => {
    expect(at("/admin/inventory/distribution")).toBe("/admin/inventory/distribution");
    expect(at("/admin/inventory/stock-ledger")).toBe("/admin/inventory/stock-ledger");
  });
  it("highlights the front page on the front page and on pages without an entry of their own", () => {
    expect(at("/admin/inventory")).toBe("/admin/inventory");
    expect(at("/admin/inventory/something-else")).toBe("/admin/inventory");
  });
  it("highlights nothing elsewhere", () => {
    expect(at("/admin/payroll")).toBeUndefined();
  });
});
