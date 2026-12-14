import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { useCurrentPermissions } from "@/lib/rbac";

/** Sales page switch: Prospects (deals being worked) | Clients (every contract in the system, read-only). */
export function SalesViewToggle({ active }: { active: "prospects" | "clients" }) {
  const { canSub, isLoading } = useCurrentPermissions();
  // No Clients access → no switch (the Prospects page stands alone).
  if (active === "prospects" && (isLoading || !canSub("sales_marketing", "clients"))) return null;
  const item = (on: boolean) =>
    cn("rounded-full px-5 py-2 text-sm font-semibold transition-colors",
      on ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground");
  return (
    <div className="mb-4 inline-flex items-center gap-1 rounded-full border border-border bg-card p-1 shadow-sm" role="tablist" aria-label="Sales view" data-sales-view-toggle>
      <Link to="/admin/sales/prospects" role="tab" aria-selected={active === "prospects"} className={item(active === "prospects")}>Prospects</Link>
      <Link to="/admin/sales/clients" role="tab" aria-selected={active === "clients"} className={item(active === "clients")}>Clients</Link>
    </div>
  );
}
