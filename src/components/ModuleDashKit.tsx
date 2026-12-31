import { Children, type CSSProperties, type ComponentType, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";

import { type GaugeTone, toneFor } from "@/components/Gauge";
import { TileNumber } from "@/components/TileNumber";
import { NEGATIVE, PAGE, SlitDial, SlitRing, isNegativeLabel, shade } from "@/components/viz/Viz";
import { cn } from "@/lib/utils";

/**
 * Building blocks for the module landing dashboards (Uniform, Vehicles, Assets, Hiring,
 * Sales, Compliance, Radar): a deep page-coloured hero with a segmented slit dial, number
 * tiles with slit rings, a signature-chart card and slit bar lists — laid out as a gap-free
 * bento. Pure presentation: every figure is passed in by the page from data it already loads.
 *
 * One spacing system: gap-3 on phones / gap-4 from sm, outer cards --r-card, blocks inside a
 * card --r-inner. Colours come from the page identity (`--page`, see viz/page-identity.ts), so
 * each module reads in its own colour while the layout stays the same everywhere.
 */

type Icon = ComponentType<{ className?: string }>;

export type TileTone = "plain" | "ink" | "brand" | "good" | "warn" | "bad";

/** Page-tinted surface that stays readable in light and dark mode (mixes into --card). */
const PAGE_TINT: CSSProperties = {
  background: "color-mix(in oklab, var(--page, var(--accent)) 15%, var(--card))",
};

const TONE_SURFACE: Record<TileTone, string> = {
  plain: "bg-card",
  ink: "",
  brand: "bg-card page-tile-accent",
  good: "tile-tint-emerald",
  warn: "tile-tint-amber",
  bad: "tile-tint-rose",
};

/** Readable status colours on the deep hero panel. */
const HERO_TONE = {
  bad: "oklch(0.8 0.13 22)",
  warn: "oklch(0.87 0.13 82)",
  good: "oklch(0.86 0.13 155)",
} as const;

/** Colour for series i of n: the page shades, rose for "more is worse" labels. */
export function seriesColor(label: string, i: number, n: number) {
  return isNegativeLabel(label) ? NEGATIVE : shade(i, n);
}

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
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklab,var(--foreground)_9%,transparent)] text-foreground transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5">
      <ArrowUpRight className="h-3.5 w-3.5" />
    </span>
  );
}

function IconChip({ icon: IconCmp }: { icon: Icon }) {
  return (
    <span
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full"
      style={{
        background: "color-mix(in oklab, var(--page, var(--accent)) 16%, transparent)",
        color: "var(--page-strong, var(--accent))",
      }}
    >
      <IconCmp className="h-4 w-4" />
    </span>
  );
}

/**
 * Top bento: a hero card (2 × 2 on desktop, full width on phones) and up to four tiles that
 * fill the space beside it without gaps — 1 tile spans the whole side, 2 stack, 3 put the
 * last one across both columns, 4 make a 2 × 2. Every row closes at every breakpoint.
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
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <div className={cn("col-span-2 flex min-w-0", n > 0 ? "lg:row-span-2" : "lg:col-span-4")}>
        {hero}
      </div>
      {tiles.map((t, i) => (
        <div key={i} className={cn("flex min-w-0 [&>*]:w-full", span(i))}>
          {t}
        </div>
      ))}
    </div>
  );
}

/**
 * Card grid with no orphan gap: 3 columns when the visible card count divides by three,
 * otherwise 2 columns with a lone last card stretched across. One column on phones; cards in a
 * row share one height.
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

export type HeroFact = {
  label: string;
  value: ReactNode;
  tone?: "bad" | "warn" | "good";
  to?: string;
  search?: Record<string, unknown>;
  onClick?: () => void;
};

/**
 * Hero card: deep page-coloured panel with the segmented slit half dial (no speedometer) and
 * the headline facts as inner blocks beside / below it.
 */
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
  /** "auto" keeps the page colour and turns rose only when the ratio is in the bad band. */
  tone?: GaugeTone;
  invert?: boolean;
  /** Up to four headline facts shown as inner blocks. */
  facts?: HeroFact[];
  to?: string;
  search?: Record<string, unknown>;
  footer?: ReactNode;
  loading?: boolean;
}) {
  const list = (facts ?? []).slice(0, 4);
  const ratio = max > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / max)) : 0;
  const pct = Math.round(ratio * 100);
  // Page colour normally; rose when the dial sits in the bad band (low, or high when inverted).
  const bad = tone === "auto" ? (invert ? ratio >= 0.85 : ratio < 0.5 && value > 0) : false;
  const color =
    tone === "auto" || tone === "brand" || tone === "ink"
      ? bad
        ? HERO_TONE.bad
        : PAGE
      : toneFor(ratio, tone, invert);
  return (
    <section className="page-hero flex w-full min-w-0 flex-col p-4 sm:p-5 lg:p-6">
      <div className="relative flex items-start justify-between gap-3">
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
      <div
        className={cn(
          "relative mt-4 grid flex-1 grid-cols-1 items-center gap-4",
          list.length > 0 && "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] sm:gap-5",
        )}
      >
        <div className="flex min-w-0 flex-col items-center">
          <SlitDial
            value={loading ? 0 : ratio}
            max={1}
            segments={26}
            color={color}
            label={typeof gaugeLabel === "string" ? gaugeLabel : title}
            className="max-w-[250px]"
          >
            <TileNumber className="mx-auto block max-w-[130px] whitespace-nowrap font-display text-[30px] font-medium leading-none tabular-nums text-foreground sm:text-[34px]">
              {loading ? "—" : (display ?? `${pct}%`)}
            </TileNumber>
          </SlitDial>
          {(gaugeLabel || caption) && (
            <div className="mt-2.5 text-center">
              {gaugeLabel && (
                <div className="text-[13px] font-medium text-foreground">{gaugeLabel}</div>
              )}
              {caption && !loading && (
                <div className="mt-0.5 text-[12px] text-muted-foreground">{caption}</div>
              )}
            </div>
          )}
        </div>
        {list.length > 0 && (
          <div className="grid w-full min-w-0 grid-cols-2 gap-2">
            {list.map((f) => {
              const inner = (
                <>
                  <span className="line-clamp-2 text-[11px] leading-tight text-muted-foreground sm:text-[12px]">
                    {f.label}
                  </span>
                  <div
                    className="mt-auto pt-1.5 text-foreground"
                    style={f.tone ? { color: HERO_TONE[f.tone] } : undefined}
                  >
                    <TileNumber className="whitespace-nowrap display-num text-[20px] sm:text-[24px]">
                      {loading ? "—" : f.value}
                    </TileNumber>
                  </div>
                </>
              );
              const cls =
                "flex min-h-[78px] min-w-0 flex-col rounded-[var(--r-inner)] bg-white/[0.09] p-3 text-left ring-1 ring-inset ring-white/[0.08]";
              if (f.to)
                return (
                  <Link
                    key={f.label}
                    to={f.to}
                    search={f.search as never}
                    className={cn(cls, "transition-colors hover:bg-white/[0.15]")}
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
                    className={cn(cls, "transition-colors hover:bg-white/[0.15]")}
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
      {footer && <div className="relative mt-4">{footer}</div>}
    </section>
  );
}

/** Number tile with an optional slit ring for a secondary ratio. */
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
  const showArrow = arrow ?? !!(to || onClick);
  const ringRatio = ring
    ? Math.min(1, Math.max(0, (ring.max ?? 1) > 0 ? ring.value / (ring.max ?? 1) : 0))
    : 0;
  const ringColor = ring
    ? !ring.tone || ring.tone === "brand" || ring.tone === "ink"
      ? PAGE
      : toneFor(ringRatio, ring.tone, ring.invert)
    : undefined;
  return (
    <Shell
      to={to}
      search={search}
      onClick={onClick}
      label={label}
      style={tone === "ink" ? PAGE_TINT : undefined}
      className={cn(
        "min-h-[128px] w-full rounded-[var(--r-card)] p-4 sm:min-h-[148px] sm:p-5",
        TONE_SURFACE[tone],
      )}
    >
      <div className="relative flex items-start justify-between gap-2">
        <div className="min-w-0">
          <TileNumber
            variant="label"
            className="font-display text-[13px] font-medium leading-tight text-foreground sm:text-[14px]"
          >
            {label}
          </TileNumber>
          {sub && (
            <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
              {sub}
            </div>
          )}
        </div>
        {showArrow ? <ArrowChip /> : IconCmp ? <IconChip icon={IconCmp} /> : null}
      </div>
      <div className="relative mt-auto flex items-end justify-between gap-2 pt-3">
        <div className="flex min-w-0 items-center gap-2">
          {IconCmp && showArrow && (
            <IconCmp className="h-4 w-4 shrink-0 text-[var(--page-strong,var(--accent))]" />
          )}
          <TileNumber className="min-w-0 whitespace-nowrap display-num text-[26px] text-foreground sm:text-[32px]">
            {value}
          </TileNumber>
        </div>
        {ring && (
          <div className="flex shrink-0 flex-col items-center">
            <SlitRing value={ringRatio} max={1} size={56} segments={30} color={ringColor}>
              <span className="text-[11px] font-semibold tabular-nums text-foreground">
                {ring.display ?? `${Math.round(ringRatio * 100)}%`}
              </span>
            </SlitRing>
            {ring.label && (
              <span className="mt-1 max-w-[80px] truncate text-[11px] text-muted-foreground">
                {ring.label}
              </span>
            )}
          </div>
        )}
      </div>
      {children && <div className="relative mt-2">{children}</div>}
    </Shell>
  );
}

const DOT_FIELD: CSSProperties = {
  backgroundImage:
    "radial-gradient(circle at 1.5px 1.5px, color-mix(in oklab, var(--page, var(--accent)) 22%, transparent) 1.5px, transparent 2px)",
  backgroundSize: "14px 14px",
  backgroundPosition: "center",
};

/**
 * Fills the space left at the bottom of a card that sits beside a taller one with a quiet
 * page-coloured dot field, so equal-height rows never show a blank hole.
 */
export function CardFill({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      data-card-fill=""
      className={cn("mt-3 min-h-0 flex-1 rounded-[var(--r-inner)] opacity-80", className)}
      style={DOT_FIELD}
    />
  );
}

/** Empty state that fills its card: centred message on the dot field. */
export function EmptyBlock({ children, icon: IconCmp }: { children: ReactNode; icon?: Icon }) {
  return (
    <div data-empty="" className="relative flex min-h-[120px] flex-1 items-center justify-center overflow-hidden rounded-[var(--r-inner)] bg-[color-mix(in_oklab,var(--page,var(--accent))_5%,transparent)] p-4">
      <div aria-hidden className="absolute inset-0 opacity-70" style={DOT_FIELD} />
      <div className="relative flex max-w-[260px] flex-col items-center gap-2 rounded-[var(--r-inner)] bg-card px-4 py-3 text-center text-[13px] text-muted-foreground shadow-sm">
        {IconCmp && <IconCmp className="h-4 w-4 text-[var(--page-strong,var(--accent))]" />}
        <span>{children}</span>
      </div>
    </div>
  );
}

/** Card with a heading row; the base for bar, list and signature cards. */
export function DashCard({
  title,
  subtitle,
  icon: IconCmp,
  right,
  children,
  className,
  fill = true,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: Icon;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Dot-field filler under short content (equal-height rows). */
  fill?: boolean;
}) {
  return (
    <section
      className={cn(
        "flex h-full min-w-0 flex-col rounded-[var(--r-card)] bg-card p-4 sm:p-5",
        className,
      )}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          {IconCmp && <IconChip icon={IconCmp} />}
          <div className="min-w-0">
            <h2 className="truncate font-display text-[15px] font-medium leading-tight text-foreground sm:text-base">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-[12px] text-muted-foreground sm:text-[13px]">{subtitle}</p>
            )}
          </div>
        </div>
        {right}
      </div>
      <div className="flex min-w-0 flex-1 flex-col [&:has([data-empty])>[data-card-fill]]:hidden">
        {children}
        {fill && <CardFill />}
      </div>
    </section>
  );
}

/** Legend row used under signature charts. */
export type LegendRow = {
  label: string;
  value: number;
  display?: ReactNode;
  color?: string;
  to?: string;
  search?: Record<string, unknown>;
  onClick?: () => void;
};

/**
 * Signature card: the module's own chart shape (pill columns, slit lanes, pill matrix, waves,
 * step bars…) over a clickable legend. The chart is passed in, so each page keeps its shape.
 */
export function SignatureCard({
  title,
  subtitle,
  icon,
  right,
  chart,
  legend,
  empty,
  className,
  legendCols = 2,
  side = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: Icon;
  right?: ReactNode;
  chart: ReactNode;
  legend?: LegendRow[];
  /** Shown instead of the chart when there is nothing to draw. */
  empty?: ReactNode;
  className?: string;
  /** 1 = one line each: name left, amount right, nothing cut. */
  legendCols?: 1 | 2 | 3 | 4;
  /** Wide cards: chart on the left, legend as one column on the right (from lg). */
  side?: boolean;
}) {
  const rows = legend ?? [];
  const legendList = rows.length > 0 && (
    <ul
      className={cn(
        "grid grid-cols-1 gap-x-4 gap-y-1",
        side
          ? "mt-3 grid-cols-2 lg:mt-0 lg:grid-cols-1 lg:content-center"
          : cn(
              "mt-3",
              legendCols >= 2 && "grid-cols-2",
              legendCols >= 3 && "lg:grid-cols-3",
              legendCols === 4 && "xl:grid-cols-4",
            ),
      )}
    >
      {rows.map((r, i) => {
        const color = r.color ?? seriesColor(r.label, i, rows.length);
        const body = (
          <>
            <span className="flex min-w-0 items-center gap-2 text-foreground">
              <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
              <span className="truncate">{r.label}</span>
            </span>
            <span className="shrink-0 tabular-nums text-foreground">
              {r.display ?? r.value.toLocaleString("en-IN")}
            </span>
          </>
        );
        const cls =
          "flex min-w-0 items-center justify-between gap-2 rounded-[10px] px-1.5 py-1.5 text-[13px]";
        return (
          <li key={`${r.label}-${i}`} className="min-w-0">
            {r.to ? (
              <Link
                to={r.to}
                search={r.search as never}
                className={cn(cls, "transition-colors hover:bg-secondary")}
              >
                {body}
              </Link>
            ) : r.onClick ? (
              <button
                type="button"
                data-panel="true"
                onClick={r.onClick}
                className={cn(cls, "w-full text-left transition-colors hover:bg-secondary")}
              >
                {body}
              </button>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <DashCard
      title={title}
      subtitle={subtitle}
      icon={icon}
      right={right}
      className={className}
      fill={false}
    >
      {empty ? (
        <EmptyBlock>{empty}</EmptyBlock>
      ) : (
        <div
          className={cn(
            "flex flex-1 flex-col",
            side && "lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-6",
          )}
        >
          <div className="flex min-h-[120px] flex-1 items-end rounded-[var(--r-inner)] bg-[color-mix(in_oklab,var(--page,var(--accent))_6%,transparent)] px-3 pb-3 pt-4 sm:px-4">
            <div className="w-full">{chart}</div>
          </div>
          {legendList}
        </div>
      )}
    </DashCard>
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

const SLIT_TRACK = "color-mix(in oklab, var(--foreground) 9%, transparent)";

function Slits({ ratio, color, segments = 32 }: { ratio: number; color: string; segments?: number }) {
  const filled =
    ratio > 0 ? Math.max(1, Math.round(Math.min(1, ratio) * segments)) : 0;
  return (
    <div className="flex h-2.5 w-full gap-[3px]" aria-hidden>
      {Array.from({ length: segments }).map((_, i) => (
        <span
          key={i}
          className="min-w-0 flex-1 rounded-full"
          style={{ background: i < filled ? color : SLIT_TRACK }}
        />
      ))}
    </div>
  );
}

/** Horizontal slit bars; labels and values use the foreground colour in both themes. */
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
  if (rows.length === 0) return <EmptyBlock>{empty}</EmptyBlock>;
  const sum = total ?? rows.reduce((s, r) => s + r.value, 0);
  const base = max ?? (total != null ? total : Math.max(1, ...rows.map((r) => r.value)));
  const shown = rows.slice(0, limit);
  return (
    <ul className="space-y-3">
      {shown.map((r, i) => {
        const pct = sum > 0 ? Math.round((r.value / sum) * 100) : 0;
        const ratio = base > 0 ? r.value / base : 0;
        const color = r.color ?? seriesColor(r.label, i, shown.length);
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="flex min-w-0 items-center gap-2 text-foreground">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                  style={{ background: color }}
                />
                <span className="truncate">{r.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-foreground">
                {r.display ?? r.value.toLocaleString("en-IN")}
                {showPct && <span className="text-muted-foreground"> · {pct}%</span>}
              </span>
            </div>
            <div className="mt-1.5">
              <Slits ratio={ratio} color={color} />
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

/** Segmented share strip + legend (e.g. spend by payment mode). */
export function ShareBar({ rows, empty }: { rows: BarRow[]; empty: ReactNode }) {
  const total = rows.reduce((s, r) => s + Math.max(0, r.value), 0);
  if (total <= 0) return <EmptyBlock>{empty}</EmptyBlock>;
  const SEG = 40;
  const colors: string[] = [];
  rows.forEach((r, i) => {
    const n = Math.round((Math.max(0, r.value) / total) * SEG);
    const c = r.color ?? seriesColor(r.label, i, rows.length);
    for (let k = 0; k < n && colors.length < SEG; k++) colors.push(c);
  });
  while (colors.length < SEG) colors.push(SLIT_TRACK);
  return (
    <div className="space-y-3">
      <div
        className="flex h-8 w-full gap-[3px]"
        role="img"
        aria-label={rows.map((r) => `${r.label} ${r.value}`).join(", ")}
      >
        {colors.map((c, i) => (
          <span key={i} className="min-w-0 flex-1 rounded-full" style={{ background: c }} />
        ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
        {rows.map((r, i) => (
          <li key={r.label} className="flex min-w-0 items-center justify-between gap-2 text-[13px]">
            <span className="flex min-w-0 items-center gap-2 text-foreground">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                style={{ background: r.color ?? seriesColor(r.label, i, rows.length) }}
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
