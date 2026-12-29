import { Building2, Users } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * "Clients | Our staff" (owner 30-Dec). Registers list clients only (one active-client count everywhere); Radiant's own
 * offices — HO, Pune, Bangalore, drivers — are switched in here for our staff's attendance and payroll. They never join
 * client totals and are never invoiced, so the invoice register has no such switch.
 */
export function RadiantOfficesToggle({ on, count, onChange }: { on: boolean; count: number; onChange: (v: boolean) => void }) {
  if (count === 0 && !on) return null;
  const item = (active: boolean) =>
    cn("flex h-full flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-medium transition-colors",
      active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground");
  return (
    <div role="group" aria-label="Clients or our staff" className="inline-flex h-11 shrink-0 rounded-full bg-secondary p-1">
      <button type="button" aria-pressed={!on} className={item(!on)} onClick={() => onChange(false)}><Building2 className="h-4 w-4" /> Clients</button>
      <button type="button" aria-pressed={on} className={item(on)} onClick={() => onChange(true)} title="Radiant's own offices: attendance and payroll, no invoice"><Users className="h-4 w-4" /> Our staff</button>
    </div>
  );
}
