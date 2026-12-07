import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

const inr = (n: number) => `₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Shown wherever an invoice amount appears when the issued (finalised) invoice
 * no longer equals what today's attendance and contract give. `gap` = today's
 * computed amount minus the issued amount (from invoiceSyncGap).
 */
export function InvoiceSyncBadge({ gap, issued, className }: { gap: number | null | undefined; issued?: number; className?: string }) {
  if (gap == null) return null;
  const today = issued != null ? issued + gap : null;
  const title =
    `The issued invoice does not match today's attendance and contract` +
    (issued != null && today != null ? ` (issued ${inr(issued)}, today ${inr(today)})` : "") +
    `. Totals use the issued amount until a Super Admin reopens and generates it again (same invoice number).`;
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-destructive",
        className,
      )}
    >
      <AlertTriangle className="h-3 w-3" aria-hidden />
      Out of sync {gap > 0 ? "+" : "−"}
      {inr(gap)}
    </span>
  );
}
