import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";

/** List switch (owner 28-Dec): show only the temporary clients (TEMP numbers). */
export function TemporaryClientsToggle({ on, count, onChange }: { on: boolean; count: number; onChange: (v: boolean) => void }) {
  if (count === 0 && !on) return null;
  return (
    <Button
      type="button"
      variant={on ? "default" : "outline"}
      aria-pressed={on}
      aria-label="Temporary clients"
      className="h-10 shrink-0 rounded-full"
      onClick={() => onChange(!on)}
      title={on ? "Back to all clients" : "Show only temporary clients"}
    >
      <Clock className="h-4 w-4" />
      <span className="hidden sm:inline">{on ? "Showing temporary clients" : "Temporary clients"}</span>
      <span className="tabular-nums">{count}</span>
    </Button>
  );
}
