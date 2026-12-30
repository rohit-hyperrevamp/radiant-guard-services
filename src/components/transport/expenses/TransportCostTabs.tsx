import { Link } from "@tanstack/react-router";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

/** Transport → Expenses is one section: every cost on the first tab, and the record books behind it.
 *  Each tab follows its own access switch; with only one of them no strip shows. */
export const TRANSPORT_COST_PAGES = [
  { key: "all", label: "All expenses", to: "/admin/vehicles/expense-manager", sub: "expense_manager" },
  { key: "service", label: "Service", to: "/admin/vehicles/service-manager", sub: "service_manager" },
  { key: "insurance", label: "Insurance", to: "/admin/vehicles/insurances", sub: "insurance_manager" },
  { key: "fastag", label: "FASTag", to: "/admin/vehicles/fastags", sub: "fastag_manager" },
  { key: "puc", label: "PUC", to: "/admin/vehicles/pucs", sub: "puc_manager" },
] as const;

export function TransportCostTabs({ active }: { active: (typeof TRANSPORT_COST_PAGES)[number]["key"] }) {
  const { canSub, isLoading } = useCurrentPermissions();
  const tabs = isLoading ? [] : TRANSPORT_COST_PAGES.filter((t) => canSub("vehicles", t.sub));
  if (tabs.length < 2) return null;
  return (
    <nav className="mb-4 flex w-full gap-1 overflow-x-auto rounded-full bg-secondary p-1 sm:inline-flex sm:w-auto" aria-label="Expenses sections" data-transport-cost-tabs>
      {tabs.map((t) => (
        <Link key={t.key} to={t.to} aria-current={active === t.key ? "page" : undefined}
          className={cn("shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-center text-sm font-semibold transition-[background-color,color,box-shadow] duration-200",
            active === t.key ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.14)]" : "text-muted-foreground hover:text-foreground")}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
