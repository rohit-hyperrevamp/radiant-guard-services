import { Link } from "@tanstack/react-router";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

/** Expenses is ONE section: every cost on the first tab, one tab per kind behind it (vehicle and office alike).
 *  Each tab follows its own access switch; with only one of them no strip shows. */
export const TRANSPORT_COST_PAGES = [
  { key: "all", label: "All expenses", to: "/admin/vehicles/expense-manager", sub: "expense_manager" },
  { key: "service", label: "Service", to: "/admin/vehicles/service-manager", sub: "service_manager" },
  { key: "insurance", label: "Insurance", to: "/admin/vehicles/insurances", sub: "insurance_manager" },
  { key: "fastag", label: "FASTag", to: "/admin/vehicles/fastags", sub: "fastag_manager" },
  { key: "puc", label: "PUC", to: "/admin/vehicles/pucs", sub: "puc_manager" },
] as const;
type TabKey = (typeof TRANSPORT_COST_PAGES)[number]["key"] | "fuel" | "stationery" | "pantry";
type Tab = { key: TabKey; label: string; to: string; search?: Record<string, string> };

export function expenseTabs(can: (module: string) => boolean, canSub: (module: string, sub: string) => boolean): Tab[] {
  const transport = canSub("vehicles", "expense_manager");
  const [all, ...books] = TRANSPORT_COST_PAGES;
  return [
    ...(transport ? [{ key: all.key, label: all.label, to: all.to, search: { category: "all" } }, { key: "fuel" as const, label: "Fuel", to: all.to, search: { category: "fuel" } }]
      : can("office_expenses") ? [{ key: all.key, label: all.label, to: "/admin/expenses" }] : []),
    ...(can("office_expenses") ? (["stationery", "pantry"] as const).map((k) => ({ key: k, label: k === "pantry" ? "Pantry" : "Stationery", to: "/admin/expenses", search: { category: k } })) : []),
    ...books.filter((b) => canSub("vehicles", b.sub)).map(({ key, label, to }) => ({ key, label, to })),
  ];
}

export function TransportCostTabs({ active }: { active: TabKey | null }) {
  const { can, canSub, isLoading } = useCurrentPermissions();
  const tabs = isLoading ? [] : expenseTabs(can, canSub);
  if (tabs.length < 2) return null;
  return (
    <nav className="mb-4 flex w-full max-w-full gap-1 overflow-x-auto rounded-full bg-secondary p-1 sm:inline-flex sm:w-auto" aria-label="Expenses sections" data-transport-cost-tabs>
      {tabs.map((t) => (
        <Link key={t.key} to={t.to} search={t.search as never} aria-current={active === t.key ? "page" : undefined}
          className={cn("shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-center text-sm font-semibold transition-[background-color,color,box-shadow] duration-200",
            active === t.key ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.14)]" : "text-muted-foreground hover:text-foreground")}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
