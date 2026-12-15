// Shared record layout (owner 15-Dec: modern, flat, compact): client view, contract view and agreement dates use
// the same sticky header (Back · name · ID line · actions), flat fact strips and metric tiles.
import type { ReactNode } from "react";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopyableId } from "@/components/CopyableId";
import { cn } from "@/lib/utils";

/** Record header. With onBack it is a sticky glass bar with a Back button (pop-up use). */
export function RecordHeader({ icon: Icon, eyebrow, title, code, codeLabel, meta, actions, onBack }: {
  icon: LucideIcon; eyebrow: string; title: string; code?: string | null; codeLabel?: string;
  meta?: (string | null | undefined)[]; actions?: ReactNode; onBack?: () => void;
}) {
  const rest = (meta ?? []).filter((m): m is string => !!m && !!m.trim());
  return (
    <header className={cn("flex items-center gap-3",
      onBack && "sticky top-0 z-10 border-b border-border/70 bg-card/80 px-5 py-3 backdrop-blur-xl supports-[backdrop-filter]:bg-card/65 sm:px-6 sm:pr-16")}>
      {onBack ? (
        <>
          <Button variant="ghost" size="sm" className="h-8 shrink-0 rounded-full px-2.5 text-muted-foreground hover:text-foreground" onClick={onBack}>
            <ArrowLeft className="mr-1 h-4 w-4" /> Back
          </Button>
          <span aria-hidden className="hidden h-8 w-px bg-border sm:block" />
        </>
      ) : null}
      <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-accent/25 to-accent/5 text-accent ring-1 ring-accent/20 sm:grid">
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[17px] font-semibold leading-snug tracking-tight" title={title}>{title}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-semibold uppercase tracking-[0.12em] text-accent">{eyebrow}</span>
          {code ? <><Dot /><CopyableId value={code} label={codeLabel ?? "ID"} className="text-xs" /></> : null}
          {rest.map((m, i) => <span key={`${m}-${i}`} className="inline-flex min-w-0 items-center gap-1.5"><Dot /><span className="truncate">{m}</span></span>)}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

const Dot = () => <span aria-hidden className="h-1 w-1 shrink-0 rounded-full bg-muted-foreground/40" />;

/** Flat fact strip: small title, then cells split by hairlines (no boxes, no fills). */
export function FactGroup({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      {title || action ? (
        <div className="mb-1.5 flex min-h-7 items-center justify-between gap-2">
          {title ? <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{title}</h3> : <span />}
          {action}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 border-y border-border/70 lg:grid-cols-4 [&>*]:border-border/70 [&>*:nth-child(odd)]:border-r lg:[&>*]:border-r lg:[&>*:last-child]:border-r-0 max-lg:[&>*:nth-child(n+3)]:border-t">
        {children}
      </dl>
    </section>
  );
}

export function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const empty = children == null || children === "" || (typeof children === "string" && !children.trim());
  return (
    <div className={cn("min-w-0 px-4 py-2.5", className)}>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 min-w-0 break-words text-sm font-medium leading-snug tabular-nums", empty && "font-normal text-muted-foreground/50")}>{empty ? "—" : children}</dd>
    </div>
  );
}

const TILE = {
  slate: { glow: "from-slate-400/15", icon: "bg-slate-500/15 text-slate-600 dark:text-slate-300", bar: "bg-slate-400" },
  blue: { glow: "from-blue-500/20", icon: "bg-blue-500/15 text-blue-600 dark:text-blue-300", bar: "bg-blue-500" },
  emerald: { glow: "from-emerald-500/20", icon: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300", bar: "bg-emerald-500" },
  violet: { glow: "from-violet-500/25", icon: "bg-violet-500/15 text-violet-600 dark:text-violet-300", bar: "bg-violet-500" },
} as const;

/** Metric tile: soft colour glow from the corner, icon chip, big number, one-line hint. */
export function MetricTile({ label, value, sub, tone, icon: Icon, loading }: {
  label: string; value: string; sub?: string; tone: keyof typeof TILE; icon: LucideIcon; loading?: boolean;
}) {
  const t = TILE[tone];
  return (
    <div className={cn("relative overflow-hidden rounded-xl border border-border/60 bg-gradient-to-br to-transparent px-4 py-3", t.glow)}>
      <span aria-hidden className={cn("absolute inset-y-3 left-0 w-[3px] rounded-r-full", t.bar)} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <span className={cn("grid h-6 w-6 place-items-center rounded-md", t.icon)}><Icon className="h-3.5 w-3.5" /></span>
      </div>
      {loading ? <div className="mt-1.5 h-6 w-24 animate-pulse rounded-md bg-foreground/10" /> : (
        <div className="mt-0.5 font-display text-xl font-semibold tabular-nums tracking-tight">{value}</div>
      )}
      {sub ? <div className="truncate text-[11px] text-muted-foreground" title={sub}>{sub}</div> : null}
    </div>
  );
}

/** Status pill used in record headers. */
export function StatusPill({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
      active ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
      <span className={cn("h-1.5 w-1.5 rounded-full", active ? "bg-emerald-500" : "bg-muted-foreground/50")} />
      {children}
    </span>
  );
}
