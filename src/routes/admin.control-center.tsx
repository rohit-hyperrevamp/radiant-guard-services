import { useDeferredValue, useMemo } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  BadgeCheck,
  BellRing,
  Briefcase,
  Building2,
  Calculator,
  CalendarCheck,
  CalendarDays,
  CalendarHeart,
  CalendarRange,
  ChevronRight,
  ClipboardList,
  Clock,
  Coins,
  DatabaseZap,
  FileBadge,
  FileSignature,
  FileSpreadsheet,
  Gavel,
  GraduationCap,
  HandCoins,
  Hash,
  IdCard,
  KeyRound,
  Languages,
  LogOut,
  MapPin,
  Network,
  Package,
  Receipt,
  ReceiptText,
  Scale,
  SearchX,
  ServerCog,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  TrendingDown,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { useCurrentPermissions } from "@/lib/rbac";
import { RBAC_MODULES } from "@/lib/rbac-modules";
import { GOVERNANCE_PATHS, GOVERNANCE_ROLES } from "@/lib/role-keys";
import { matchesSearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/control-center")({
  head: () => ({
    meta: [
      { title: "Control Center | Radiant Guard Services" },
      { name: "description", content: "Manage company settings, operational rules, permissions, and workflows." },
      { property: "og:title", content: "Control Center | Radiant Guard Services" },
      { property: "og:description", content: "Manage company settings, operational rules, permissions, and workflows." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ControlCenterDashboard,
});

type GroupKey = "people" | "payroll" | "operations" | "legal" | "system";

type Group = {
  key: GroupKey;
  label: string;
  description: string;
  icon: LucideIcon;
  /** `--tint-*` token: has light and dark values, so sections stay readable in dark mode. */
  tint: "blue" | "emerald" | "amber" | "rose" | "violet";
};

const GROUPS: Group[] = [
  { key: "people", label: "People & access", description: "Roles, permissions, approvals and staff masters.", icon: Users, tint: "violet" },
  { key: "payroll", label: "Payroll & billing", description: "Pay cycle, earnings, statutory rates and invoicing.", icon: Wallet, tint: "emerald" },
  { key: "operations", label: "Operations", description: "Places, duties, attendance codes, holidays and assets.", icon: MapPin, tint: "blue" },
  { key: "legal", label: "Legal & alerts", description: "Case Desk categories and reminder schedules.", icon: Scale, tint: "rose" },
  { key: "system", label: "Company & system", description: "Company details, app controls, data and backups.", icon: ServerCog, tint: "amber" },
];

const TINT_BG: Record<Group["tint"], string> = {
  blue: "bg-[rgb(var(--tint-blue))]",
  emerald: "bg-[rgb(var(--tint-emerald))]",
  amber: "bg-[rgb(var(--tint-amber))]",
  rose: "bg-[rgb(var(--tint-rose))]",
  violet: "bg-[rgb(var(--tint-violet))]",
};

type Tile = {
  to: string;
  label: string;
  description: string;
  icon: LucideIcon;
  group: GroupKey;
  /** Extra words people may type ("tax", "slab", "holiday"…) — search only, never shown. */
  keywords?: string;
  search?: Record<string, string>;
};

const tiles: Tile[] = [
  // People & access
  { to: "/admin/approvals", label: "Approvals", description: "Pending approval requests (Super Admin only).", icon: BadgeCheck, group: "people", keywords: "pending requests approve" },
  { to: "/admin/login-codes", label: "Login Codes", description: "How people log in, and each person's code.", icon: Smartphone, group: "people", keywords: "login code pin password otp mobile number log in" },
  { to: "/admin/client-logins", label: "Client Logins", description: "Let a client see their own attendance and invoices.", icon: Building2, group: "people", keywords: "client portal login customer attendance approval query invoice" },
  { to: "/admin/roles-manager", label: "Roles", description: "Create and edit roles.", icon: UserCog, group: "people", keywords: "role manager" },
  { to: "/admin/rbac", label: "Access Control", description: "Who can open and edit each module.", icon: KeyRound, group: "people", keywords: "rbac permissions role permissions access" },
  { to: "/admin/workflow-manager", label: "Workflows", description: "Approval steps and approvers.", icon: Workflow, group: "people", keywords: "workflow manager approval steps roles" },
  { to: "/admin/designation-manager", label: "Designations", description: "Employee roles and posts.", icon: IdCard, group: "people", keywords: "designation post position" },
  { to: "/admin/department-manager", label: "Departments", description: "Company departments.", icon: Network, group: "people", keywords: "department" },
  { to: "/admin/absence-policy", label: "Guard Absence Rules", description: "Absence warnings and termination approval.", icon: ShieldCheck, group: "people", keywords: "absence policy absconding" },
  { to: "/admin/offboarding-reason-manager", label: "Offboarding Reasons", description: "Exit reasons.", icon: LogOut, group: "people", keywords: "exit resignation offboarding" },
  { to: "/admin/ex-service-manager", label: "Ex-Service Ranks", description: "Service branch and rank.", icon: Shield, group: "people", keywords: "army navy air force ex serviceman" },
  { to: "/admin/language-manager", label: "Languages", description: "Profile languages.", icon: Languages, group: "people", keywords: "language" },
  { to: "/admin/company-documents", label: "Company Documents", description: "NDA and appointment templates.", icon: FileSignature, group: "people", keywords: "letters templates nda appointment" },
  { to: "/admin/training", label: "Training", description: "Training videos for every department.", icon: GraduationCap, group: "people", keywords: "guides training pdf" },

  // Payroll & billing
  { to: "/admin/payroll-manager", label: "Payroll Cycle", description: "Payroll dates and processing day.", icon: CalendarRange, group: "payroll", keywords: "payroll manager period window" },
  { to: "/admin/payroll-days-manager", label: "Payroll Days", description: "Salary day rules.", icon: CalendarDays, group: "payroll", keywords: "salary divisor days" },
  { to: "/admin/payroll-days-manager", search: { kind: "billing" }, label: "Billing Days", description: "Billing day rules.", icon: CalendarDays, group: "payroll", keywords: "billing divisor days invoice" },
  { to: "/admin/allowance-manager", label: "Allowances", description: "Payroll earnings.", icon: Coins, group: "payroll", keywords: "allowance earnings basic da hra" },
  { to: "/admin/addition-type-manager", label: "Addition Types", description: "Bonus and incentive types.", icon: TrendingUp, group: "payroll", keywords: "addition bonus incentive" },
  { to: "/admin/deduction-type-manager", label: "Deduction Types", description: "Advance and deduction types.", icon: TrendingDown, group: "payroll", keywords: "deduction advance loan fine" },
  { to: "/admin/cost-component-manager", label: "Cost Components", description: "EPF, ESI, bonus and more.", icon: Calculator, group: "payroll", keywords: "epf esi esic pf bonus statutory" },
  { to: "/admin/professional-tax-manager", label: "Professional Tax", description: "State tax slabs and rates.", icon: ReceiptText, group: "payroll", keywords: "pt slab state tax" },
  { to: "/admin/lwf-manager", label: "Labour Welfare Fund", description: "State contribution rules.", icon: HandCoins, group: "payroll", keywords: "lwf welfare" },
  { to: "/admin/esic-branch-manager", label: "ESIC Branches", description: "Branch codes and zones.", icon: Building2, group: "payroll", keywords: "esic esi branch code" },
  { to: "/admin/billing-type-manager", label: "Billing Types", description: "Hours, days and monthly billing.", icon: Receipt, group: "payroll", keywords: "billing type invoice" },
  { to: "/admin/invoice-numbering", label: "Invoice Numbering", description: "State-wise series and client codes.", icon: Hash, group: "payroll", keywords: "invoice number series" },
  { to: "/admin/mis-manager", label: "MIS Sheets", description: "Client-wise MIS formats.", icon: FileSpreadsheet, group: "payroll", keywords: "mis report format client" },

  // Operations
  { to: "/admin/customers/state-manager", label: "States", description: "State and statutory details.", icon: MapPin, group: "operations", keywords: "state" },
  { to: "/admin/customers/branch-manager", label: "Branches", description: "Branches and locations.", icon: Building2, group: "operations", keywords: "branch location office" },
  { to: "/admin/service-type-manager", label: "Service Types", description: "Security and staffing services.", icon: Briefcase, group: "operations", keywords: "service security staffing" },
  { to: "/admin/duty-manager", label: "Duty Types", description: "Duty hours and shifts.", icon: Clock, group: "operations", keywords: "duty shift hours" },
  { to: "/admin/attendance-code-manager", label: "Attendance Codes", description: "Daily attendance codes.", icon: CalendarCheck, group: "operations", keywords: "attendance code p ed wo" },
  { to: "/admin/public-holiday-manager", label: "Public Holidays", description: "Holiday calendar.", icon: CalendarHeart, group: "operations", keywords: "holiday ph calendar" },
  { to: "/admin/asset-manager", label: "Asset Types", description: "Uniforms, IDs and devices.", icon: Package, group: "operations", keywords: "asset uniform id card device" },
  { to: "/admin/policy-manager", label: "Policies", description: "Insurance and company policies.", icon: FileBadge, group: "operations", keywords: "policy insurance" },
  { to: "/admin/contract-expiry-alerts", label: "Agreement Expiry Alerts", description: "When agreement renewal reminders go out.", icon: BellRing, group: "operations", keywords: "agreement contract renewal expiry reminder" },

  // Legal & alerts
  { to: "/admin/case-type-manager", label: "Case Types", description: "Categories for the legal Case Desk.", icon: Gavel, group: "legal", keywords: "case desk legal category" },
  { to: "/admin/hearing-alerts", label: "Hearing Reminders", description: "When case hearing reminders go out.", icon: BellRing, group: "legal", keywords: "hearing court reminder case" },

  // Company & system
  { to: "/admin/org-settings", label: "Company Settings", description: "Company, tax and bank details.", icon: Building2, group: "system", keywords: "company gst pan bank organisation" },
  { to: "/admin/platform-settings", label: "Platform Settings", description: "Sign-in and app controls.", icon: Settings, group: "system", keywords: "platform login otp app" },
  { to: "/admin/migration-utility", label: "Data Migration", description: "Import attendance files.", icon: DatabaseZap, group: "system", keywords: "import migration upload" },
  { to: "/admin/system-backups", label: "System Backups", description: "Save and restore the whole system.", icon: DatabaseZap, group: "system", keywords: "backup restore" },
];

/** System Logs has its own switch (`control_center::system_logs`) — shown with the same gate as before. */
const SYSTEM_LOGS_TILE: Tile = {
  to: "/admin/system-logs",
  label: "System Logs",
  description: "Who changed what, and when.",
  icon: ClipboardList,
  group: "system",
  keywords: "audit log history activity",
};

const tileKey = (tile: Tile) => `${tile.to}${tile.search ? `?${new URLSearchParams(tile.search).toString()}` : ""}`;

function ControlCenterDashboard() {
  const { can, canSub, isSuperAdmin, roleKey } = useCurrentPermissions();
  const canViewSystemLogs = isSuperAdmin || canSub("control_center", "system_logs");

  // Visibility is unchanged from the old grid: Super Admin sees all; Approvals is Super Admin only;
  // Access Control / Workflow Manager follow GOVERNANCE_ROLES; everything else follows its
  // Access Control sub-module (or module) grant — a tool with no matching grant stays hidden.
  const visibleTiles = useMemo(() => {
    const list = tiles.filter((tile) => {
      if (isSuperAdmin) return true;
      if (tile.to === "/admin/approvals") return false;
      if ((GOVERNANCE_PATHS as readonly string[]).includes(tile.to)) return !!roleKey && GOVERNANCE_ROLES.has(roleKey);
      if (tile.to === "/admin/login-codes" || tile.to === "/admin/client-logins") return roleKey === "leadership" || can("control_center", "edit");
      const permission = RBAC_MODULES.flatMap((module) =>
        module.subModules.map((sub) => ({ module: module.key, sub })),
      ).find(({ sub }) => sub.path === tile.to);
      if (permission) return canSub(permission.module, permission.sub.key);
      const module = RBAC_MODULES.find((item) => item.path === tile.to);
      return module ? can(module.key) : false;
    });
    if (canViewSystemLogs) list.push(SYSTEM_LOGS_TILE);
    return list;
  }, [can, canSub, isSuperAdmin, roleKey, canViewSystemLogs]);

  const [query, setQuery] = useSessionState("control-center:search", "");
  const [tab, setTab] = useSessionState<"all" | GroupKey>("control-center:tab", "all");
  const deferredQuery = useDeferredValue(query);

  const groupOf = useMemo(() => new Map(GROUPS.map((g) => [g.key, g])), []);

  const searched = useMemo(
    () =>
      visibleTiles.filter((tile) =>
        matchesSearch(deferredQuery, [tile.label, tile.description, tile.keywords, groupOf.get(tile.group)?.label]),
      ),
    [visibleTiles, deferredQuery, groupOf],
  );

  const countsAll = useMemo(() => countByGroup(visibleTiles), [visibleTiles]);
  const countsSearched = useMemo(() => countByGroup(searched), [searched]);
  const availableGroups = GROUPS.filter((g) => (countsAll.get(g.key) ?? 0) > 0);
  const activeTab = tab !== "all" && (countsAll.get(tab) ?? 0) === 0 ? "all" : tab;

  const sections = availableGroups
    .filter((g) => activeTab === "all" || g.key === activeTab)
    .map((g) => ({ group: g, items: searched.filter((t) => t.group === g.key) }))
    .filter((s) => s.items.length > 0);
  const shownCount = sections.reduce((n, s) => n + s.items.length, 0);

  // Insight band: total first, then the three largest sections the person can open (tap = filter).
  const statGroups = [...availableGroups]
    .sort((a, b) => (countsAll.get(b.key) ?? 0) - (countsAll.get(a.key) ?? 0))
    .slice(0, 3);

  const kpis =
    visibleTiles.length > 0 ? (
      <>
        <PageStat
          label="Settings"
          value={visibleTiles.length}
          icon={Wrench}
          sub={`${availableGroups.length} section${availableGroups.length === 1 ? "" : "s"}`}
          onClick={() => setTab("all")}
          active={activeTab === "all"}
        />
        {statGroups.map((g) => (
          <PageStat
            key={g.key}
            label={g.label}
            value={countsAll.get(g.key) ?? 0}
            icon={g.icon}
            onClick={() => setTab(activeTab === g.key ? "all" : g.key)}
            active={activeTab === g.key}
          />
        ))}
      </>
    ) : undefined;

  return (
    <div className="page-shell">
      <PageHeader
        icon={Settings}
        title="Control Center"
        description="Company settings, rules, permissions and workflows — in one place."
        crumbs={[{ label: "Control Center" }]}
        kpis={kpis}
        actions={
          canViewSystemLogs ? (
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/system-logs">
                <ClipboardList className="mr-1.5 h-3.5 w-3.5" /> System Logs
              </Link>
            </Button>
          ) : undefined
        }
      />

      {visibleTiles.length === 0 ? (
        <div className="rounded-[22px] bg-card px-6 py-12 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-secondary text-muted-foreground">
            <KeyRound className="h-5 w-5" />
          </div>
          <h2 className="mt-3 text-base font-medium text-foreground">No settings open to you yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
            Control Center tools appear here once Access Control gives you a setting. Ask an administrator if you need one.
          </p>
        </div>
      ) : (
        <RegisterCard
          title="Settings & tools"
          subtitle="Grouped by area. Open a tool to change its rules."
          tabs={
            availableGroups.length > 1 ? (
              <RegisterTabs
                label="Control Center sections"
                value={activeTab}
                onChange={(v) => setTab(v as "all" | GroupKey)}
                items={[
                  { value: "all", label: "All", count: searched.length },
                  ...availableGroups.map((g) => ({ value: g.key, label: g.label, count: countsSearched.get(g.key) ?? 0 })),
                ]}
              />
            ) : undefined
          }
          search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search settings…" />}
          count={`${shownCount.toLocaleString("en-IN")} ${shownCount === 1 ? "tool" : "tools"}`}
        >
          {sections.length === 0 ? (
            <div className="rounded-[20px] px-6 py-12 text-center">
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-secondary text-muted-foreground">
                <SearchX className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-medium text-foreground">
                {query.trim() ? `No settings match “${query.trim()}”` : "Nothing in this section"}
              </p>
              <p className="mt-1 text-[13px] text-muted-foreground">Try another word, or look in all sections.</p>
              <div className="mt-4 flex justify-center gap-2">
                {query.trim() && (
                  <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                    Clear search
                  </Button>
                )}
                {activeTab !== "all" && (
                  <Button variant="outline" size="sm" onClick={() => setTab("all")}>
                    All sections
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 rounded-[20px] p-3 sm:gap-4 sm:p-4 xl:grid-cols-2 [&>*]:min-w-0 xl:[&>*:last-child:nth-child(odd)]:col-span-2">
              {sections.map(({ group, items }) => (
                <ToolSection key={group.key} group={group} items={items} />
              ))}
            </div>
          )}
        </RegisterCard>
      )}
    </div>
  );
}

function countByGroup(list: Tile[]): Map<GroupKey, number> {
  const map = new Map<GroupKey, number>();
  for (const t of list) map.set(t.group, (map.get(t.group) ?? 0) + 1);
  return map;
}

function ToolSection({ group, items }: { group: Group; items: Tile[] }) {
  const GroupIcon = group.icon;
  return (
    <section aria-labelledby={`cc-${group.key}`} className="overflow-hidden rounded-2xl border border-border bg-card">
      <header className={cn("flex items-center gap-3 px-4 py-3", TINT_BG[group.tint])}>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-card text-foreground ring-1 ring-border">
          <GroupIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`cc-${group.key}`} className="truncate font-display text-[15px] font-medium leading-tight text-foreground">
            {group.label}
          </h3>
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{group.description}</p>
        </div>
        <span className="shrink-0 rounded-full bg-card px-2.5 py-0.5 text-[12px] tabular-nums text-muted-foreground ring-1 ring-border">
          {items.length}
        </span>
      </header>
      <ul className="divide-y divide-border">
        {items.map((tile) => {
          const Icon = tile.icon;
          return (
            <li key={tileKey(tile)}>
              <Link
                to={tile.to}
                search={tile.search as never}
                className="group flex min-h-[60px] items-center gap-3 px-4 py-2.5 outline-none transition-colors hover:bg-secondary/60 focus-visible:bg-secondary/60"
              >
                <span
                  className={cn(
                    "grid h-9 w-9 shrink-0 place-items-center rounded-xl text-foreground",
                    TINT_BG[group.tint],
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium leading-tight text-foreground">{tile.label}</span>
                  <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">{tile.description}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
