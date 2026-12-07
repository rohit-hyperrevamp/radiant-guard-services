import { CheckCircle2, Clock, FileCheck2, FileX2, LockOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PeriodStatus } from "@/lib/period-status";

const base =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em]";

/**
 * Invoice register row status as two separate facts — whether the final invoice is generated, and
 * whether the client's real invoice is uploaded — so an upload alone never reads as "processed".
 */
export function InvoiceStageBadges({ status, className }: { status: PeriodStatus; className?: string }) {
  const stage = status.finalised
    ? { text: "Generated", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600", Icon: CheckCircle2 }
    : status.attendance === "approved"
      ? { text: "To generate", tone: "border-amber-500/30 bg-amber-500/10 text-amber-600", Icon: Clock }
      : { text: "Not approved", tone: "border-destructive/25 bg-destructive/10 text-destructive", Icon: LockOpen };
  const real = status.realInvoice
    ? { text: "Real invoice", tone: "border-sky-500/30 bg-sky-500/10 text-sky-600", Icon: FileCheck2, title: "Client's real invoice uploaded" }
    : { text: "No real invoice", tone: "border-border bg-muted text-muted-foreground", Icon: FileX2, title: "Client's real invoice not uploaded yet" };
  return (
    <span className={cn("inline-flex flex-wrap items-center justify-end gap-1", className)}>
      <span className={cn(base, stage.tone)}>
        <stage.Icon className="h-3 w-3" /> {stage.text}
      </span>
      <span className={cn(base, real.tone)} title={real.title}>
        <real.Icon className="h-3 w-3" /> {real.text}
      </span>
    </span>
  );
}
