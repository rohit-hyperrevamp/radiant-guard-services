import { supabase } from "@/integrations/supabase/client";
import type { PermissionAction } from "@/lib/rbac-modules";
import { moduleSupportsApprove } from "@/lib/rbac-modules";

/** Modules the "admin" role reaches only through Access Control (not automatically). */
export const ADMIN_FOLLOWS_ACCESS_CONTROL = new Set(["invoice", "assets"]);

export type RoleRow = {
  key: string;
  name: string;
  description: string;
  is_system: boolean;
  sort_order: number;
};

export type PermissionRow = {
  id?: string;
  role_key: string;
  module_key: string;
  sub_module_key: string; // '' for module-level
  can_view: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
};

export type PermKey = `${string}::${string}`; // `${module_key}::${sub_module_key}`

export function permKey(moduleKey: string, subModuleKey = ""): PermKey {
  return `${moduleKey}::${subModuleKey}` as PermKey;
}

type Cell = { can_view: boolean; can_edit: boolean; can_delete: boolean; can_approve: boolean };
const anyOn = (c: Cell | undefined) => !!c && (c.can_view || c.can_edit || c.can_delete || c.can_approve);

/**
 * The rows Save writes for one role, department, designation or person. A saved row with every box off is a deliberate
 * "no" and stays until a box is ticked; a switch inside a module that was on and is now unticked becomes such a "no"
 * (without a row it would follow the module again). "Revoke all" writes no new "no": access goes back to the next level.
 */
export function permRowsToSave(draft: ReadonlyMap<PermKey, Cell>, saved: ReadonlyMap<PermKey, Cell>): PermissionRow[] {
  const some = [...draft.values()].some(anyOn);
  // A whole module taken away here goes back to the next level, its switches with it.
  const withdrawn = (m: string) => anyOn(saved.get(permKey(m))) && !anyOn(draft.get(permKey(m)));
  const out: PermissionRow[] = [];
  for (const key of new Set([...draft.keys(), ...saved.keys()])) {
    const [module_key, sub_module_key] = key.split("::");
    const now = draft.get(key), was = saved.get(key);
    if (anyOn(now)) out.push({ role_key: "", module_key, sub_module_key, ...now! });
    else if (was && (!anyOn(was) || (some && sub_module_key !== "" && !withdrawn(module_key)))) out.push({ role_key: "", module_key, sub_module_key, ...EMPTY_PERM });
  }
  return out;
}

export const EMPTY_PERM = {
  can_view: false,
  can_edit: false,
  can_delete: false,
  can_approve: false,
};

export async function fetchRoles(): Promise<RoleRow[]> {
  const { data, error } = await supabase
    .from("roles")
    .select("key,name,description,is_system,sort_order")
    .order("sort_order");
  if (error) throw error;
  return (data ?? []) as RoleRow[];
}

export async function fetchRolePermissions(roleKey: string): Promise<PermissionRow[]> {
  const { data, error } = await supabase
    .from("role_permissions")
    .select("id,role_key,module_key,sub_module_key,can_view,can_edit,can_delete,can_approve")
    .eq("role_key", roleKey);
  if (error) throw error;
  return (data ?? []) as PermissionRow[];
}

export async function saveRolePermissions(
  roleKey: string,
  rows: PermissionRow[],
): Promise<void> {
  // One database step: a failed save never leaves the role without its access.
  const payload = rows.map((r) => ({
    module_key: r.module_key,
    sub_module_key: r.sub_module_key ?? "",
    can_view: r.can_view,
    can_edit: r.can_edit,
    can_delete: r.can_delete,
    can_approve: r.can_approve,
  }));
  const { error } = await supabase.rpc("save_role_permissions" as never, { _role_key: roleKey, _rows: payload } as never);
  if (error) throw error;
}

// Enforce action implications: edit ⇒ view, delete ⇒ edit+view, approve ⇒ view.
export function normalizePerm(p: {
  can_view: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
}) {
  const can_delete = p.can_delete;
  const can_edit = p.can_edit || can_delete;
  const can_approve = p.can_approve;
  const can_view = p.can_view || can_edit || can_approve;
  return { can_view, can_edit, can_delete, can_approve };
}

type PermCell = {
  can_view: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
};

export function hasFromMap(
  map: Map<PermKey, PermCell>,
  moduleKey: string,
  subModuleKey: string,
  action: PermissionAction,
): boolean {
  const row = map.get(permKey(moduleKey, subModuleKey));
  if (!row) return false;
  if (action === "view") return row.can_view;
  if (action === "edit") return row.can_edit;
  if (action === "delete") return row.can_delete;
  return row.can_approve;
}

// ---------------- Runtime enforcement ----------------
import { useQuery } from "@tanstack/react-query";
import { readStoredAuthUser, useAuth, SUPER_ADMIN_PHONE } from "@/lib/auth";
import {
  isAdminConsoleRole,
  isFieldOfficerRole,
  isGuardRole,
  ROLE_KEYS,
} from "@/lib/role-keys";

// Tiny local snapshot of the signed-in user's role + permissions. Purely a
// paint accelerator: every read still revalidates against the server, and the
// database keeps enforcing access.
const roleCacheKey = (phone: string) => `rbac:role:${phone}`;
const permsCacheKey = (roleKey: string) => `rbac:perms2:${roleKey}`;

function readCache<T>(key: string): T | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable — cache is optional */
  }
}

export type PermCheck = (moduleKey: string, action?: PermissionAction) => boolean;
export type SubPermCheck = (moduleKey: string, subModuleKey: string, action?: PermissionAction) => boolean;
export type ActionPermCheck = (
  moduleKey: string,
  actionKey: string,
  action: PermissionAction,
  fallback?: boolean,
) => boolean;

export function useCurrentPermissions(): {
  isLoading: boolean;
  isSuperAdmin: boolean;
  isAdminConsole: boolean;
  isFieldOfficer: boolean;
  isGuard: boolean;
  roleKey: string | null;
  can: PermCheck;
  canSub: SubPermCheck;
  canAction: ActionPermCheck;
  canWidget: (widgetKey: string) => boolean;
  /** Leadership-only widget: only an Access Control row (View) shows it — the "admin" role included. */
  canWidgetGranted: (widgetKey: string) => boolean;
  /** Sees and decides employees' documents: Recruitment team (and Super Admin). */
  canReviewDocuments: boolean;
  canExport: (moduleKey: string) => boolean;
  /** Explicit-grant switch: only an Access Control row (View) allows it. */
  canExplicit: (moduleKey: string, subKey: string) => boolean;
  /** Feature switch: explicit row wins, else module View. */
  canSwitch: (moduleKey: string, subKey: string) => boolean;
  /** Restriction switch: an explicit Access Control row decides; no row = allowed. */
  canUnlessDenied: (moduleKey: string, subKey: string, action?: PermissionAction) => boolean;
} {
  const { user } = useAuth();
  // Separate useAuth consumers hydrate independently. Read the already-written
  // login snapshot as a synchronous fallback so route guards cannot classify a
  // signed-in administrator as frontline during that brief hand-off.
  const effectiveUser = user ?? readStoredAuthUser();
  const phone = effectiveUser?.phone?.replace(/\D/g, "").slice(-10) ?? "";
  // Phone allowlist retained as a bootstrap bypass: the three super-admin
  // phones don't exist as candidate rows so removing this would lock them
  // out. DB `is_admin_user()` mirrors the same allowlist.
  const isSuperAdminByPhone = phone === SUPER_ADMIN_PHONE;
  // The authenticated app role is written synchronously by the successful
  // login flow. Honour it as well as the phone bootstrap so routing cannot
  // briefly demote a restored super-admin session while role data hydrates.
  const isSuperAdminByAuthRole = effectiveUser?.role === "super_admin";

  const roleQ = useQuery({
    queryKey: ["rbac", "current-role", phone],
    enabled: !!phone,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("candidates")
        .select("role_key")
        .eq("mobile", phone).neq("status", "inactive")
        .maybeSingle();
      if (error) throw error;
      const key = (data?.role_key as string | undefined) ?? null;
      writeCache(roleCacheKey(phone), key);
      return key;
    },
    // The shell is gated on this read. Serve the last known role instantly and
    // revalidate in the background so navigation never blanks the interface.
    initialData: () => readCache<string | null>(roleCacheKey(phone)) ?? undefined,
    initialDataUpdatedAt: 0,
    staleTime: 5 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const roleKey = roleQ.data ?? null;
  const isSuperAdmin =
    isSuperAdminByPhone ||
    isSuperAdminByAuthRole ||
    roleKey === ROLE_KEYS.SUPER_ADMIN ||
    roleKey === ROLE_KEYS.ADMIN;
  // The "admin" role opens every module except those in ADMIN_FOLLOWS_ACCESS_CONTROL (owner 21-Dec: Invoice is
  // finance + leadership only) — there it follows Access Control like everyone else. Super Admin is never limited.
  const isAdminRoleOnly =
    roleKey === ROLE_KEYS.ADMIN && !isSuperAdminByPhone && !isSuperAdminByAuthRole;
  const full = (moduleKey: string) => isSuperAdmin && !(isAdminRoleOnly && ADMIN_FOLLOWS_ACCESS_CONTROL.has(moduleKey));

  const permsQ = useQuery({
    queryKey: ["rbac", "current-perms", roleKey, phone],
    enabled: !!roleKey && (!isSuperAdmin || isAdminRoleOnly),
    queryFn: async () => {
      // Effective access: employee rules > department rules > role rules.
      const { data, error } = await supabase.rpc("current_user_effective_permissions" as never);
      if (error) throw error;
      const rows = ((data ?? []) as unknown as PermissionRow[]).map((r) => ({ ...r, role_key: roleKey as string }));
      writeCache(permsCacheKey(roleKey as string), rows);
      return rows;
    },
    initialData: () =>
      roleKey ? readCache<PermissionRow[]>(permsCacheKey(roleKey)) ?? undefined : undefined,
    initialDataUpdatedAt: 0,
    staleTime: 5 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
  });

  const map = new Map<string, PermissionRow>();
  for (const r of permsQ.data ?? []) {
    map.set(`${r.module_key}::${r.sub_module_key ?? ""}`, r);
  }

  const valueFor = (r: PermissionRow | undefined, action: PermissionAction) => {
    if (!r) return false;
    if (action === "view") return r.can_view;
    if (action === "edit") return r.can_edit;
    if (action === "delete") return r.can_delete;
    return r.can_approve;
  };

  const can: PermCheck = (moduleKey, action = "view") => {
    if (full(moduleKey)) return action === "approve" ? moduleSupportsApprove(moduleKey) : true;
    if (action === "approve" && !moduleSupportsApprove(moduleKey)) return false;
    // Module-level grant
    const m = map.get(`${moduleKey}::`);
    if (valueFor(m, action)) return true;
    // Any sub-module granted counts as access to parent group
    for (const [k, r] of map) {
      if (k.startsWith(`${moduleKey}::`) && k !== `${moduleKey}::` && valueFor(r, action)) return true;
    }
    return false;
  };

  const canSub: SubPermCheck = (moduleKey, subModuleKey, action = "view") => {
    if (full(moduleKey)) return action === "approve" ? moduleSupportsApprove(moduleKey) : true;
    if (action === "approve" && !moduleSupportsApprove(moduleKey)) return false;
    const subGrant = map.get(`${moduleKey}::${subModuleKey}`);
    if (subGrant) return valueFor(subGrant, action);

    // If a role has explicit sub-module rows for this module, those rows are the
    // authority. Do not let the parent module row accidentally expose every child.
    const hasAnySubGrant = Array.from(map.keys()).some(
      (k) => k.startsWith(`${moduleKey}::`) && k !== `${moduleKey}::`,
    );
    if (hasAnySubGrant) return false;

    const moduleGrant = map.get(`${moduleKey}::`);
    return valueFor(moduleGrant, action);
  };

  // Action-level grant (e.g. attendance::reopen). An explicit row for the action
  // is the authority; without one we fall back so existing access keeps working.
  const canAction: ActionPermCheck = (moduleKey, actionKey, action, fallback) => {
    if (full(moduleKey)) return true;
    const r = map.get(`${moduleKey}::${actionKey}`);
    if (r) return valueFor(r, action);
    // Other actions listed for this module but not this one → no access, so an
    // unrelated grant (e.g. edit contract) never unlocks a different action.
    const listsActions = Array.from(map.keys()).some(
      (k) => k.startsWith(`${moduleKey}::`) && k !== `${moduleKey}::`,
    );
    if (listsActions) return false;
    const moduleRow = map.get(`${moduleKey}::`);
    if (moduleRow) return valueFor(moduleRow, action);
    return fallback ?? false;
  };

  // Dashboard widget visibility: explicit dashboard::w_* row wins, else shown.
  const canWidget = (widgetKey: string) => {
    if (isSuperAdmin) return true;
    const r = map.get(`dashboard::w_${widgetKey}`);
    return r ? r.can_view : true;
  };

  // Leadership-only widgets (e.g. the Morning brief): no row = hidden, and the "admin" role needs its row too.
  const canWidgetGranted = (widgetKey: string) =>
    (isSuperAdmin && !isAdminRoleOnly) || map.get(`dashboard::w_${widgetKey}`)?.can_view === true;

  // Employees' documents: the Recruitment team only (owner 28-Dec) — the same switch the database checks.
  const canReviewDocuments = (isSuperAdmin && !isAdminRoleOnly) || map.get("employees::document_review")?.can_approve === true;

  // Export: explicit <module>::export row wins, else follows module View.
  const canExport = (moduleKey: string) => {
    if (full(moduleKey)) return true;
    const r = map.get(`${moduleKey}::export`);
    return r ? r.can_view : can(moduleKey, "view");
  };

  const canExplicit = (moduleKey: string, subKey: string) => {
    if (full(moduleKey)) return true;
    return map.get(`${moduleKey}::${subKey}`)?.can_view === true;
  };

  // Feature switch: explicit <module>::<sub> row wins, else follows module View.
  const canSwitch = (moduleKey: string, subKey: string) => {
    if (full(moduleKey)) return true;
    const r = map.get(`${moduleKey}::${subKey}`);
    return r ? r.can_view : can(moduleKey, "view");
  };

  // Restriction switch: explicit <module>::<sub> row decides, else allowed (whoever reaches the screen).
  const canUnlessDenied = (moduleKey: string, subKey: string, action: PermissionAction = "edit") => {
    if (full(moduleKey)) return true;
    const r = map.get(`${moduleKey}::${subKey}`);
    return r ? valueFor(r, action) : true;
  };

  return {
    // Cached values prevent blank screens, but routing must wait for the live
    // role and permission reads so an old device cache cannot select a stale dashboard.
    isLoading: (!isSuperAdmin || isAdminRoleOnly) && (roleQ.isLoading || roleQ.isFetching || permsQ.isLoading || permsQ.isFetching),
    isSuperAdmin,
    isAdminConsole: isSuperAdmin || isAdminConsoleRole(roleKey),
    isFieldOfficer: !isSuperAdmin && isFieldOfficerRole(roleKey),
    isGuard: !isSuperAdmin && isGuardRole(roleKey),
    roleKey,
    can,
    canSub,
    canAction,
    canWidget,
    canWidgetGranted,
    canReviewDocuments,
    canExport,
    canExplicit,
    canSwitch,
    canUnlessDenied,
  };
}

// ---------------- Department / employee overrides ----------------
export type OverrideScope = "department" | "employee" | "designation";

export async function fetchOverrides(scope: OverrideScope, scopeId: string, departmentId: string | null = null): Promise<PermissionRow[]> {
  let q = supabase
    .from("access_overrides" as never)
    .select("id,module_key,sub_module_key,can_view,can_edit,can_delete,can_approve")
    .eq("scope_type", scope)
    .eq("scope_id", scopeId);
  // The database ignores department_id on a person's own rows, so read/replace all of them.
  if (scope !== "employee") q = departmentId ? q.eq("department_id", departmentId) : q.is("department_id", null);
  const { data, error } = await q;
  if (error) throw error;
  return ((data ?? []) as unknown as PermissionRow[]).map((r) => ({ ...r, role_key: "" }));
}

export async function saveOverrides(scope: OverrideScope, scopeId: string, rows: PermissionRow[], departmentId: string | null = null): Promise<void> {
  const { error } = await supabase.rpc("save_access_overrides" as never, {
    _scope: scope,
    _scope_id: scopeId,
    _department_id: departmentId,
    _rows: rows.map((r) => ({
      module_key: r.module_key,
      sub_module_key: r.sub_module_key ?? "",
      can_view: r.can_view,
      can_edit: r.can_edit,
      can_delete: r.can_delete,
      can_approve: r.can_approve,
    })),
  } as never);
  if (error) throw error;
}

// ---------------- Per-person (employee scope) overrides ----------------

export type EmployeeOverrideSummary = {
  candidate_id: string;
  full_name: string | null;
  employee_code: string | null;
  status: string | null;
  role_key: string | null;
  designation: string | null;
  department: string | null;
  override_count: number;
  module_count: number;
};

/** Everyone with scope 'employee' rows in access_overrides, with their profile and row counts. */
export async function fetchEmployeeOverrideSummary(): Promise<EmployeeOverrideSummary[]> {
  const rows: { scope_id: string; module_key: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("access_overrides" as never)
      .select("id,scope_id,module_key")
      .eq("scope_type", "employee")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    const page = (data ?? []) as unknown as { scope_id: string; module_key: string }[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const counts = new Map<string, { rows: number; modules: Set<string> }>();
  for (const r of rows) {
    const id = String(r.scope_id);
    const c = counts.get(id) ?? { rows: 0, modules: new Set<string>() };
    c.rows += 1;
    c.modules.add(r.module_key);
    counts.set(id, c);
  }
  const ids = [...counts.keys()];
  if (ids.length === 0) return [];

  type Cand = {
    id: string;
    full_name: string | null;
    employee_code: string | null;
    status: string | null;
    role_key: string | null;
    designation_id: string | null;
    department_id: string | null;
  };
  const people = new Map<string, Cand>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("candidates")
      .select("id,full_name,employee_code,status,role_key,designation_id,department_id")
      .in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const c of (data ?? []) as unknown as Cand[]) people.set(c.id, c);
  }
  const [desigs, depts] = await Promise.all([
    supabase.from("designations").select("id,name").range(0, 1999),
    supabase.from("departments").select("id,name").range(0, 999),
  ]);
  if (desigs.error) throw desigs.error;
  if (depts.error) throw depts.error;
  const desigName = new Map(((desigs.data ?? []) as { id: string; name: string | null }[]).map((d) => [d.id, d.name]));
  const deptName = new Map(((depts.data ?? []) as { id: string; name: string | null }[]).map((d) => [d.id, d.name]));

  return ids
    .map((id) => {
      const c = people.get(id);
      const n = counts.get(id)!;
      return {
        candidate_id: id,
        full_name: c?.full_name ?? null,
        employee_code: c?.employee_code ?? null,
        status: c?.status ?? null,
        role_key: c?.role_key ?? null,
        designation: c?.designation_id ? desigName.get(c.designation_id) ?? null : null,
        department: c?.department_id ? deptName.get(c.department_id) ?? null : null,
        override_count: n.rows,
        module_count: n.modules.size,
      };
    })
    .sort((a, b) => (a.full_name ?? "~").localeCompare(b.full_name ?? "~"));
}

export type AccessSource = "employee" | "designation_in_department" | "designation" | "department" | "role";

export type EffectivePermissionRow = {
  module_key: string;
  sub_module_key: string;
  can_view: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  source: AccessSource;
};

export type EffectiveAccessInputs = {
  employee: PermissionRow[];
  designationInDepartment: PermissionRow[];
  designation: PermissionRow[];
  department: PermissionRow[];
  role: PermissionRow[];
};

/**
 * Same order as the database (`effective_permissions_for` / `current_user_effective_permissions`):
 * per module, the most specific override level holding ANY row for it wins outright
 * (employee > designation-in-department > designation > department); modules with no
 * override fall back to the role's rows. Levels are never merged inside one module.
 */
export function resolveEffectivePermissions(inputs: EffectiveAccessInputs): EffectivePermissionRow[] {
  const levels: [AccessSource, PermissionRow[]][] = [
    ["employee", inputs.employee],
    ["designation_in_department", inputs.designationInDepartment],
    ["designation", inputs.designation],
    ["department", inputs.department],
  ];
  const winner = new Map<string, AccessSource>();
  for (const [source, rows] of levels) {
    for (const r of rows) if (!winner.has(r.module_key)) winner.set(r.module_key, source);
  }
  const strip = (r: PermissionRow, source: AccessSource): EffectivePermissionRow => ({
    module_key: r.module_key,
    sub_module_key: r.sub_module_key ?? "",
    can_view: r.can_view,
    can_edit: r.can_edit,
    can_delete: r.can_delete,
    can_approve: r.can_approve,
    source,
  });
  const out: EffectivePermissionRow[] = [];
  for (const [source, rows] of levels) {
    for (const r of rows) if (winner.get(r.module_key) === source) out.push(strip(r, source));
  }
  for (const r of inputs.role) if (!winner.has(r.module_key)) out.push(strip(r, "role"));
  return out;
}

export type EffectiveAccessProfile = {
  full_name: string | null;
  employee_code: string | null;
  role_key: string | null;
  department_id: string | null;
  designation_id: string | null;
};

/**
 * Everything a person's access is built from except their own rows (the editor supplies
 * those, so the preview follows unsaved changes). `effective_permissions_for` is revoked
 * from browser roles, so the admin screen resolves the same tables with the same order.
 */
export async function fetchEffectiveAccessBase(candidateId: string): Promise<{
  profile: EffectiveAccessProfile | null;
  inputs: Omit<EffectiveAccessInputs, "employee">;
}> {
  const { data, error } = await supabase
    .from("candidates")
    .select("full_name,employee_code,role_key,department_id,designation_id")
    .eq("id", candidateId)
    .maybeSingle();
  if (error) throw error;
  const profile = (data ?? null) as EffectiveAccessProfile | null;
  const empty: PermissionRow[] = [];
  if (!profile) {
    return { profile: null, inputs: { designationInDepartment: empty, designation: empty, department: empty, role: empty } };
  }
  const [designationInDepartment, designation, department, role] = await Promise.all([
    profile.designation_id && profile.department_id
      ? fetchOverrides("designation", profile.designation_id, profile.department_id)
      : Promise.resolve(empty),
    profile.designation_id ? fetchOverrides("designation", profile.designation_id, null) : Promise.resolve(empty),
    profile.department_id ? fetchOverrides("department", profile.department_id, null) : Promise.resolve(empty),
    profile.role_key ? fetchRolePermissions(profile.role_key) : Promise.resolve(empty),
  ]);
  return { profile, inputs: { designationInDepartment, designation, department, role } };
}
