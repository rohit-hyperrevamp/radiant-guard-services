// Small shared pieces of the search window's panels.
import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shiftPayrollAnchor } from "@/lib/payroll-period";

export const num = (n: number) => String(Math.round(n * 10000) / 10000);
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const day = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "";
export const monthName = (m: { year: number; monthIdx: number }) => new Date(Date.UTC(m.year, m.monthIdx, 1)).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/** Back, name and code. Focus lands on Back, so the keyboard carries on from here. */
export function PanelHead({ title, note, onBack, children }: { title: string; note: string; onBack: () => void; children?: ReactNode }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus({ preventScroll: true }), []);
  return (
    <header className="flex items-center gap-2 border-b border-border/60 py-2 pl-2 pr-14">
      <button ref={back} type="button" onClick={onBack} aria-label="Back to search" title="Back (Esc)" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-muted">
        <ArrowLeft className="h-5 w-5" />
      </button>
      {children}
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-foreground" title={title}>{title}</p>
        <p className="truncate text-xs text-muted-foreground">{note}</p>
      </div>
    </header>
  );
}

export function MonthStep({ month, onChange }: { month: { year: number; monthIdx: number } | null; onChange: (m: { year: number; monthIdx: number }) => void }) {
  const step = (d: number) => { if (month) onChange(shiftPayrollAnchor(month.year, month.monthIdx, d)); };
  const btn = "grid h-11 w-11 place-items-center rounded-full hover:bg-muted disabled:opacity-40";
  return (
    <div className="flex shrink-0 items-center" role="group" aria-label="Month">
      <button type="button" className={btn} disabled={!month} aria-label="Month before" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></button>
      <span className="min-w-[4.75rem] text-center text-sm font-medium tabular-nums" aria-live="polite">{month ? monthName(month) : "…"}</span>
      <button type="button" className={btn} disabled={!month} aria-label="Month after" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></button>
    </div>
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{children}</dl>;
}
export function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-full min-w-0" : "min-w-0"}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-semibold tabular-nums text-foreground">{children}</dd>
    </div>
  );
}

type Q = { isPending: boolean; isError: boolean; refetch: () => unknown };
/** Loading (same height as the answer, so the window does not jump), failed with a retry, or the answer. */
export function Ready({ of, children }: { of: Q[]; children: () => ReactNode }) {
  if (of.some((q) => q.isError)) {
    return (
      <div className="flex min-h-24 flex-wrap items-center justify-between gap-2" role="status">
        <p className="text-sm text-muted-foreground">This did not load. Check the internet and try again.</p>
        <Button type="button" variant="outline" className="h-11 gap-1.5" onClick={() => of.forEach((q) => q.isError && void q.refetch())}><RefreshCw className="h-4 w-4" /> Try again</Button>
      </div>
    );
  }
  if (of.some((q) => q.isPending)) {
    return <div className="grid min-h-24 grid-cols-2 gap-3 sm:grid-cols-3" role="status" aria-label="Loading">{[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className="h-10 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />)}</div>;
  }
  return <>{children()}</>;
}
