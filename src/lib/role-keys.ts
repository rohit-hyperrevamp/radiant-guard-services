// Canonical role-key constants. Import these instead of typing string literals.
// Whenever a new role is added, add it here and update RBAC seed data.

export const ROLE_KEYS = {
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  HR: "hr",
  PAYROLL: "payroll",
  HR_EXECUTIVE: "hr_executive",
  LEADERSHIP: "leadership",
  BRANCH_MANAGER: "branch_manager",
  BRANCH_ADMIN: "branch_admin",
  INVENTORY_MANAGER: "inventory_manager",
  INVENTORY: "inventory",
  TRANSPORT: "transport",
  ACCOUNTS: "accounts",
  FINANCE: "finance",
  SALES: "sales",
  MARKETING: "marketing",
  OPERATIONS: "operations",
  OPERATIONS_MANAGER: "operations_manager",
  VP_OPERATIONS: "vp_operations",
  CONTROL_CENTER_HEAD: "control_center_head",
  CONTROL_CENTER: "control_center",
  LEGAL: "legal",
  FIELD_OFFICER: "field_officer",
  GUARD: "guard",
  SECURITY_GUARD: "security_guard",
} as const;

export type RoleKey = (typeof ROLE_KEYS)[keyof typeof ROLE_KEYS];

/** Roles that reach the full admin console (as opposed to FO or guard shells). */
export const ADMIN_CONSOLE_ROLES: ReadonlySet<string> = new Set([
  ROLE_KEYS.SUPER_ADMIN,
  ROLE_KEYS.ADMIN,
  ROLE_KEYS.HR,
  ROLE_KEYS.PAYROLL,
  ROLE_KEYS.HR_EXECUTIVE,
  ROLE_KEYS.LEADERSHIP,
  ROLE_KEYS.BRANCH_MANAGER,
  ROLE_KEYS.BRANCH_ADMIN,
  ROLE_KEYS.INVENTORY_MANAGER,
  ROLE_KEYS.INVENTORY,
  ROLE_KEYS.TRANSPORT,
  ROLE_KEYS.ACCOUNTS,
  ROLE_KEYS.FINANCE,
  ROLE_KEYS.SALES,
  ROLE_KEYS.MARKETING,
  ROLE_KEYS.OPERATIONS,
  ROLE_KEYS.OPERATIONS_MANAGER,
  ROLE_KEYS.VP_OPERATIONS,
  ROLE_KEYS.CONTROL_CENTER_HEAD,
  ROLE_KEYS.CONTROL_CENTER,
  ROLE_KEYS.LEGAL,
]);

/** Roles allowed to open Access Control and Workflow Manager (plus super admin). */
export const GOVERNANCE_ROLES: ReadonlySet<string> = new Set([ROLE_KEYS.LEADERSHIP]);
export const GOVERNANCE_PATHS = ["/admin/rbac", "/admin/workflow-manager"] as const;

/** Operations leadership team — the shared ops dashboard/RBAC subset. */
export const OPERATIONS_ROLES: ReadonlySet<string> = new Set([
  ROLE_KEYS.OPERATIONS,
  ROLE_KEYS.OPERATIONS_MANAGER,
  ROLE_KEYS.VP_OPERATIONS,
  ROLE_KEYS.CONTROL_CENTER_HEAD,
  ROLE_KEYS.CONTROL_CENTER,
]);

/** Control Center team — Radar-first dashboard. */
export const CONTROL_CENTER_ROLES: ReadonlySet<string> = new Set([
  ROLE_KEYS.CONTROL_CENTER_HEAD,
  ROLE_KEYS.CONTROL_CENTER,
]);

/** Frontline / mobile-first roles. */
export const FIELD_ROLES: ReadonlySet<string> = new Set([
  ROLE_KEYS.FIELD_OFFICER,
]);
export const GUARD_ROLES: ReadonlySet<string> = new Set([
  ROLE_KEYS.GUARD,
  ROLE_KEYS.SECURITY_GUARD,
]);

export function isAdminConsoleRole(role: string | null | undefined) {
  return !!role && ADMIN_CONSOLE_ROLES.has(role);
}
export function isFieldOfficerRole(role: string | null | undefined) {
  return !!role && FIELD_ROLES.has(role);
}
export function isGuardRole(role: string | null | undefined) {
  return !!role && GUARD_ROLES.has(role);
}

/** Who sees night routes (`night_route_can_view`). Only the control room changes them: the board's `can_edit`. */
export const NIGHT_ROLES = new Set(["leadership", "admin", "super_admin", "operations_manager", "vp_operations", "control_center_head"]);

/** Roles only an admin may give (the database refuses everyone else). */
const ADMIN_GIVEN_ROLES = new Set(["super_admin", "admin", "leadership"]);

/** Site roles; every other role is office staff and needs the "add non-billable staff" switch (the database checks it too). */
const SITE_ROLES = new Set(["guard", "field_officer"]);

/** The roles this person may pick for someone; the role someone already holds stays visible. */
export function grantableRoles<T extends { key: string }>(roles: readonly T[], myRole: string | null | undefined, mayGiveOffice: boolean, current?: string | null): T[] {
  if (myRole === "super_admin" || myRole === "admin") return [...roles];
  return roles.filter((r) => r.key === current || (!ADMIN_GIVEN_ROLES.has(r.key) && (mayGiveOffice || SITE_ROLES.has(r.key))));
}
