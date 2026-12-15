// Shared record layout (owner 15-Dec: "cleaner, consistent, well aligned"): the client view, contract view and
// agreement dates all use the same header, ID line and label/value grid so every record reads the same way.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { CopyableId } from "@/components/CopyableId";
import { cn } from "@/lib/utils";

/** Record header: icon tile, eyebrow, name, an ID line (code first) and actions at the top right. */
export function RecordHeader({ icon: Icon, eyebrow, title, code, codeLabel, meta, badges, actions }: {
  icon: LucideIcon; eyebrow: string; title: string; code?: string | null; codeLabel?: string;
  meta?: (string | null | undefined)[]; badges?: ReactNode; actions?: ReactNode;
}) {
  const rest = (meta ?? []).filter((m): m is string => !!m && !!m.trim());
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-1 items-start gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[rgb(var(--tint-blue))] text-accent"><Icon className="h-5 w-5" /></span>
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{eyebrow}</div>
          <h2 className="mt-0.5 text-[22px] font-semibold leading-tight tracking-tight">{title}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            {code ? <CopyableId value={code} label={codeLabel ?? "ID"} className="text-[13px]" /> : null}
            {rest.map((m, i) => (
              <span key={`${m}-${i}`} className="inline-flex items-center gap-2">
                {code || i > 0 ? <span aria-hidden className="h-1 w-1 rounded-full bg-muted-foreground/40" /> : null}
                {m}
              </span>
            ))}
            {badges}
          </div>
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2 sm:pr-10">{actions}</div> : null}
    </div>
  );
}

/** A titled block of facts in an even grid with hairline dividers (2 columns on phones, 4 on wide screens). */
export function FactGroup({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      {title || action ? (
        <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
          {title ? <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{title}</h3> : <span />}
          {action}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--r-inner)] border border-border bg-border lg:grid-cols-4">{children}</dl>
    </div>
  );
}

export function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const empty = children == null || children === "" || (typeof children === "string" && !children.trim());
  return (
    <div className={cn("min-w-0 bg-card px-4 py-3", className)}>
      <dt className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 min-w-0 truncate text-sm font-medium tabular-nums", empty && "text-muted-foreground/60")}>{empty ? "—" : children}</dd>
    </div>
  );
}

/** Status pill used in record headers. */
export function StatusPill({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
      active ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-border bg-muted text-muted-foreground")}>
      <span className={cn("h-1.5 w-1.5 rounded-full", active ? "bg-emerald-500" : "bg-muted-foreground/50")} />
      {children}
    </span>
  );
}
