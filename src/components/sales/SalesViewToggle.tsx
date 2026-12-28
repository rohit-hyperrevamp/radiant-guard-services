import { Link } from "@tanstack/react-router";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

/** Prospects | Clients | Contracts — one place for sales and contracts (owner 15-Dec). Each tab follows its own
 *  access: Prospects = `sales_marketing::prospects`, Clients = `sales_marketing::clients`, Contracts = Contracts view. A person with
 *  only one of them sees no switch. */
export function SalesViewToggle({ active }: { active: "prospects" | "clients" | "contracts" }) {
  const { can, canSub, isLoading, isSuperAdmin } = useCurrentPermissions();
  if (isLoading) return null;
  const tabs = [
    { key: "prospects", label: "Prospects", to: "/admin/sales/prospects", show: isSuperAdmin || (can("sales_marketing") && canSub("sales_marketing", "prospects")) },
    // Clients and Contracts are one list for anyone with Contracts view (owner 15-Dec); Sales-only people keep Clients.
    { key: "clients", label: "Clients", to: "/admin/sales/clients", show: !isSuperAdmin && !can("contracts") && can("sales_marketing") && canSub("sales_marketing", "clients") },
    { key: "contracts", label: "Clients & Contracts", to: "/admin/contracts/client-contracts", show: isSuperAdmin || can("contracts") },
  ].filter((t) => t.show);
  if (tabs.length < 2) return null;
  const item = (on: boolean) =>
    cn("min-w-0 truncate rounded-full px-4 py-2 text-center text-sm font-semibold transition-[background-color,color,box-shadow] duration-200 sm:px-5",
      on ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.14)]" : "text-muted-foreground hover:text-foreground");
  return (
    <div className="mb-4 grid w-full grid-flow-col auto-cols-fr gap-1 rounded-full bg-secondary p-1 sm:inline-grid sm:w-auto" role="tablist" aria-label="Sales view" data-sales-view-toggle>
      {tabs.map((t) => (
        <Link key={t.key} to={t.to} role="tab" aria-selected={active === t.key} className={item(active === t.key)}>{t.label}</Link>
      ))}
    </div>
  );
}
