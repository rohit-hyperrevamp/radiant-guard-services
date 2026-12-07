import { CheckCircle2, Clock, Loader, LockOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PeriodStatus } from "@/lib/period-status";

const base =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em]";

const STAGES = {
  open: { text: "Open", tone: "border-destructive/25 bg-destructive/10 text-destructive", Icon: LockOpen, title: "Attendance not approved yet" },
  ready: { text: "Ready", tone: "border-amber-500/30 bg-amber-500/10 text-amber-600", Icon: Clock, title: "Attendance approved — nothing generated or uploaded yet" },
  in_progress: { text: "In progress", tone: "border-sky-500/30 bg-sky-500/10 text-sky-600", Icon: Loader, title: "" },
  processed: { text: "Processed", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600", Icon: CheckCircle2, title: "" },
} as const;

/** One invoice stage badge: Open → Ready → In progress → Processed. */
export function InvoiceStageBadges({ status, className }: { status: PeriodStatus; className?: string }) {
  const cfg = STAGES[status.invoice];
  const title = status.invoice === "in_progress"
    ? "Real invoice uploaded — final invoice not generated"
    : status.invoice === "processed"
      ? (status.realInvoice ? "Final invoice generated · real invoice uploaded" : "Final invoice generated · real invoice not uploaded")
      : cfg.title;
  return (
    <span className={cn(base, cfg.tone, className)} title={title}>
      <cfg.Icon className="h-3 w-3" /> {cfg.text}
    </span>
  );
}
