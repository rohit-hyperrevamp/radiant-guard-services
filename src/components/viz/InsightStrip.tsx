import * as React from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { NEGATIVE, SlitBar, shade } from "@/components/viz/Viz";

/* ───────────────────────── Insight strip ───────────────────────── */

export type InsightStripItem = {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  /** Router path: the item becomes a link (e.g. Organizations → organisation manager). */
  to?: string;
  onClick?: () => void;
  active?: boolean;
  /** Optional slit bar under the figure (e.g. invoiced vs contracted). */
  progress?: { value: number; max: number };
  /** Marks the figure as worse-when-higher (rose marker). */
  negative?: boolean;
};

/**
 * Secondary facts that are not parts of the insight band's total (organisations, employees,
 * money): one slim card under the band, items separated by hairlines, each with a small
 * geometric marker in the page colour. Keeps the info-on-top / listing-below rhythm.
 */
export function InsightStrip({
  items,
  className,
}: {
  items: Array<InsightStripItem | false | null | undefined>;
  className?: string;
}) {
  const shown = items.filter((x): x is InsightStripItem => Boolean(x));
  if (shown.length === 0) return null;
  // Phones keep the strip compact too: 2 or 3 columns, never one tall stack.
  const cols =
    shown.length >= 4 ? "grid-cols-2 lg:grid-cols-4" : shown.length === 3 ? "grid-cols-3" : shown.length === 2 ? "grid-cols-2" : "grid-cols-1";
  const markers = ["rounded-full", "rounded-[3px] rotate-45", "rounded-full ring-2 ring-inset ring-current !bg-transparent", "rounded-[2px]"];
  return (
    <div
      className={cn(
        "grid gap-px overflow-hidden rounded-[var(--r-card)] bg-[color-mix(in_oklab,var(--foreground)_8%,var(--card))]",
        cols,
        className,
      )}
    >
      {shown.map((it, i) => {
        const color = it.negative ? NEGATIVE : shade(i, Math.max(2, shown.length));
        const body = (
          <>
            <div className="flex items-start gap-2">
              <span aria-hidden className={cn("mt-[3px] h-2.5 w-2.5 shrink-0 max-sm:hidden", markers[i % markers.length])} style={{ background: color, color }} />
              <span className="line-clamp-2 min-h-[2lh] text-[11.5px] font-medium leading-[1.3] text-muted-foreground sm:line-clamp-1 sm:min-h-0 sm:truncate sm:text-[12.5px]">{it.label}</span>
            </div>
            <div className="mt-1.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="whitespace-nowrap font-display text-[18px] font-medium leading-none tabular-nums text-foreground sm:text-[24px]">
                {it.value}
              </span>
              {it.sub && <span className="hidden min-w-0 max-w-full truncate text-[11.5px] text-muted-foreground sm:block">{it.sub}</span>}
            </div>
            {it.progress && (
              <SlitBar value={it.progress.value} max={it.progress.max} segments={22} height={5} color={color} className="mt-2.5" />
            )}
          </>
        );
        const cls = cn(
          "block min-w-0 !rounded-none bg-[var(--card)] px-3 py-3 text-left transition-colors sm:px-5 sm:py-4",
          (it.to || it.onClick) && "hover:bg-[color-mix(in_oklab,var(--page,var(--accent))_6%,var(--card))]",
          it.active && "bg-[color-mix(in_oklab,var(--page,var(--accent))_10%,var(--card))]",
        );
        if (it.to)
          return (
            <Link key={it.label} to={it.to} className={cls}>
              {body}
            </Link>
          );
        if (it.onClick)
          return (
            <button key={it.label} type="button" onClick={it.onClick} aria-pressed={it.active} className={cls}>
              {body}
            </button>
          );
        return (
          <div key={it.label} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
