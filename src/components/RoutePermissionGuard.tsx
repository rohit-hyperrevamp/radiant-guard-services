import { PageSkeleton } from "@/components/Skeletons";
import { useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useLocation, Link } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import { ADMIN_FOLLOWS_ACCESS_CONTROL, useCurrentPermissions } from "@/lib/rbac";
import { RBAC_MODULES } from "@/lib/rbac-modules";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { GOVERNANCE_PATHS, GOVERNANCE_ROLES } from "@/lib/role-keys";

/**
 * Any authenticated employee may reach these — they are role-agnostic
 * personal surfaces (own profile, own attendance, own dashboard shells).
 */
const ALWAYS_ALLOW_PREFIXES: readonly string[] = [
  "/admin/profile",
  "/admin/employee-dashboard",
  "/admin/field-dashboard",
  "/admin/field-sense/night-route", // officers and operations; the page and the database check the role
  "/admin/dashboard",
  "/admin/deployment", // whoever the control room sends to a client; shows only their own alerts
  "/admin/my-attendance",
  "/admin/my-inventory",
  "/admin/my-reportees",
  "/admin/tasks",
  "/admin/approvals",
  // The page itself shows "My brief" unless Access Control switches it off (no row = on), like its menu entry.
  "/admin/morning-brief",
  "/admin/hr/recruitment/interviews",
];

/**
 * Explicit path → required module. Only listed when the mapping isn't
 * already discoverable from RBAC_MODULES.path / subModules[].path.
 */
const EXTRA_PATH_TO_MODULE: Record<string, string> = {
  "/admin/notifications": "notification_center",
  "/admin/rbac": "rbac",
  "/admin/hr/recruitment/candidates": "recruitment",
  "/admin/hr/recruitment/openings": "recruitment",
  "/admin/hr/recruitment/documents": "recruitment",
  "/admin/hr/recruitment/id-cards": "recruitment",
  "/admin/candidates": "employees",
};

type RequiredPermission = { module: string; sub?: string };

function buildPrefixTable(): Array<[string, RequiredPermission]> {
  const map = new Map<string, RequiredPermission>();
  for (const [k, v] of Object.entries(EXTRA_PATH_TO_MODULE)) map.set(k, { module: v });
  for (const m of RBAC_MODULES) {
    if (m.path) map.set(m.path, { module: m.key });
    for (const sub of m.subModules) {
      if (sub.path) map.set(sub.path, { module: m.key, sub: sub.key });
    }
  }
  // Sort by descending prefix length so longer matches win first.
  return Array.from(map.entries()).sort((a, b) => b[0].length - a[0].length);
}

let PREFIX_TABLE: Array<[string, RequiredPermission]> | null = null;
function getPrefixTable() {
  if (!PREFIX_TABLE) PREFIX_TABLE = buildPrefixTable();
  return PREFIX_TABLE;
}

function resolveRequiredModule(pathname: string): RequiredPermission | null {
  for (const [prefix, mod] of getPrefixTable()) {
    if (pathname === prefix || pathname.startsWith(prefix + "/")) return mod;
  }
  return null;
}

function isAlwaysAllowed(pathname: string): boolean {
  if (/^\/admin\/hr\/recruitment\/candidates\/[^/]+$/.test(pathname)) return true;
  return ALWAYS_ALLOW_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

export function RoutePermissionGuard({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const pathname = location.pathname;
  const { can, canSub, isSuperAdmin, isLoading, roleKey } = useCurrentPermissions();
  const role = useCurrentUserRole();

  const decision = useMemo(() => {
    if (isAlwaysAllowed(pathname)) return { allow: true as const };
    if (role.isFieldOfficer && (
      pathname === "/admin/inventory" ||
      pathname === "/admin/inventory/" ||
      pathname.startsWith("/admin/inventory/demands") ||
      pathname.startsWith("/admin/inventory/transfers") ||
      pathname.startsWith("/admin/inventory/goods-receipts") ||
      pathname.startsWith("/admin/inventory/issuances") ||
      pathname.startsWith("/admin/inventory/collections")
    )) return { allow: true as const };
    // The "admin" role reaches some modules (Invoice) only through Access Control, like everyone else.
    const adminLimited = roleKey === "admin" && (() => {
      const r = resolveRequiredModule(pathname);
      return !!r && ADMIN_FOLLOWS_ACCESS_CONTROL.has(r.module);
    })();
    if (isSuperAdmin && !adminLimited) return { allow: true as const };
    // One client's page (rate revision links) is the same view Clients & Contracts opens — Contracts viewers may open it.
    if (/^\/admin\/sales\/clients\/[^/]+$/.test(pathname) && can("contracts")) return { allow: true as const };
    // Access Control and Workflow Manager: Super Admin and Leadership only.
    if (GOVERNANCE_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
      return { allow: !!roleKey && GOVERNANCE_ROLES.has(roleKey), module: "Leadership-only" };
    }
    const required = resolveRequiredModule(pathname);
    if (!required) return { allow: true as const, unmapped: true };
    return {
      allow: required.sub ? canSub(required.module, required.sub) : can(required.module),
      module: required.module,
    };
  }, [pathname, isSuperAdmin, can, canSub, role.isFieldOfficer, roleKey]);

  // Workflow Manager decides who approves new joiners. Someone with a joiner or a rehire waiting on them must be able to open it,
  // even when "New joiners" is switched off for their role; the database still checks every decision.
  const joiners = pathname === "/admin/hr/joiners" && !decision.allow && !isLoading && !role.isLoading;
  const myJoiners = useQuery({
    queryKey: ["joiner-approval-states", "mine"],
    enabled: joiners,
    queryFn: async () => {
      const [waiting, rehires] = await Promise.all([
        supabase.rpc("joiner_approval_states" as never),
        supabase.rpc("my_actionable_rehire_ids" as never),
      ]);
      if (waiting.error) throw waiting.error;
      if (rehires.error) throw rehires.error;
      return ((waiting.data ?? []) as unknown as { can_act: boolean }[]).some((r) => r.can_act) || ((rehires.data ?? []) as unknown[]).length > 0;
    },
  });
  // Stays open after the last decision, so the page does not vanish under the person.
  const approver = useRef(false);
  if (joiners && myJoiners.data) approver.current = true;
  const allow = decision.allow || (joiners && approver.current);

  if (isLoading || role.isLoading || (joiners && myJoiners.isLoading)) {
    return (
      <div role="status" aria-label="Loading"><PageSkeleton /></div>
    );
  }

  // A joiner or rehire notice opened after the decision: nothing waits here any more, which is not "access denied".
  if (!allow && joiners && !myJoiners.isError && /[?&](review|rehire)=/.test(location.searchStr ?? "")) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="space-y-1">
          <div className="text-lg font-semibold text-foreground">Nothing waits for you here</div>
          <div className="text-sm text-muted-foreground">
            This request has already been decided, or it is with another approver now.
          </div>
        </div>
        <Link to="/admin/approvals" className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background">
          Open Approvals
        </Link>
      </div>
    );
  }

  if (!allow) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-300 ring-1 ring-amber-500/30">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <div className="space-y-1">
          <div className="text-lg font-semibold text-foreground">Access denied</div>
          <div className="text-sm text-muted-foreground">
            You don't have permission to view this page. Ask your administrator
            to grant access to the <span className="font-medium">{decision.module}</span> module.
          </div>
        </div>
        <Link
          to="/"
          className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background"
        >
          Go home
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}
