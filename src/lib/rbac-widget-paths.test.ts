import { describe, expect, it } from "vitest";
import { moduleForPath, permissionTargetForPath } from "./rbac-modules";

// A dashboard widget switch must never own a module's page: if it does, people with the
// module but without the widget row are refused the page ("Access denied … dashboard module").
describe("dashboard widgets never own module pages", () => {
  const pages: Array<[string, string]> = [
    ["/admin/sales/prospects", "sales_marketing"],
    ["/admin/sales/dashboard", "sales_marketing"],
    ["/admin/sales/clients", "sales_marketing"],
    ["/admin/vehicles", "vehicles"],
    ["/admin/vehicles/trips", "vehicles"],
    ["/admin/inventory/money", "inventory"],
  ];
  it.each(pages)("%s belongs to %s", (path, module) => {
    expect(moduleForPath(path)).toBe(module);
    expect(permissionTargetForPath(path)?.module).toBe(module);
  });
});

describe("switches the page checks itself", () => {
  // "Penalties & recoveries" opens with Payroll view when there is no row; as a guarded sub-page it was
  // refused to every role that has any other payroll switch row.
  it.each(["/admin/payroll/owed-to-us", "/admin/invoice/month-check"])("%s is not guarded as a sub-page", (path) => {
    expect(permissionTargetForPath(path)?.sub ?? null).toBeNull();
  });
});
