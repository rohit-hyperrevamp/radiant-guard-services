import { Children, type CSSProperties, type ComponentType, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";

import { RingDial, SpeedGauge, type GaugeTone } from "@/components/Gauge";
import { TileNumber } from "@/components/TileNumber";
import { cn } from "@/lib/utils";

/**
 * Building blocks for the module landing dashboards (Uniform, Vehicles, Assets, Hiring,
 * Sales, Compliance, Radar): a hero speedometer card, number / ring tiles and bar & list
 * cards laid out as a gap-free bento. Pure presentation — every figure is passed in by the
 * page from data it already loads.
 *
 * Radii follow the concentric tokens: big cards --r-outer (28px), tiles --r-card (22px),
 * blocks inside a card --r-inner (14px) placed 14px / 8px in from the edge.
 */

type Icon = ComponentType<{ className?: string }>;

/** Dark hero surfaces re-theme the semantic colours so text, tracks and needles stay readable. */
const INK_VARS = {
  "--foreground": "oklch(0.99 0 0)",
  "--muted-foreground": "oklch(1 0 0 / 0.68)",
  "--card": "oklch(1 0 0 / 0.14)",
  "--border": "oklch(1 0 0 / 0.18)",
  "--secondary": "oklch(1 0 0 / 0.16)",
} as CSSProperties;

export type TileTone = "plain" | "ink" | "brand" | "good" | "warn" | "bad";

const TONE_SURFACE: Record<TileTone, string> = {
  plain: "bg-card",
  ink: "glass-ink",
  brand: "glass-brand",
  good: "tile-tint-emerald",
  warn: "tile-tint-amber",
  bad: "tile-tint-rose",
};

/** Clickable shell: Link, button or plain div, with the shared hover lift. */
function Shell({
  to,
  search,
  onClick,
  label,
  className,
  style,
  children,
}: {
  to?: string;
  search?: Record<string, unknown>;
  onClick?: () => void;
  label?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const interactive = !!(to || onClick);
  const cls = cn(
    "group relative flex min-w-0 flex-col overflow-hidden text-left",
    interactive && "transition-transform duration-200 hover:-translate-y-0.5",
    className,
  );
  if (to)
    return (
      <Link to={to} search={search as never} aria-label={label} className={cls} style={style}>
        {children}
      </Link>
    );
  if (onClick)
    return (
      <button
        type="button"
        data-panel="true"
        onClick={onClick}
        aria-label={label}
        className={cls}
        style={style}
      >
        {children}
      </button>
    );
  return (
    <div className={cls} style={style}>
      {children}
    </div>
  );
}

function ArrowChip() {
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--card)] text-foreground ring-1 ring-border transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5">
      <ArrowUpRight className="h-3.5 w-3.5" />
    </span>
  );
}

/**
 * Top bento: a hero card (2 × 2 on desktop, full width on phones) and up to four tiles that
 * fill the space beside it without gaps — 1 tile spans the whole side, 2 stack, 3 put the
 * last one across both columns, 4 make a 2 × 2.
 */
export function HeroBento({ hero, children }: { hero: ReactNode; children?: ReactNode }) {
  const tiles = Children.toArray(children).slice(0, 4);
  const n = tiles.length;
  const span = (i: number) =>
    n === 1
      ? "col-span-2 lg:row-span-2"
      : n === 2
        ? "col-span-1 lg:col-span-2"
        : n === 3 && i === 2
          ? "col-span-2"
          : "col-span-1";
  return (
    <div className="grid grid-flow-row-dense grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <div className={cn("col-span-2 flex min-w-0", n > 0 ? "lg:row-span-2" : "lg:col-span-4")}>
        {hero}
      </div>
      {tiles.map((t, i) => (
        <div key={i} className={cn("flex min-w-0", span(i))}>
          {t}
        </div>
      ))}
    </div>
  );
}

/**
 * Card grid with no orphan gap: 3 columns when the visible card count divides by three,
 * otherwise 2 columns with a lone last card stretched across. One column on phones.
 */
export function CardGrid({ children, className }: { children: ReactNode; className?: string }) {
  const items = Children.toArray(children);
  const n = items.length;
  if (n === 0) return null;
  const three = n % 3 === 0;
  return (
    <div
      className={cn(
        "grid grid-cols-1 items-stretch gap-3 sm:gap-4",
        n > 1 &&
          (three
            ? "lg:grid-cols-3"
            : "lg:grid-cols-2 lg:[&>*:last-child:nth-child(odd)]:col-span-2"),
        className,
      )}
    >
      {items}
    </div>
  );
}

/** Hero card: speedometer on the left, the headline facts beside / below it. */
export function HeroGaugeCard({
  title,
  subtitle,
  value,
  max = 100,
  display,
  gaugeLabel,
  caption,
  tone = "auto",
  invert,
  facts,
  to,
  search,
  footer,
  loading,
}: {
  title: string;
  subtitle?: ReactNode;
  value: number;
  max?: number;
  display?: ReactNode;
  gaugeLabel?: ReactNode;
  caption?: ReactNode;
  tone?: GaugeTone;
  invert?: boolean;
  /** Up to four headline facts shown as inner blocks. */
  facts?: Array<{
    label: string;
    value: ReactNode;
    tone?: "bad" | "warn" | "good";
    to?: string;
    search?: Record<string, unknown>;
    onClick?: () => void;
  }>;
  to?: string;
  search?: Record<string, unknown>;
  footer?: ReactNode;
  loading?: boolean;
}) {
  const list = (facts ?? []).slice(0, 4);
  return (
    <section className="relative flex w-full min-w-0 flex-col overflow-hidden rounded-[var(--r-outer)] bg-card p-3.5">
      <span
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--accent)_16%,transparent),transparent)]"
      />
      <div className="relative flex items-start justify-between gap-3 px-1.5 pt-1.5 sm:px-2 sm:pt-2">
        <div className="min-w-0">
          <h2 className="font-display text-[17px] font-medium leading-tight text-foreground sm:text-[19px]">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-1 text-[12px] leading-snug text-muted-foreground sm:text-[13px]">
              {subtitle}
            </p>
          )}
        </div>
        {to && (
          <Link to={to} search={search as never} aria-label={`Open ${title}`} className="group">
            <ArrowChip />
          </Link>
        )}
      </div>
      <div className="relative flex flex-1 flex-col items-center gap-3 pt-2 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex shrink-0 justify-center sm:w-[46%]">
          <SpeedGauge
            value={loading ? 0 : value}
            max={max}
            display={loading ? "—" : display}
            label={gaugeLabel}
            caption={caption}
            tone={tone}
            invert={invert}
            size={196}
          />
        </div>
        {list.length > 0 && (
          <div className="grid w-full min-w-0 flex-1 grid-cols-2 gap-2">
            {list.map((f) => {
              const inner = (
                <>
                  <span className="line-clamp-2 text-[11px] leading-tight text-muted-foreground sm:text-[12px]">
                    {f.label}
                  </span>
                  <TileNumber
                    className={cn(
                      "mt-1 whitespace-nowrap display-num text-[20px] sm:text-[24px]",
                      f.tone === "bad"
                        ? "text-destructive"
                        : f.tone === "warn"
                          ? "text-warning"
                          : f.tone === "good"
                            ? "text-success"
                            : "text-foreground",
                    )}
                  >
                    {loading ? "—" : f.value}
                  </TileNumber>
                </>
              );
              const cls =
                "flex min-w-0 flex-col rounded-[var(--r-inner)] bg-secondary/70 p-3 text-left";
              if (f.to)
                return (
                  <Link
                    key={f.label}
                    to={f.to}
                    search={f.search as never}
                    className={cn(cls, "transition-colors hover:bg-secondary")}
                  >
                    {inner}
                  </Link>
                );
              if (f.onClick)
                return (
                  <button
                    key={f.label}
                    type="button"
                    data-panel="true"
                    onClick={f.onClick}
                    className={cn(cls, "transition-colors hover:bg-secondary")}
                  >
                    {inner}
                  </button>
                );
              return (
                <div key={f.label} className={cls}>
                  {inner}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {footer && <div className="relative mt-3 px-1.5 pb-1 sm:px-2">{footer}</div>}
    </section>
  );
}

/** Number tile with an optional ring dial for a secondary ratio. */
export function KpiTile({
  label,
  sub,
  value,
  icon: IconCmp,
  tone = "plain",
  ring,
  to,
  search,
  onClick,
  arrow,
  children,
}: {
  label: string;
  sub?: ReactNode;
  value: ReactNode;
  icon?: Icon;
  tone?: TileTone;
  ring?: {
    value: number;
    max?: number;
    tone?: GaugeTone;
    invert?: boolean;
    display?: ReactNode;
    label?: string;
  };
  to?: string;
  search?: Record<string, unknown>;
  onClick?: () => void;
  arrow?: boolean;
  /** Extra content under the number (e.g. a segment bar). */
  children?: ReactNode;
}) {
  const dark = tone === "ink" || tone === "brand";
  const showArrow = arrow ?? !!(to || onClick);
  return (
    <Shell
      to={to}
      search={search}
      onClick={onClick}
      label={label}
      style={dark ? INK_VARS : undefined}
      className={cn(
        "min-h-[132px] w-full rounded-[var(--r-card)] p-3.5 sm:min-h-[156px] sm:p-4",
        TONE_SURFACE[tone],
      )}
    >
      {dark && (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-12 -top-14 h-40 w-40 rounded-full bg-gradient-to-br from-white/20 via-white/5 to-transparent"
        />
      )}
      <div className="relative flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {IconCmp && <IconCmp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
            <TileNumber
              variant="label"
              className="font-display text-[13px] font-medium leading-tight text-foreground sm:text-[14px]"
            >
              {label}
            </TileNumber>
          </div>
          {sub && (
            <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
              {sub}
            </div>
          )}
        </div>
        {showArrow && !ring && <ArrowChip />}
      </div>
      <div className="relative mt-auto flex items-end justify-between gap-2 pt-2">
        <TileNumber className="min-w-0 whitespace-nowrap display-num text-[26px] text-foreground sm:text-[32px]">
          {value}
        </TileNumber>
        {ring && (
          <RingDial
            value={ring.value}
            max={ring.max ?? 1}
            tone={ring.tone ?? (tone === "brand" ? "ink" : "brand")}
            invert={ring.invert}
            display={ring.display}
            label={ring.label}
            size={62}
            thickness={7}
            className="shrink-0"
          />
        )}
      </div>
      {children && <div className="relative mt-2">{children}</div>}
    </Shell>
  );
}

/** Card with a heading row; the base for bar and list cards. */
export function DashCard({
  title,
  subtitle,
  icon: IconCmp,
  right,
  children,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: Icon;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn("flex min-w-0 flex-col rounded-[var(--r-card)] bg-card p-4 sm:p-5", className)}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex min-w-0 items-center gap-2 font-display text-[15px] font-medium leading-tight text-foreground sm:text-base">
            {IconCmp && <IconCmp className="h-4 w-4 shrink-0 text-accent" />}
            <span className="truncate">{title}</span>
          </h2>
          {subtitle && (
            <p className="mt-1 text-[12px] text-muted-foreground sm:text-[13px]">{subtitle}</p>
          )}
        </div>
        {right}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

/** Theme-aware bar colours (CSS variables have light and dark values). */
export const BAR_TONES = [
  "var(--accent)",
  "var(--accent-secondary)",
  "var(--success)",
  "var(--warning)",
  "var(--chart-3)",
  "var(--destructive)",
  "var(--sky)",
] as const;

export type BarRow = {
  label: string;
  value: number;
  display?: ReactNode;
  color?: string;
  to?: string;
  search?: Record<string, unknown>;
};

/** Horizontal striped bars; labels and values use the foreground colour in both themes. */
export function BarList({
  rows,
  total,
  max,
  empty,
  limit = 8,
  showPct = true,
}: {
  rows: BarRow[];
  /** Share base for the % (defaults to the sum). */
  total?: number;
  /** Bar length base (defaults to `total`, or the largest value when no total). */
  max?: number;
  empty: ReactNode;
  limit?: number;
  showPct?: boolean;
}) {
  if (rows.length === 0) return <p className="text-[13px] text-muted-foreground">{empty}</p>;
  const sum = total ?? rows.reduce((s, r) => s + r.value, 0);
  const base = max ?? (total != null ? total : Math.max(1, ...rows.map((r) => r.value)));
  return (
    <ul className="space-y-3">
      {rows.slice(0, limit).map((r, i) => {
        const pct = sum > 0 ? Math.round((r.value / sum) * 100) : 0;
        const width =
          base > 0 ? Math.max(r.value > 0 ? 3 : 0, Math.min(100, (r.value / base) * 100)) : 0;
        const color = r.color ?? BAR_TONES[i % BAR_TONES.length];
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="flex min-w-0 items-center gap-2 text-foreground">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
                <span className="truncate">{r.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-foreground">
                {r.display ?? r.value.toLocaleString("en-IN")}
                {showPct && <span className="text-muted-foreground"> · {pct}%</span>}
              </span>
            </div>
            <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-secondary">
              <div
                className="stripes h-full rounded-full"
                style={{ width: `${width}%`, backgroundColor: color }}
              />
            </div>
          </>
        );
        return (
          <li key={`${r.label}-${i}`}>
            {r.to ? (
              <Link
                to={r.to}
                search={r.search as never}
                className="block rounded-[10px] transition-opacity hover:opacity-80"
              >
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Stacked striped share bar + legend (e.g. spend by payment mode). */
export function ShareBar({ rows, empty }: { rows: BarRow[]; empty: ReactNode }) {
  const total = rows.reduce((s, r) => s + Math.max(0, r.value), 0);
  if (total <= 0) return <p className="text-[13px] text-muted-foreground">{empty}</p>;
  return (
    <div className="space-y-3">
      <div
        className="flex h-3 w-full gap-[3px] overflow-hidden rounded-full bg-secondary"
        role="img"
        aria-label={rows.map((r) => `${r.label} ${r.value}`).join(", ")}
      >
        {rows.map((r, i) =>
          r.value > 0 ? (
            <span
              key={r.label}
              className="stripes h-full rounded-full"
              style={{
                width: `${(r.value / total) * 100}%`,
                backgroundColor: r.color ?? BAR_TONES[i % BAR_TONES.length],
              }}
            />
          ) : null,
        )}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
        {rows.map((r, i) => (
          <li key={r.label} className="flex min-w-0 items-center justify-between gap-2 text-[13px]">
            <span className="flex min-w-0 items-center gap-2 text-foreground">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: r.color ?? BAR_TONES[i % BAR_TONES.length] }}
              />
              <span className="truncate">{r.label}</span>
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {Math.round((r.value / total) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
