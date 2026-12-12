import { describe, expect, it } from "vitest";
import { resolveEffectivePermissions, type PermissionRow } from "./rbac";

const row = (module_key: string, sub_module_key = "", view = true, edit = false): PermissionRow => ({
  role_key: "",
  module_key,
  sub_module_key,
  can_view: view,
  can_edit: edit,
  can_delete: false,
  can_approve: false,
});

// Mirrors effective_permissions_for: per module the most specific level wins outright.
describe("Access Control person preview resolves like the database", () => {
  it("person rows replace every lower level for that module only", () => {
    const out = resolveEffectivePermissions({
      employee: [row("payroll", "process", true)],
      designationInDepartment: [row("payroll", "", true, true)],
      designation: [row("attendance", "", true, true)],
      department: [row("attendance", "", true), row("invoices", "", true)],
      role: [row("payroll", "", true, true), row("employees", "", true)],
    });
    const byModule = (m: string) => out.filter((r) => r.module_key === m);
    expect(byModule("payroll").map((r) => [r.source, r.sub_module_key, r.can_view, r.can_edit])).toEqual([
      ["employee", "process", true, false],
    ]);
    expect(byModule("attendance").map((r) => [r.source, r.can_edit])).toEqual([["designation", true]]);
    expect(byModule("invoices").map((r) => r.source)).toEqual(["department"]);
    expect(byModule("employees").map((r) => r.source)).toEqual(["role"]);
  });

  it("a module with only all-false person rows still blocks the role grant", () => {
    const out = resolveEffectivePermissions({
      employee: [row("payroll", "", false)],
      designationInDepartment: [],
      designation: [],
      department: [],
      role: [row("payroll", "", true, true)],
    });
    expect(out).toEqual([{ module_key: "payroll", sub_module_key: "", can_view: false, can_edit: false, can_delete: false, can_approve: false, source: "employee" }]);
  });
});
