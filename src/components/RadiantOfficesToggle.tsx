import { Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Registers list clients only (owner 21-Dec: one active-client count everywhere). Radiant's own sites — HO,
 * office staff, drivers — are switched in here to run their payroll / attendance; they never join client totals.
 */
export function RadiantOfficesToggle({ on, count, onChange }: { on: boolean; count: number; onChange: (v: boolean) => void }) {
  if (count === 0 && !on) return null;
  return (
    <Button
      type="button"
      variant={on ? "default" : "outline"}
      aria-pressed={on}
      className={cn("h-10 shrink-0 rounded-full")}
      onClick={() => onChange(!on)}
      title={on ? "Back to clients" : "Show Radiant's own sites (office payroll) instead of clients"}
    >
      <Building2 className="h-4 w-4" />
      <span className="hidden sm:inline">{on ? "Showing Radiant offices" : "Radiant offices"}</span>
      <span className="tabular-nums">{count}</span>
    </Button>
  );
}
