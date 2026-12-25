import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  Lock,
  Pencil,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCog,
} from "lucide-react";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { EmployeePicker } from "@/components/EmployeePicker";
import { PageHeader } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import {
  PERMISSION_ACTIONS,
  RBAC_MODULES,
  moduleSupportsApprove,
  type ModuleDef,
  type PermissionAction,
} from "@/lib/rbac-modules";
import {
  EMPTY_PERM,
  fetchEffectiveAccessBase,
  fetchEmployeeOverrideSummary,
  fetchOverrides,
  resolveEffectivePermissions,
  fetchRolePermissions,
  fetchRoles,
  saveOverrides,
  normalizePerm,
  permKey,
  saveRolePermissions,
  type AccessSource,
  type EffectivePermissionRow,
  type EmployeeOverrideSummary,
  type PermKey,
  type PermissionRow,
  type RoleRow,
} from "@/lib/rbac";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/rbac")({
  head: () => ({
    meta: [
      { title: "Access Control | Radiant Guard Services" },
      { name: "description", content: "Manage role permissions across application modules." },
      { property: "og:title", content: "Access Control | Radiant Guard Services" },
      { property: "og:description", content: "Manage role permissions across application modules." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RBACPage,
});

type PermState = {
  can_view: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
};
type PermMap = Map<PermKey, PermState>;

const ACTION_META: Record<
  PermissionAction,
  { label: string; icon: React.ComponentType<{ className?: string }>; tint: string }
> = {
  view: { label: "View", icon: Eye, tint: "text-sky-500" },
  edit: { label: "Edit", icon: Pencil, tint: "text-amber-500" },
  delete: { label: "Delete", icon: Trash2, tint: "text-rose-500" },
  approve: { label: "Approve", icon: CheckCircle2, tint: "text-emerald-500" },
};

function permFlag(p: PermState, a: PermissionAction): boolean {
  if (a === "view") return p.can_view;
  if (a === "edit") return p.can_edit;
  if (a === "delete") return p.can_delete;
  return p.can_approve;
}

function buildMap(rows: PermissionRow[]): PermMap {
  const m: PermMap = new Map();
  for (const r of rows) {
    m.set(permKey(r.module_key, r.sub_module_key ?? ""), {
      can_view: r.can_view,
      can_edit: r.can_edit,
      can_delete: r.can_delete,
      can_approve: r.can_approve,
    });
  }
  return m;
}

function mapToRows(map: PermMap): PermissionRow[] {
  const out: PermissionRow[] = [];
  map.forEach((perm, key) => {
    const [module_key, sub_module_key] = key.split("::");
    if (!perm.can_view && !perm.can_edit && !perm.can_delete && !perm.can_approve) return;
    out.push({
      role_key: "",
      module_key,
      sub_module_key,
      ...perm,
    });
  });
  return out;
}

function getCell(map: PermMap, moduleKey: string, sub: string): PermState {
  return map.get(permKey(moduleKey, sub)) ?? { ...EMPTY_PERM };
}

function setCell(map: PermMap, moduleKey: string, sub: string, perm: PermState): PermMap {
  const next = new Map(map);
  next.set(permKey(moduleKey, sub), normalizePerm(perm));
  return next;
}

/** Tri-state for a parent column based on sub-modules. */
type Tri = "none" | "some" | "all";
function aggregate(
  map: PermMap,
  mod: ModuleDef,
  action: PermissionAction,
): Tri {
  if (action === "approve" && !moduleSupportsApprove(mod.key)) return "none";
  if (mod.subModules.length === 0) {
    return permFlag(getCell(map, mod.key, ""), action) ? "all" : "none";
  }
  let on = 0;
  for (const s of mod.subModules) {
    if (permFlag(getCell(map, mod.key, s.key), action)) on++;
  }
  if (on === 0) return "none";
  if (on === mod.subModules.length) return "all";
  return "some";
}

function setParent(
  map: PermMap,
  mod: ModuleDef,
  action: PermissionAction,
  on: boolean,
): PermMap {
  if (action === "approve" && !moduleSupportsApprove(mod.key)) return map;
  let next = map;
  if (mod.subModules.length === 0) {
    const cur = getCell(next, mod.key, "");
    next = setCell(next, mod.key, "", { ...cur, [`can_${action}`]: on });
    return next;
  }
  for (const s of mod.subModules) {
    const cur = getCell(next, mod.key, s.key);
    next = setCell(next, mod.key, s.key, { ...cur, [`can_${action}`]: on });
  }
  // Also stamp parent row for aggregate quick-checks
  const curP = getCell(next, mod.key, "");
  next = setCell(next, mod.key, "", { ...curP, [`can_${action}`]: on });
  return next;
}

function grantAll(map: PermMap, mod: ModuleDef): PermMap {
  let next = map;
  const full: PermState = {
    can_view: true,
    can_edit: true,
    can_delete: true,
    can_approve: moduleSupportsApprove(mod.key),
  };
  if (mod.subModules.length === 0) {
    next = setCell(next, mod.key, "", full);
    return next;
  }
  for (const s of mod.subModules) {
    next = setCell(next, mod.key, s.key, full);
  }
  next = setCell(next, mod.key, "", full);
  return next;
}

function clearAll(map: PermMap, mod: ModuleDef): PermMap {
  let next = map;
  const none = { ...EMPTY_PERM };
  if (mod.subModules.length === 0) {
    next = setCell(next, mod.key, "", none);
    return next;
  }
  for (const s of mod.subModules) {
    next = setCell(next, mod.key, s.key, none);
  }
  next = setCell(next, mod.key, "", none);
  return next;
}

function mapsEqual(a: PermMap, b: PermMap): boolean {
  if (a.size !== b.size) {
    // size mismatch only matters if either side has any "true" not present in the other
  }
  const allKeys = new Set<PermKey>([...a.keys(), ...b.keys()]);
  for (const k of allKeys) {
    const x = a.get(k) ?? EMPTY_PERM;
    const y = b.get(k) ?? EMPTY_PERM;
    if (
      x.can_view !== y.can_view ||
      x.can_edit !== y.can_edit ||
      x.can_delete !== y.can_delete ||
      x.can_approve !== y.can_approve
    ) {
      return false;
    }
  }
  return true;
}

function RBACPage() {
  const queryClient = useQueryClient();
  const [activeRole, setActiveRole] = useState<string>("guard");
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    RBAC_MODULES.reduce((acc, m) => ({ ...acc, [m.key]: m.subModules.length > 0 }), {}),
  );
  const [draft, setDraft] = useState<PermMap>(new Map());

  // Default: Department → Designation (access follows the post, so a successor inherits it automatically).
  const [mode, setMode] = useState<"role" | "department" | "designation" | "employee">("department");
  const [personSearch, setPersonSearch] = useSessionState("admin.rbac:person-search", "");
  const [personTab, setPersonTab] = useSessionState("admin.rbac:person-tab", "all");
  const deferredPersonSearch = useDeferredValue(personSearch);
  const [activeDept, setActiveDept] = useState<string>("");
  const [applyTo, setApplyTo] = useState<"department" | "designation">("designation");
  const [activeEmp, setActiveEmp] = useState<{ id: string; label: string } | null>(null);
  const [empSearch, setEmpSearch] = useState("");

  const rolesQuery = useQuery({ queryKey: ["rbac", "roles"], queryFn: fetchRoles });
  const deptQuery = useQuery({
    queryKey: ["rbac", "departments"],
    queryFn: async () => {
      const { data, error } = await supabase.from("departments").select("id,name").eq("enabled", true).order("name");
      if (error) throw error;
      return (data ?? []) as { id: string; name: string }[];
    },
  });
  const depts = deptQuery.data ?? [];
  const deptId = activeDept || depts[0]?.id || "";
  const deptName = depts.find((d) => d.id === deptId)?.name ?? "";

  const pickDesignation = mode === "designation" || (mode === "department" && applyTo === "designation");
  // Designations offered: in department mode, only those held by employees of that department.
  const empQuery = useQuery({
    queryKey: ["rbac", "designations", mode, deptId, empSearch.trim()],
    enabled: pickDesignation && (mode === "designation" || !!deptId),
    queryFn: async () => {
      let ids: string[] | null = null;
      if (mode === "department") {
        const { data, error } = await supabase
          .from("candidates")
          .select("designation_id")
          .eq("department_id", deptId)
          .not("designation_id", "is", null)
          .range(0, 4999);
        if (error) throw error;
        ids = Array.from(new Set((data ?? []).map((r) => String((r as { designation_id: string }).designation_id))));
        if (ids.length === 0) return [];
      }
      let q = supabase.from("designations").select("id,name,code").eq("enabled", true).order("name").range(0, 99);
      if (ids) q = q.in("id", ids);
      const term = empSearch.trim().replace(/[,%()]/g, "");
      if (term) q = q.or(`name.ilike.%${term}%,code.ilike.%${term}%`);
      const { data, error } = await q;
      if (error) throw error;
      return ((data ?? []) as { id: string; name: string | null; code: string | null }[]).map((d) => ({
        id: d.id, full_name: d.name, employee_code: d.code,
      }));
    },
  });

  const target: { scope: "role" | "department" | "designation" | "employee"; id: string; dept: string | null } =
    mode === "role"
      ? { scope: "role", id: activeRole, dept: null }
      : mode === "employee"
        ? { scope: "employee", id: activeEmp?.id ?? "", dept: null }
      : pickDesignation
        ? { scope: "designation", id: activeEmp?.id ?? "", dept: mode === "department" ? deptId : null }
        : { scope: "department", id: deptId, dept: null };

  const permsQuery = useQuery({
    queryKey: ["rbac", "perms", target.scope, target.id, target.dept],
    queryFn: () =>
      target.scope === "role" ? fetchRolePermissions(target.id) : fetchOverrides(target.scope, target.id, target.dept),
    enabled: !!target.id,
  });

  const serverMap = useMemo(
    () => buildMap(permsQuery.data ?? []),
    [permsQuery.data],
  );

  useEffect(() => {
    setDraft(serverMap);
  }, [serverMap]);

  const isSuper = mode === "role" && activeRole === "super_admin";
  const noTarget = !target.id;
  const dirty = !isSuper && !mapsEqual(draft, serverMap);

  // ---- Employees tab: everyone with their own rows, and the chosen person's resulting access ----
  const personListQuery = useQuery({
    queryKey: ["rbac", "employee-overrides"],
    queryFn: fetchEmployeeOverrideSummary,
    enabled: mode === "employee",
  });
  const personList = personListQuery.data ?? [];
  const personIsActive = (p: EmployeeOverrideSummary) => (p.status ?? "").toLowerCase() === "active";
  const personTabRows = personList.filter((p) =>
    personTab === "active" ? personIsActive(p) : personTab === "inactive" ? !personIsActive(p) : true,
  );
  const personRows = rankBySearch(personTabRows, deferredPersonSearch, (p) => [p.full_name, p.employee_code, p.designation, p.department, p.role_key]);

  const personBaseQuery = useQuery({
    queryKey: ["rbac", "effective-base", activeEmp?.id ?? ""],
    queryFn: () => fetchEffectiveAccessBase(activeEmp!.id),
    enabled: mode === "employee" && !!activeEmp?.id,
  });
  const personProfile = personBaseQuery.data?.profile ?? null;
  const personLabel = activeEmp
    ? activeEmp.label ||
      (personProfile
        ? `${personProfile.full_name ?? "Unnamed"}${personProfile.employee_code ? ` · ${personProfile.employee_code}` : ""}`
        : "")
    : "";
  // Follows the editor (unsaved changes included) so the admin sees the outcome before saving.
  const effectiveRows = useMemo(
    () =>
      personBaseQuery.data
        ? resolveEffectivePermissions({
            // Saved rows as they are; with edits, exactly what Save would write.
            employee: dirty ? mapToRows(draft) : (permsQuery.data ?? []),
            ...personBaseQuery.data.inputs,
          })
        : [],
    [personBaseQuery.data, permsQuery.data, draft, dirty],
  );

  const removePersonMutation = useMutation({
    mutationFn: async (p: { id: string; label: string }) => {
      await saveOverrides("employee", p.id, []);
      return p;
    },
    onSuccess: async (p) => {
      void logActivity({
        module: "Role-Based Access Control",
        action: "delete",
        entityType: "employee",
        entityId: p.id,
        entityLabel: p.label,
      });
      toast.success("Personal access removed", { description: `${p.label} now follows their designation, department and role.` });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["rbac", "employee-overrides"] }),
        queryClient.invalidateQueries({ queryKey: ["rbac", "perms", "employee", p.id] }),
      ]);
    },
    onError: (e) => {
      toast.error("Could not remove access", { description: e instanceof Error ? e.message : String(e) });
    },
  });

  const removePerson = async (p: { id: string; label: string; count: number }) => {
    const ok = await confirmAction({
      title: "Remove this person's own access?",
      description: `${p.label}: ${p.count} switch${p.count === 1 ? "" : "es"} will be deleted. They will follow their designation, department and role access again.`,
      confirmText: "Remove",
      destructive: true,
    });
    if (ok) removePersonMutation.mutate({ id: p.id, label: p.label });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (target.scope === "role") await saveRolePermissions(target.id, mapToRows(draft));
      else {
        const rows = mapToRows(draft);
        if (target.scope === "employee") {
          // A saved person row with every switch off is a deliberate block ("no access to this
          // module for this person"). mapToRows drops all-off cells, which would silently give
          // the module back through designation/department/role — keep the blocks still all off.
          const { data, error } = await supabase
            .from("access_overrides" as never)
            .select("module_key,sub_module_key,can_view,can_edit,can_delete,can_approve")
            .eq("scope_type", "employee")
            .eq("scope_id", target.id);
          if (error) throw error;
          for (const b of (data ?? []) as unknown as PermissionRow[]) {
            if (b.can_view || b.can_edit || b.can_delete || b.can_approve) continue;
            const cell = draft.get(`${b.module_key}::${b.sub_module_key ?? ""}`);
            if (cell && (cell.can_view || cell.can_edit || cell.can_delete || cell.can_approve)) continue;
            rows.push({ role_key: "", module_key: b.module_key, sub_module_key: b.sub_module_key ?? "", can_view: false, can_edit: false, can_delete: false, can_approve: false });
          }
        }
        await saveOverrides(target.scope, target.id, rows, target.dept);
      }
    },
    onSuccess: async () => {
      const role = rolesQuery.data?.find((r) => r.key === activeRole);
      const label =
        target.scope === "role" ? role?.name ?? activeRole
        : target.scope === "employee" ? personLabel || "Employee"
        : target.scope === "department" ? `${deptName} department`
        : mode === "department" ? `${activeEmp?.label ?? ""} in ${deptName}` : `${activeEmp?.label ?? ""} (all departments)`;
      void logActivity({
        module: "Role-Based Access Control",
        action: "update",
        entityType: target.scope,
        entityId: target.id,
        entityLabel: label,
      });
      toast.success("Permissions saved", { description: label });
      await queryClient.invalidateQueries({ queryKey: ["rbac", "perms", target.scope, target.id, target.dept] });
      if (target.scope === "employee") await queryClient.invalidateQueries({ queryKey: ["rbac", "employee-overrides"] });
    },
    onError: (e) => {
      toast.error("Failed to save permissions", {
        description: errorText(e),
      });
    },
  });

  const roles: RoleRow[] = rolesQuery.data ?? [];

  return (
    <div>
      <PageHeader
        title="Role-Based Access Control"
        description="Pick a department, then a designation, and grant View, Edit, Delete or Approve. Access follows the post, not the person."
        crumbs={[
          { label: "Control Center", to: "/admin/control-center" },
          { label: "Role-Based Access Control" },
        ]}
      />

      <div className="mb-3 grid w-full grid-cols-2 gap-1 rounded-2xl bg-secondary p-1 sm:inline-flex sm:w-auto sm:rounded-lg">
        {(["department", "role", "designation", "employee"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => { setMode(m); setActiveEmp(null); setEmpSearch(""); }}
            className={cn(
              "min-w-0 truncate rounded-xl px-3 py-2 text-[13px] font-medium transition-colors sm:rounded-md sm:px-4 sm:py-1.5 sm:text-sm",
              mode === m ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.14)]" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="sm:hidden">{m === "role" ? "Roles" : m === "department" ? "By department" : m === "designation" ? "By designation" : "One person"}</span>
            <span className="hidden sm:inline">{m === "role" ? "Roles" : m === "department" ? "Department → Designation" : m === "designation" ? "Designation (all departments)" : "One person (exception)"}</span>
          </button>
        ))}
      </div>

      {mode === "employee" && (
        <div className="mb-4">
          <RegisterCard
            title="People with their own access"
            subtitle="Exceptions only — a person's own switches don't pass to whoever replaces them. Prefer Department → Designation."
            actions={
              <div className="w-full sm:w-72">
                <EmployeePicker
                  value={activeEmp?.id ?? ""}
                  onChange={(id) => setActiveEmp(id ? { id, label: "" } : null)}
                  placeholder="Set access for any employee…"
                />
              </div>
            }
            tabs={
              <RegisterTabs
                label="Employee status"
                value={personTab}
                onChange={setPersonTab}
                items={[
                  { value: "all", label: "All", count: personList.length },
                  { value: "active", label: "Active", count: personList.filter(personIsActive).length },
                  { value: "inactive", label: "Not active", count: personList.filter((p) => !personIsActive(p)).length },
                ]}
              />
            }
            search={<RegisterSearch value={personSearch} onChange={setPersonSearch} placeholder="Search name, ID, designation…" />}
            count={`${personRows.length.toLocaleString("en-IN")} of ${personList.length.toLocaleString("en-IN")}`}
          >
            <div className="max-h-[26rem] overflow-auto">
              <table className="ios-table w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-[12px] text-muted-foreground">
                    {["Employee", "Designation", "Department", "Switches", ""].map((h, idx) => (
                      <th key={h || idx} className="whitespace-nowrap px-4 py-3 font-medium">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {personListQuery.isLoading && (
                    <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">Loading…</td></tr>
                  )}
                  {personListQuery.error && (
                    <tr><td colSpan={5} className="p-6 text-center text-destructive">
                      {personListQuery.error instanceof Error ? personListQuery.error.message : "Could not load per-person access."}
                    </td></tr>
                  )}
                  {!personListQuery.isLoading && !personListQuery.error && personRows.length === 0 && (
                    <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">
                      {personList.length === 0 ? "Nobody has their own access yet. Pick an employee above to set some." : "No one matches."}
                    </td></tr>
                  )}
                  {personRows.map((p) => {
                    const label = `${p.full_name ?? "Unknown employee"}${p.employee_code ? ` · ${p.employee_code}` : ""}`;
                    const selected = activeEmp?.id === p.candidate_id;
                    return (
                      <tr
                        key={p.candidate_id}
                        className={cn("border-t border-border transition-colors hover:bg-secondary/60", selected && "bg-accent/10")}
                      >
                        <td data-label="Employee" className="px-4 py-3">
                          <RegisterNameCell
                            name={p.full_name ?? "Unknown employee"}
                            secondary={[p.employee_code, personIsActive(p) ? null : p.status || "not found"].filter(Boolean).join(" · ")}
                          />
                        </td>
                        <td data-label="Designation" className="px-4 py-3">{p.designation ?? "—"}</td>
                        <td data-label="Department" className="px-4 py-3">{p.department ?? "—"}</td>
                        <td data-label="Switches" className="whitespace-nowrap px-4 py-3 tabular-nums">
                          {p.override_count}
                          <span className="ml-1 text-[12px] text-muted-foreground">
                            in {p.module_count} module{p.module_count === 1 ? "" : "s"}
                          </span>
                        </td>
                        <td data-label="Actions" data-col="actions" className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="sm"
                              variant={selected ? "default" : "outline"}
                              className="h-8 rounded-full"
                              onClick={() => setActiveEmp({ id: p.candidate_id, label })}
                            >
                              <UserCog className="mr-1.5 h-4 w-4" />
                              {selected ? "Editing" : "Edit access"}
                            </Button>
                            <RowActionsMenu
                              actions={[
                                {
                                  label: "Remove personal access",
                                  icon: Trash2,
                                  destructive: true,
                                  disabled: removePersonMutation.isPending,
                                  onClick: () => {
                                    void removePerson({ id: p.candidate_id, label, count: p.override_count });
                                  },
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </RegisterCard>
          {!activeEmp && (
            <p className="mt-3 text-xs text-muted-foreground">
              Choose “Edit access” on a person, or pick any employee above, to see and change their own switches.
            </p>
          )}
        </div>
      )}

      {mode === "designation" && (
        <div className="mb-4 space-y-2 rounded-xl border border-border bg-card p-3">
          <Input
            value={empSearch}
            onChange={(e) => setEmpSearch(e.target.value)}
            placeholder="Search designations…"
            className="h-10"
          />
          <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
            {(empQuery.data ?? []).map((e) => {
              const label = `${e.full_name ?? "Unnamed"}${e.employee_code ? ` · ${e.employee_code}` : ""}`;
              return (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => setActiveEmp({ id: e.id, label })}
                  className={cn(
                    "block w-full border-b border-border/50 px-3 py-2 text-left text-sm last:border-0 hover:bg-secondary/40",
                    activeEmp?.id === e.id && "bg-accent/10 font-semibold text-accent",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            Applies to this designation in every department. To limit it to one department, use Departments → Designation in this department.
          </p>
        </div>
      )}
      {mode === "department" && (
        <div className="mb-4 space-y-3">
          <p className="text-[12px] font-medium text-muted-foreground">Step 1 · Department</p>
          <div className="scrollbar-hide -mx-2 flex flex-nowrap items-center gap-2 overflow-x-auto px-2 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            {depts.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setActiveDept(d.id);
                  setActiveEmp(null);
                  setEmpSearch("");
                }}
                className={cn(
                  "inline-flex items-center rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all",
                  d.id === deptId
                    ? "border-accent bg-accent/15 text-accent shadow-sm"
                    : "border-border bg-card text-foreground/75 hover:border-accent/40 hover:text-foreground",
                )}
              >
                {d.name}
              </button>
            ))}
          </div>
          <div className="space-y-2 rounded-xl border border-border bg-card p-3" data-testid="rbac-dept-designation">
            <p className="text-[12px] font-medium text-muted-foreground">Step 2 · Who in {deptName || "this department"}</p>
            {(empQuery.data?.length ?? 0) > 12 && (
              <Input value={empSearch} onChange={(e) => setEmpSearch(e.target.value)} placeholder={`Search designations in ${deptName}…`} className="h-9" />
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => { setApplyTo("department"); setActiveEmp(null); }}
                className={cn(
                  "inline-flex items-center rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all",
                  applyTo === "department" ? "border-accent bg-accent/15 text-accent shadow-sm" : "border-border bg-card text-foreground/75 hover:border-accent/40",
                )}
              >
                Everyone in {deptName || "the department"}
              </button>
              {(empQuery.data ?? []).map((e) => {
                const label = `${e.full_name ?? "Unnamed"}${e.employee_code ? ` · ${e.employee_code}` : ""}`;
                const on = applyTo === "designation" && activeEmp?.id === e.id;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => { setApplyTo("designation"); setActiveEmp({ id: e.id, label }); }}
                    className={cn(
                      "inline-flex items-center rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all",
                      on ? "border-accent bg-accent/15 text-accent shadow-sm" : "border-border bg-card text-foreground/75 hover:border-accent/40",
                    )}
                  >
                    {e.full_name ?? "Unnamed"}
                  </button>
                );
              })}
              {applyTo === "designation" && empQuery.data && empQuery.data.length === 0 && (
                <span className="text-xs text-muted-foreground">No designations held in {deptName} yet.</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {applyTo === "department"
                ? `Applies to everyone in ${deptName || "this department"} unless their designation has its own access.`
                : activeEmp
                  ? `Applies to whoever is ${activeEmp.label.split(" · ")[0]} in ${deptName} — if the person leaves, the next one in that post gets the same access automatically.`
                  : "Pick a designation. Access follows the post, not the person."}
            </p>
          </div>
        </div>
      )}

      {/* Role chip selector */}
      {mode === "role" && (
      <div className="scrollbar-hide -mx-2 mb-3 flex flex-nowrap items-center gap-2 overflow-x-auto px-2 pb-1 sm:mx-0 sm:mb-5 sm:flex-wrap sm:overflow-visible sm:px-0">
        {roles.map((r) => {
          const active = r.key === activeRole;
          return (
            <button
              key={r.key}
              type="button"
              onClick={() => setActiveRole(r.key)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all",
                active
                  ? "border-accent bg-accent/15 text-accent shadow-sm"
                  : "border-border bg-card text-foreground/75 hover:border-accent/40 hover:text-foreground",
              )}
            >
              {r.is_system && <ShieldCheck className="h-3.5 w-3.5" />}
              {r.name}
            </button>
          );
        })}
      </div>
      )}

      {!(mode === "employee" && !activeEmp) && (
      <>
      {/* Active role banner */}
       <div className="mb-4 grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-3 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:rounded-2xl sm:p-4">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-xl",
              isSuper ? "bg-accent/20 text-accent" : "bg-secondary text-foreground",
            )}
          >
            {isSuper ? <Lock className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
          </div>
          <div>
            <div className="font-display text-base font-bold tracking-tight">
              {mode === "role"
                ? roles.find((r) => r.key === activeRole)?.name ?? activeRole
                : mode === "employee"
                  ? personLabel || "Loading…"
                : pickDesignation
                  ? activeEmp ? `${activeEmp.label}${mode === "department" ? ` · ${deptName}` : " · all departments"}` : "Pick a designation"
                  : `${deptName} department`}
            </div>
            <p className="text-xs text-muted-foreground">
              {mode === "employee"
                ? (permsQuery.data?.length ?? 0) === 0
                  ? "No personal switches yet — they use their designation, department and role access. Saving here sets their own access for the modules you tick."
                  : "Personal access — beats designation, department and role access for each module listed here."
                : mode !== "role"
                ? noTarget
                  ? "Search and pick a designation above."
                  : (permsQuery.data?.length ?? 0) === 0
                    ? "Nothing saved yet — they currently use their role's access. Saving here replaces it."
                    : pickDesignation
                      ? "Designation access — anyone holding it (now or later) gets this, overriding department and role access."
                      : "Department access — overrides role access for every member."
                : isSuper
                ? "Super Admin always has full access. This role is locked."
                : roles.find((r) => r.key === activeRole)?.description || "Configure permissions below."}
            </p>
          </div>
        </div>

        <div className="scrollbar-hide -mx-1 flex max-w-[calc(100%+0.5rem)] items-center gap-1.5 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:overflow-visible sm:px-0 sm:pb-0">
          {!isSuper && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setDraft(() => {
                    let next: PermMap = new Map();
                    for (const m of RBAC_MODULES) next = grantAll(next, m);
                    return next;
                  })
                }
                className="h-9"
                title="Grant View, Edit and Delete on every module and sub-module"
              >
                <Sparkles className="mr-1.5 h-4 w-4" />
                Grant full access
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDraft(new Map())}
                className="h-9"
                title="Remove every permission for this role"
              >
                <Trash2 className="mr-1.5 h-4 w-4" />
                Revoke all
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDraft(serverMap)}
                disabled={!dirty || saveMutation.isPending}
                className="h-9"
              >
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Reset
              </Button>
              {mode === "employee" && activeEmp && (permsQuery.data?.length ?? 0) > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 text-destructive hover:text-destructive"
                  disabled={removePersonMutation.isPending || saveMutation.isPending}
                  onClick={() => {
                    void removePerson({ id: activeEmp.id, label: personLabel || "This person", count: permsQuery.data?.length ?? 0 });
                  }}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  Remove personal access
                </Button>
              )}
            </>
          )}
          <Button
            size="sm"
            onClick={async () => {
              saveMutation.mutate();
            }}
            disabled={(!dirty && !(mode !== "role" && (permsQuery.data?.length ?? 0) === 0 && draft.size > 0)) || saveMutation.isPending || isSuper || noTarget}
            className="h-9 bg-accent text-accent-foreground hover:bg-accent/90"
          >
            <Save className="mr-1.5 h-4 w-4" />
            {saveMutation.isPending ? "Saving…" : dirty ? "Save changes" : "Saved"}
          </Button>
        </div>
      </div>

      {mode === "employee" && (
        <p className="mb-3 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">How it combines:</span> a module ticked here replaces the person&apos;s
          designation, department and role access for that whole module. Once any sub-switch of a module is ticked, the
          sub-switches left unticked count as off. A module with nothing ticked keeps following their other access.
        </p>
      )}

      <div className={cn(mode === "employee" && "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]")}>
      {/* Grid */}
      <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card sm:rounded-2xl">
        {/* Header row */}
        <div className="hidden min-w-[590px] grid-cols-[minmax(0,1fr)_repeat(4,72px)] items-center gap-2 border-b border-border bg-secondary/40 px-3 py-2.5 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground sm:grid sm:grid-cols-[minmax(0,1fr)_repeat(4,96px)] sm:px-4 sm:py-3">
          <div>Module</div>
          {PERMISSION_ACTIONS.map((a) => {
            const Icon = ACTION_META[a].icon;
            return (
              <div key={a} className="flex items-center justify-center gap-1.5">
                <Icon className={cn("h-3.5 w-3.5", ACTION_META[a].tint)} />
                {ACTION_META[a].label}
              </div>
            );
          })}
        </div>

        <div className="divide-y divide-border">
          {RBAC_MODULES.map((mod) => {
            const open = expanded[mod.key];
            const ParentIcon = mod.icon;
            const hasChildren = mod.subModules.length > 0;
            const supportsApprove = moduleSupportsApprove(mod.key);

            return (
              <div key={mod.key}>
                {/* Parent row */}
                <div className="grid grid-cols-4 items-center gap-2 px-3 py-3 hover:bg-secondary/30 sm:min-w-[590px] sm:grid-cols-[minmax(0,1fr)_repeat(4,96px)] sm:py-3 sm:px-4">
                  <div className="col-span-4 flex min-w-0 items-center gap-2 sm:col-span-1">
                    {hasChildren ? (
                      <button
                        type="button"
                        onClick={() => setExpanded((e) => ({ ...e, [mod.key]: !open }))}
                        className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                        aria-label={`${open ? "Collapse" : "Expand"} ${mod.label}`}
                        aria-expanded={open}
                      >
                        {open ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                    ) : (
                      <span className="w-6" />
                    )}
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 text-accent">
                      <ParentIcon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-foreground">{mod.label}</div>
                      {hasChildren && (
                        <div className="text-[11px] text-muted-foreground">
                          {mod.subModules.length} sub-modules
                        </div>
                      )}
                    </div>
                  </div>

                  {PERMISSION_ACTIONS.map((a) => {
                    if (a === "approve" && !supportsApprove) {
                      return (
                        <div key={a} className="flex justify-center text-muted-foreground/40" title="Approve permission not applicable here">
                          —
                        </div>
                      );
                    }
                    const agg = aggregate(draft, mod, a);
                    return (
                      <div key={a} className="flex flex-col items-center justify-center gap-1">
                        <TriBox
                          state={agg}
                          label={`${ACTION_META[a].label} ${mod.label}`}
                          disabled={isSuper}
                          onClick={() =>
                            setDraft((m) => setParent(m, mod, a, agg !== "all"))
                          }
                        />
                        <span className="text-[10px] text-muted-foreground sm:hidden">{ACTION_META[a].label}</span>
                      </div>
                    );
                  })}

                </div>

                {/* Sub-module rows */}
                {hasChildren && open && (
                  <div className="bg-secondary/15">
                    {mod.subModules.map((sub) => {
                      const cell = getCell(draft, mod.key, sub.key);
                      const SubIcon = sub.icon;
                      return (
                        <div
                          key={sub.key}
                            className="grid grid-cols-4 items-center gap-2 border-t border-border/40 px-3 py-3 hover:bg-secondary/40 sm:min-w-[590px] sm:grid-cols-[minmax(0,1fr)_repeat(4,96px)] sm:border-0 sm:px-4 sm:py-2 sm:pl-14"
                        >
                          <div className="col-span-4 flex min-w-0 items-center gap-2 sm:col-span-1">
                            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-background text-muted-foreground">
                              <SubIcon className="h-3.5 w-3.5" />
                            </div>
                            <span className="truncate text-sm text-foreground/85">
                              {sub.label}
                            </span>
                          </div>
                          {PERMISSION_ACTIONS.map((a) => {
                            if (a === "approve" && !supportsApprove) {
                              return (
                                <div key={a} className="flex justify-center text-muted-foreground/40">
                                  —
                                </div>
                              );
                            }
                            const on = permFlag(cell, a);
                            return (
                              <div key={a} className="flex flex-col items-center justify-center gap-1">
                                <CheckBox
                                  on={on}
                                  label={`${ACTION_META[a].label} ${sub.label}`}
                                  disabled={isSuper}
                                  action={a}
                                  onClick={() =>
                                    setDraft((m) =>
                                      setCell(m, mod.key, sub.key, {
                                        ...cell,
                                        [`can_${a}`]: !on,
                                      }),
                                    )
                                  }
                                />
                                <span className="text-[10px] text-muted-foreground sm:hidden">{ACTION_META[a].label}</span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {mode === "employee" && (
        <EffectiveAccessPanel
          rows={effectiveRows}
          loading={personBaseQuery.isLoading || permsQuery.isLoading}
          error={personBaseQuery.error ?? null}
          unsaved={dirty}
          roleName={roles.find((r) => r.key === personProfile?.role_key)?.name ?? personProfile?.role_key ?? null}
          isSuperAdmin={personProfile?.role_key === "super_admin"}
        />
      )}
      </div>

      <p className="mt-3 text-[11px] text-muted-foreground">
        <span className="font-semibold">Note:</span> Edit implies View. Delete implies Edit and
        View. These are enforced automatically.
      </p>
      </>
      )}
    </div>
  );
}

function CheckBox({
  on,
  label,
  disabled,
  action,
  onClick,
}: {
  on: boolean;
  /** "Edit Payroll" — read out with on / off. */
  label: string;
  disabled: boolean;
  action: PermissionAction;
  onClick: () => void;
}) {
  const Icon = ACTION_META[action].icon;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-lg border transition-all",
        on
          ? "border-accent bg-accent text-accent-foreground shadow"
          : "border-border bg-background text-muted-foreground hover:border-accent/50 hover:text-foreground",
        disabled && "cursor-not-allowed opacity-50",
      )}
      aria-label={label}
      aria-pressed={on}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

function TriBox({
  state,
  label,
  disabled,
  onClick,
}: {
  state: Tri;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-lg border transition-all",
        state === "all" && "border-accent bg-accent text-accent-foreground shadow",
        state === "some" && "border-accent/60 bg-accent/20 text-accent",
        state === "none" &&
          "border-border bg-background text-muted-foreground hover:border-accent/50",
        disabled && "cursor-not-allowed opacity-50",
      )}
      aria-label={label}
      aria-pressed={state === "all" ? true : state === "some" ? "mixed" : false}
    >
      {state === "all" && <span className="text-sm">✓</span>}
      {state === "some" && <span className="h-0.5 w-3 rounded bg-accent" />}
      {state === "none" && <span className="h-2 w-2 rounded-full border border-current" />}
    </button>
  );
}

const SOURCE_LABEL: Record<AccessSource, string> = {
  employee: "This person",
  designation_in_department: "Designation in dept.",
  designation: "Designation",
  department: "Department",
  role: "Role",
};

function grantedActions(r: EffectivePermissionRow): PermissionAction[] {
  return PERMISSION_ACTIONS.filter((a) =>
    a === "view" ? r.can_view : a === "edit" ? r.can_edit : a === "delete" ? r.can_delete : r.can_approve,
  );
}

/** Read-only outcome for one person: what each module resolves to and which level decided it. */
function EffectiveAccessPanel({
  rows,
  loading,
  error,
  unsaved,
  roleName,
  isSuperAdmin,
}: {
  rows: EffectivePermissionRow[];
  loading: boolean;
  error: unknown;
  unsaved: boolean;
  roleName: string | null;
  isSuperAdmin: boolean;
}) {
  const groups = useMemo(() => {
    const byModule = new Map<string, EffectivePermissionRow[]>();
    for (const r of rows) {
      const list = byModule.get(r.module_key) ?? [];
      list.push(r);
      byModule.set(r.module_key, list);
    }
    const known = new Set(RBAC_MODULES.map((m) => m.key));
    const order = [...RBAC_MODULES.map((m) => m.key), ...[...byModule.keys()].filter((k) => !known.has(k)).sort()];
    return order
      .filter((k) => byModule.has(k))
      .map((k) => {
        const def = RBAC_MODULES.find((m) => m.key === k);
        const list = byModule.get(k)!;
        const moduleRow = list.find((r) => r.sub_module_key === "") ?? null;
        const subs = list
          .filter((r) => r.sub_module_key !== "" && grantedActions(r).length > 0)
          .map((r) => ({ row: r, label: def?.subModules.find((s) => s.key === r.sub_module_key)?.label ?? r.sub_module_key }));
        const anyOn = list.some((r) => grantedActions(r).length > 0);
        return { key: k, label: def?.label ?? k, source: list[0].source, moduleRow, subs, anyOn };
      })
      .filter((g) => g.anyOn);
  }, [rows]);

  return (
    <aside className="min-w-0 rounded-xl border border-border bg-card p-3 sm:rounded-2xl sm:p-4">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">Resulting access</h3>
        {unsaved && (
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
            Includes unsaved changes
          </span>
        )}
      </div>
      <p className="mb-3 text-[11px] text-muted-foreground">
        Read-only. Per module the first level that has switches decides: person › designation in department ›
        designation › department › role{roleName ? ` (${roleName})` : ""} — the same order the server uses. Extra access
        from secondary billable postings is not shown.
      </p>
      {isSuperAdmin && (
        <p className="mb-3 rounded-lg bg-accent/10 px-3 py-2 text-xs text-accent">
          Super Admin always has full access, whatever is set here.
        </p>
      )}
      {loading ? (
        <p className="py-6 text-center text-xs text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="py-6 text-center text-xs text-destructive">
          {error instanceof Error ? error.message : "Could not load their access."}
        </p>
      ) : groups.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">No module access.</p>
      ) : (
        <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto">
          {groups.map((g) => (
            <li key={g.key} className="py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium text-foreground">{g.label}</span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[10px]",
                    g.source === "employee" ? "bg-accent/15 text-accent" : "bg-secondary text-muted-foreground",
                  )}
                >
                  {SOURCE_LABEL[g.source]}
                </span>
              </div>
              {g.subs.length === 0 && g.moduleRow && grantedActions(g.moduleRow).length > 0 && (
                <ActionChips row={g.moduleRow} />
              )}
              {g.subs.length > 0 && (
                <ul className="mt-1 space-y-1 pl-3">
                  {g.subs.map(({ row, label }) => (
                    <li key={row.sub_module_key} className="flex items-center justify-between gap-2 text-[12px] text-foreground/80">
                      <span className="min-w-0 truncate" title={label}>{label}</span>
                      <ActionChips row={row} compact />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

function ActionChips({ row, compact }: { row: EffectivePermissionRow; compact?: boolean }) {
  return (
    <span className={cn("inline-flex shrink-0 gap-1", !compact && "mt-1")}>
      {grantedActions(row).map((a) => {
        const Icon = ACTION_META[a].icon;
        return (
          <span
            key={a}
            title={ACTION_META[a].label}
            className="inline-flex items-center gap-0.5 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-foreground/80"
          >
            <Icon className={cn("h-3 w-3", ACTION_META[a].tint)} />
            {compact ? null : ACTION_META[a].label}
          </span>
        );
      })}
    </span>
  );
}
