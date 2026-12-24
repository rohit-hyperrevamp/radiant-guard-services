import type { CSSProperties, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";

import { TileNumber } from "@/components/TileNumber";
import { MiniSegBar, type MiniTone } from "@/components/charts/MiniViz";
import { cn } from "@/lib/utils";

/**
 * The dashboard's KPI tile recipe (admin.dashboard Shell / TileHeader / StatusTile),
 * shared so module landing pages render the exact same tiles: white tile, or the
 * ink / Radiant-blue hero tile, 124px (phone) / 172px tall, title + caption with a
 * round arrow chip, large display numeral, striped ink/navy/blue/sky status bar.
 */
export type DashTileTone = "glass" | "ink" | "brand";

/** Re-theme a hero tile by overriding the semantic colour variables (as on the dashboard). */
const HERO_VARS = {
  "--foreground": "oklch(0.99 0 0)",
  "--muted-foreground": "oklch(1 0 0 / 0.68)",
  "--card": "oklch(1 0 0 / 0.14)",
  "--border": "oklch(1 0 0 / 0.18)",
  "--chip-bg": "#ffffff",
  "--chip-fg": "#111111",
} as CSSProperties;

const TILE_CLASS =
  "dashboard-summary-tile group relative flex h-full min-h-[124px] min-w-0 flex-col overflow-hidden p-3 text-left transition-all duration-200 hover:-translate-y-0.5 sm:min-h-[172px] sm:p-5";

export function DashTile({
  tone = "glass",
  to,
  search,
  onClick,
  label,
  children,
}: {
  tone?: DashTileTone;
  to?: string;
  search?: Record<string, unknown>;
  onClick?: () => void;
  /** Accessible name when the tile is a button. */
  label?: string;
  children: ReactNode;
}) {
  const surface = tone === "ink" ? "glass-ink" : tone === "brand" ? "glass-brand" : "tile";
  const style = tone === "glass" ? undefined : HERO_VARS;
  const shapes =
    tone !== "glass" ? (
      <span aria-hidden className="pointer-events-none absolute inset-0">
        <span className="absolute -right-12 -top-14 h-44 w-44 rounded-full bg-gradient-to-br from-white/25 via-white/5 to-transparent" />
        <span className="absolute right-10 top-12 h-24 w-24 rotate-12 rounded-[var(--r-outer)] bg-gradient-to-br from-white/20 to-white/[0.03]" />
      </span>
    ) : null;
  if (to)
    return (
      <Link to={to} search={search as never} style={style} className={cn(TILE_CLASS, surface)}>
        {shapes}
        {children}
      </Link>
    );
  if (onClick)
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        style={style}
        className={cn(TILE_CLASS, surface)}
      >
        {shapes}
        {children}
      </button>
    );
  return (
    <div style={style} className={cn(TILE_CLASS, surface)}>
      {shapes}
      {children}
    </div>
  );
}

export function DashTileHeader({
  label,
  sub,
  arrow = true,
}: {
  label: string;
  sub?: string;
  arrow?: boolean;
}) {
  return (
    <div className="relative flex items-start justify-between gap-2 sm:gap-3">
      <div className="min-w-0">
        <TileNumber
          variant="label"
          className="dashboard-tile-title font-display text-[13px] font-medium leading-tight text-foreground sm:text-[15px]"
        >
          {label}
        </TileNumber>
        {sub && (
          <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-muted-foreground sm:mt-1 sm:text-[11px]">
            {sub}
          </div>
        )}
      </div>
      {arrow && (
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--chip-bg,var(--card))] text-[var(--chip-fg,var(--foreground))] ring-1 ring-border transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 sm:h-10 sm:w-10">
          <ArrowUpRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </span>
      )}
    </div>
  );
}

/** Large tile numeral, bottom of the tile. */
export function DashTileNumber({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="relative mt-auto flex flex-wrap items-end justify-between gap-2">
      <TileNumber className="min-w-0 whitespace-nowrap display-num text-[28px] text-foreground sm:text-[38px] xl:text-[42px]">
        {children}
      </TileNumber>
      {aside}
    </div>
  );
}

const DOT: Record<MiniTone, string> = {
  ink: "bg-chart-3",
  navy: "bg-accent-secondary",
  blue: "bg-accent",
  sky: "bg-sky",
  red: "bg-destructive",
  amber: "bg-warning",
  green: "bg-success",
  empty: "bg-secondary",
};

/** Striped status bar + per-status figures (dashboard StatusTile body). */
export function DashStatusBreakdown({
  parts,
  unavailable = false,
  onPick,
  active,
}: {
  parts: Array<{ key: string; label: string; value: number; tone: MiniTone }>;
  unavailable?: boolean;
  onPick?: (key: string) => void;
  active?: string;
}) {
  const cols =
    parts.length === 4 ? "grid-cols-4" : parts.length === 3 ? "grid-cols-3" : "grid-cols-2";
  return (
    <div className="relative mt-auto space-y-2.5">
      <MiniSegBar
        parts={parts.map((p) => ({
          value: unavailable ? 0 : p.value,
          tone: p.tone,
          label: p.label,
        }))}
      />
      <div className={cn("dashboard-tile-breakdown grid min-w-0 gap-1", cols)}>
        {parts.map((p) => {
          const body = (
            <>
              <div className="flex items-center gap-1 text-[9px] text-muted-foreground sm:text-[10px]">
                <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT[p.tone])} />
                <span className="min-w-0 leading-[1.15]" title={p.label}>{p.label}</span>
              </div>
              <TileNumber className="display-num whitespace-nowrap text-[17px] text-foreground sm:text-[20px]">
                {unavailable ? "—" : p.value.toLocaleString("en-IN")}
              </TileNumber>
            </>
          );
          return onPick ? (
            <button
              key={p.key}
              type="button"
              data-no-pill
              onClick={() => onPick(p.key)}
              aria-pressed={active === p.key}
              className={cn(
                "min-w-0 rounded-lg text-left transition-opacity hover:opacity-80",
                active === p.key && "underline decoration-2 underline-offset-4",
              )}
            >
              {body}
            </button>
          ) : (
            <div key={p.key} className="min-w-0">
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The dashboard tile grid (container-query columns, 124/172px rows). */
export function DashTileGrid({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div className="grid auto-rows-[minmax(124px,auto)] grid-cols-1 min-[480px]:grid-cols-2 items-stretch gap-3 sm:auto-rows-[minmax(172px,auto)] sm:gap-4 @xl:grid-cols-3 @3xl:grid-cols-4">
        {children}
      </div>
    </div>
  );
}
