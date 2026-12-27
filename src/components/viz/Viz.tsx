import * as React from "react";
import { cn } from "@/lib/utils";
import { rollIfPlain } from "@/components/viz/RollingNumber";
import type { SignatureViz } from "@/components/viz/page-identity";

/**
 * Radiant chart kit: geometric, Material-flavoured SVG charts that read in light and dark
 * mode. Colours come from `--page` (the module's identity colour, see page-identity.ts),
 * falling back to the accent, so the same chart takes each page's own colour.
 *
 *   <SlitDial value={62} max={100} />           segmented half dial (replaces speedometers)
 *   <SlitRing value={0.4} />                     segmented full ring
 *   <SlitBar value={7} max={10} />               segmented progress bar
 *   <DotMatrix series={[{label, value}]} />     dot / square / pill matrix
 *   <WaveChart series={…} />                     layered waves with depth
 *   <PillBars series={…} />                      rounded pill columns, solid + striped
 *   <OrbitRings series={…} />                    concentric slit rings
 *   <StepBars series={…} />                      stepped pill bars
 *   <SignatureChart viz="dots" series={…} />     picks one of the above by page identity
 */
export type VizSeries = { label: string; value: number; color?: string };

/** Rose for figures where more is worse (absent, overdue, expired…), readable on any surface. */
export const NEGATIVE = "oklch(0.66 0.19 22)";
const NEGATIVE_RE = /absent|inactive|overdue|expir|reject|unassigned|missing|blocked|lost|fail|due|without|not /i;
export function isNegativeLabel(label: string) {
  return NEGATIVE_RE.test(label);
}
const sc = (s: VizSeries, i: number, n: number) => s.color ?? shade(i, n);

export const PAGE = "var(--page, var(--accent))";
export const PAGE_SOFT = "var(--page-soft, var(--sky))";
const TRACK = "color-mix(in oklab, var(--foreground) 9%, transparent)";

/** Shades of the page colour for series 0..n (strong → light), always readable on cards. */
export function shade(i: number, n: number): string {
  if (n <= 1 || i === 0) return PAGE;
  const mix = Math.round(100 - (i / Math.max(1, n - 1)) * 62);
  return `color-mix(in oklab, ${PAGE} ${mix}%, ${PAGE_SOFT})`;
}

/** Sequential entrance: item i of n starts at i/n of `total` ms (see .viz-* in styles.css). */
const seq = (i: number, n: number, total = 800) =>
  ({ "--vd": `${Math.round((i * total) / Math.max(1, n))}ms`, "--vt": TRACK }) as React.CSSProperties;

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

function polar(cx: number, cy: number, r: number, rad: number) {
  return { x: cx + r * Math.cos(rad), y: cy - r * Math.sin(rad) };
}

/* ───────────────────────── Slit dial / ring / bar ───────────────────────── */

/** Segmented half dial (the "Profit Margin" look). Filled segments in the page colour. */
export function SlitDial({
  value,
  max = 100,
  segments = 26,
  color,
  track,
  className,
  children,
  label,
}: {
  value: number;
  max?: number;
  segments?: number;
  color?: string;
  track?: string;
  className?: string;
  /** Centre content (value / caption) under the arc. */
  children?: React.ReactNode;
  label?: string;
}) {
  const ratio = clamp01(max ? value / max : 0);
  const filled = Math.round(ratio * segments);
  const cx = 110;
  const cy = 108;
  return (
    <div className={cn("relative mx-auto w-full max-w-[260px]", className)}>
      <svg viewBox="0 0 220 118" className="block w-full" role="img" aria-label={label ? `${label}: ${Math.round(ratio * 100)}%` : undefined}>
        {Array.from({ length: segments }).map((_, i) => {
          const a = Math.PI - (i + 0.5) * (Math.PI / segments);
          const p1 = polar(cx, cy, 70, a);
          const p2 = polar(cx, cy, 100, a);
          const on = i < filled;
          return (
            <line
              key={i}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              strokeWidth={8.5}
              strokeLinecap="round"
              stroke={on ? (color ?? PAGE) : (track ?? PAGE_SOFT)}
              opacity={on ? 1 : 0.6}
              className={on ? "viz-seg-s" : undefined}
              style={on ? { ...seq(i, segments), "--vt": track ?? PAGE_SOFT } as React.CSSProperties : { transition: "stroke .4s ease" }}
            />
          );
        })}
      </svg>
      {children && <div className="absolute inset-x-0 bottom-0 text-center">{children}</div>}
    </div>
  );
}

/** Full segmented ring — compact dial for tiles. Optional multi-series segments. */
export function SlitRing({
  value,
  max = 1,
  series,
  size = 76,
  segments = 36,
  thickness,
  color,
  track,
  className,
  children,
}: {
  value?: number;
  max?: number;
  /** Multi-series: segments split by share, shaded strong → light. */
  series?: VizSeries[];
  size?: number;
  segments?: number;
  thickness?: number;
  color?: string;
  track?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const r2 = 50;
  const t = thickness ? (thickness / size) * 100 : 13;
  const r1 = r2 - t;
  // Colour per segment.
  const colors: (string | null)[] = Array.from({ length: segments }, () => null);
  if (series && series.length) {
    const total = series.reduce((s, x) => s + Math.max(0, x.value), 0);
    let at = 0;
    series.forEach((s, si) => {
      const n = total > 0 ? Math.round((Math.max(0, s.value) / total) * segments) : 0;
      for (let k = 0; k < n && at < segments; k++) colors[at++] = sc(s, si, series.length);
    });
  } else {
    const filled = Math.round(clamp01(max ? (value ?? 0) / max : 0) * segments);
    for (let k = 0; k < filled; k++) colors[k] = color ?? PAGE;
  }
  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }}>
      <svg viewBox="-2 -2 104 104" width={size} height={size} aria-hidden>
        {colors.map((c, i) => {
          const a = Math.PI / 2 - (i + 0.5) * ((2 * Math.PI) / segments);
          const p1 = polar(50, 50, r1, a);
          const p2 = polar(50, 50, r2, a);
          return (
            <line
              key={i}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              strokeWidth={Math.max(2.4, (2 * Math.PI * r2) / segments / 2.1)}
              strokeLinecap="round"
              stroke={c ?? track ?? TRACK}
              className={c ? "viz-seg-s" : undefined}
              style={c ? seq(i, segments) : undefined}
            />
          );
        })}
      </svg>
      {children && <span className="absolute inset-0 grid place-items-center text-center">{children}</span>}
    </div>
  );
}

/** Segmented progress bar (a row of slits). */
export function SlitBar({
  value,
  max = 1,
  segments = 24,
  color,
  className,
  height = 10,
}: {
  value: number;
  max?: number;
  segments?: number;
  color?: string;
  className?: string;
  height?: number;
}) {
  const filled = Math.round(clamp01(max ? value / max : 0) * segments);
  return (
    <div className={cn("flex w-full items-stretch gap-[3px]", className)} style={{ height }} aria-hidden>
      {Array.from({ length: segments }).map((_, i) => (
        <span
          key={i}
          className={cn("min-w-0 flex-1 rounded-full transition-colors duration-500", i < filled && "viz-seg-b")}
          style={{ background: i < filled ? (color ?? PAGE) : TRACK, ...(i < filled ? seq(i, segments, 700) : null) }}
        />
      ))}
    </div>
  );
}

/* ───────────────────────── Fill the card ───────────────────────── */

export type FitSize = { w: number; h: number };

/** How many dots fit a box from edge to edge, and the gap that makes them end exactly at its right side. */
export function fitDots(fit: FitSize, rows: number, cw: number, ch: number, gap: number, gy: number) {
  const H = rows * (ch + gy) - gy;
  const W = (H * fit.w) / fit.h;
  const cols = Math.max(4, Math.round((W + gap) / (cw + gap)));
  return { cols, W, H, gx: (W - cols * cw) / (cols - 1) };
}

/** Measures the free space of its card and hands it to the chart, so a chart is drawn to fill the card and never squeezed to a small block in the middle. */
export function FitBox({ className, children }: { className?: string; children: (fit: FitSize) => React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [fit, setFit] = React.useState<FitSize | null>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (w > 0 && h > 0) setFit((old) => (old && Math.abs(old.w - w) < 2 && Math.abs(old.h - h) < 2 ? old : { w, h }));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} data-fit-chart className={cn("relative w-full min-w-0", className)}>
      {fit && <div className="absolute inset-0">{children(fit)}</div>}
    </div>
  );
}

/* ───────────────────────── Dot matrix ───────────────────────── */

export function DotMatrix({
  series,
  cols = 26,
  rows = 6,
  shape = "dot",
  className,
  fit,
}: {
  series: VizSeries[];
  /** Free space of the card (FitBox): the dots then run from edge to edge. */
  fit?: FitSize;
  cols?: number;
  rows?: number;
  shape?: "dot" | "square" | "pill";
  className?: string;
}) {
  const total = series.reduce((s, x) => s + Math.max(0, x.value), 0);
  const cw = shape === "pill" ? 9 : 10;
  const ch = shape === "pill" ? 18 : 10;
  const gy = shape === "pill" ? 6 : 5;
  const fitted = fit ? fitDots(fit, rows, cw, ch, 5, gy) : null;
  if (fitted) cols = fitted.cols;
  const gx = fitted?.gx ?? 5;
  const W = fitted?.W ?? cols * (cw + gx) - gx;
  const H = rows * (ch + gy) - gy;
  const cells = cols * rows;
  const colors: (string | null)[] = Array.from({ length: cells }, () => null);
  let at = 0;
  series.forEach((s, si) => {
    const n = total > 0 ? Math.round((Math.max(0, s.value) / total) * cells) : 0;
    for (let k = 0; k < n && at < cells; k++) colors[at++] = sc(s, si, series.length);
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn("block h-auto w-full", className)} aria-hidden>
      {colors.map((c, i) => {
        // Fill column by column (left → right) so shares read like a timeline.
        const col = Math.floor(i / rows);
        const row = i % rows;
        const x = col * (cw + gx);
        const y = row * (ch + gy);
        const fill = c ?? TRACK;
        const anim = c ? { className: "viz-pop", style: seq(i, cells, 900) } : {};
        if (shape === "dot") return <circle key={i} cx={x + cw / 2} cy={y + ch / 2} r={cw / 2} fill={fill} {...anim} />;
        return <rect key={i} x={x} y={y} width={cw} height={ch} rx={shape === "pill" ? cw / 2 : 2.6} fill={fill} {...anim} />;
      })}
    </svg>
  );
}

/* ───────────────────────── Waves ───────────────────────── */

function smoothPath(points: { x: number; y: number }[]) {
  if (points.length < 2) return "";
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

/** Layered waves: each layer is a smooth curve through the series, offset back for depth. */
export function WaveChart({ series, className, fit }: { series: VizSeries[]; className?: string; fit?: FitSize }) {
  const id = React.useId().replace(/:/g, "");
  const W = 320;
  const H = fit ? Math.max(48, (W * fit.h) / fit.w) : 120;
  const vals = series.map((s) => Math.max(0, s.value));
  const max = Math.max(1, ...vals);
  // Build a gentle curve: pad both ends so the wave enters and leaves softly.
  const base = vals.length ? vals : [0];
  const pts = [base[0] * 0.55, ...base, base[base.length - 1] * 0.7];
  const k = Math.min(1, H / 120);
  const layer = (shift: number, amp: number) => {
    const p = pts.map((v, i) => ({
      x: (i / (pts.length - 1)) * W,
      y: H - 12 * k - (v / max) * (H - 34 * k) * amp - shift * k - Math.sin(i * 1.3 + shift) * 5 * k,
    }));
    return `${smoothPath(p)} L ${W} ${H} L 0 ${H} Z`;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn("viz-wipe block h-auto w-full", className)} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={`w${id}a`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={PAGE} stopOpacity="0.95" />
          <stop offset="1" stopColor={PAGE} stopOpacity="0.35" />
        </linearGradient>
        <linearGradient id={`w${id}b`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={PAGE} stopOpacity="0.45" />
          <stop offset="1" stopColor={PAGE} stopOpacity="0.08" />
        </linearGradient>
        <pattern id={`w${id}d`} width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.1" fill="white" opacity="0.35" />
        </pattern>
      </defs>
      <path d={layer(26, 0.75)} fill={PAGE_SOFT} opacity={0.7} />
      <path d={layer(13, 0.9)} fill={`url(#w${id}b)`} />
      <path d={layer(0, 1)} fill={`url(#w${id}a)`} />
      <path d={layer(0, 1)} fill={`url(#w${id}d)`} />
    </svg>
  );
}

/* ───────────────────────── Pill columns (solid + striped) ───────────────────────── */

const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });

/**
 * Rounded pill columns, alternating solid and diagonal-striped fills, value chip on each
 * column (the reference "Billing vs Payroll" look). Kept under the old IsoBars name so every
 * chart switched at once; `stacked` adds soft segment lines inside each pill.
 */
export function PillBars({
  series,
  stacked = false,
  className,
  height = 140,
  showLabels = true,
  wide = false,
}: {
  series: VizSeries[];
  /** Columns share the whole width of the card instead of staying narrow pills. */
  wide?: boolean;
  stacked?: boolean;
  className?: string;
  height?: number;
  showLabels?: boolean;
}) {
  const items = series.length ? series : [{ label: "", value: 0 }];
  const max = Math.max(1, ...items.map((s) => Math.max(0, s.value)));
  const n = items.length;
  return (
    <div className={cn("flex w-full items-end gap-2 sm:gap-3", className)} style={{ height }} aria-hidden>
      {items.map((s, i) => {
        const pct = Math.max(12, (Math.max(0, s.value) / max) * 100);
        const color = sc(s, i, n);
        const chipInside = pct >= 34;
        const chip = (
          <span className="pointer-events-none inline-flex items-center whitespace-nowrap rounded-full bg-card px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground shadow-sm">
            {compact.format(Math.max(0, s.value))}
          </span>
        );
        return (
          <div key={`${s.label}-${i}`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`${s.label}: ${s.value}`}>
            {!chipInside && chip}
            <div
              className={cn("viz-grow relative w-full overflow-hidden rounded-[var(--r-inner)] transition-[height] duration-700", !wide && "max-w-[56px]", i % 2 === 1 && "stripes")}
              style={{
                ...seq(i, n, 360),
                height: `${pct}%`,
                background: color,
                ...(stacked
                  ? { backgroundImage: `${i % 2 === 1 ? "repeating-linear-gradient(135deg, rgb(255 255 255 / 0.22) 0 3px, transparent 3px 8px), " : ""}repeating-linear-gradient(to top, transparent 0 16px, color-mix(in oklab, var(--card) 45%, transparent) 16px 18px)` }
                  : null),
              }}
            >
              {chipInside && <span className="absolute left-1/2 top-1.5 -translate-x-1/2">{chip}</span>}
            </div>
            {showLabels && s.label && height >= 110 && (
              <span className="w-full truncate text-center text-[11px] leading-tight text-muted-foreground">{s.label}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** @deprecated name kept for existing callers — renders PillBars (no 3D). */
export const IsoBars = PillBars;

/* ───────────────────────── Orbit rings ───────────────────────── */

export function OrbitRings({ series, className }: { series: VizSeries[]; className?: string }) {
  const items = series.slice(0, 4);
  const max = Math.max(1, ...items.map((s) => Math.max(0, s.value)));
  const seg = 40;
  return (
    <svg viewBox="0 0 120 120" className={cn("block h-auto w-full", className)} aria-hidden>
      {items.map((s, ri) => {
        const r2 = 56 - ri * 13;
        const r1 = r2 - 7;
        const filled = Math.round((Math.max(0, s.value) / max) * seg);
        return Array.from({ length: seg }).map((_, i) => {
          const a = Math.PI / 2 - (i + 0.5) * ((2 * Math.PI) / seg);
          const p1 = polar(60, 60, r1, a);
          const p2 = polar(60, 60, r2, a);
          return (
            <line
              key={`${ri}-${i}`}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              strokeWidth={Math.max(1.6, (2 * Math.PI * r2) / seg / 2.3)}
              strokeLinecap="round"
              stroke={i < filled ? sc(s, ri, items.length) : TRACK}
              className={i < filled ? "viz-seg-s" : undefined}
              style={i < filled ? seq(i + ri * 4, seg + 12, 900) : undefined}
            />
          );
        });
      })}
      <rect x="51" y="51" width="18" height="18" rx="5" transform="rotate(45 60 60)" fill={PAGE} opacity={0.9} />
    </svg>
  );
}

/* ───────────────────────── Stepped pill bars ───────────────────────── */

export function StepBars({ series, className, fit }: { series: VizSeries[]; className?: string; fit?: FitSize }) {
  const items = series.length ? series : [{ label: "", value: 0 }];
  const max = Math.max(1, ...items.map((s) => Math.max(0, s.value)));
  const n = items.length;
  // Drawn 1:1 in the free space, so the pills keep their shape at any width.
  const W = fit?.w ?? 320;
  const H = fit?.h ?? 120;
  const gap = 10;
  const bw = (W - gap * (n - 1)) / n;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn("block h-auto w-full", className)} aria-hidden>
      {items.map((s, i) => {
        const x = i * (bw + gap);
        const h = Math.max(10, (Math.max(0, s.value) / max) * (H - 6));
        const rows = Math.floor(h / 12);
        return (
          <g key={i}>
            <rect x={x} y={0} width={bw} height={H} rx={14} fill={TRACK} opacity={0.5} />
            {Array.from({ length: rows }).map((_, k) => (
              <rect key={k} x={x + 4} y={H - 4 - (k + 1) * 12 + 2} width={bw - 8} height={8} rx={4} fill={sc(s, i, n)} opacity={0.55 + (0.45 * (k + 1)) / Math.max(1, rows)} className="viz-pop" style={seq(k + i * 2, 12, 800)} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/* ───────────────────────── Slit lanes ───────────────────────── */

export function SlitLanes({ series, className }: { series: VizSeries[]; className?: string }) {
  const max = Math.max(1, ...series.map((s) => Math.max(0, s.value)));
  return (
    <div className={cn("flex w-full flex-col gap-2.5", className)}>
      {series.slice(0, 5).map((s, i) => (
        <SlitBar key={i} value={s.value} max={max} segments={30} height={12} color={sc(s, i, series.length)} />
      ))}
    </div>
  );
}

/* ───────────────────────── Picker ───────────────────────── */

export function SignatureChart({ viz, series, className, fit }: { viz: SignatureViz; series: VizSeries[]; className?: string; fit?: FitSize }) {
  switch (viz) {
    case "dots":
      return <DotMatrix series={series} shape="dot" fit={fit} className={className} />;
    case "squares":
      return <DotMatrix series={series} shape="square" cols={22} rows={5} fit={fit} className={className} />;
    case "people":
      return <DotMatrix series={series} shape="pill" cols={24} rows={3} fit={fit} className={className} />;
    case "waves":
      return <WaveChart series={series} fit={fit} className={className} />;
    case "iso":
      return <PillBars series={series} className={className} showLabels={false} height={fit?.h ?? 110} wide={!!fit} />;
    case "cubes":
      return <PillBars series={series} className={className} showLabels={false} height={fit?.h ?? 110} wide={!!fit} />;
    case "orbit":
      return <OrbitRings series={series} className={cn("mx-auto max-w-[150px]", className)} />;
    case "dial": {
      const total = series.reduce((s, x) => s + Math.max(0, x.value), 0);
      return <SlitDial value={series[0]?.value ?? 0} max={Math.max(1, total)} className={className} />;
    }
    case "lanes":
      return <SlitLanes series={series} className={className} />;
    case "ring":
      return <SlitRing series={series} size={124} segments={44} className={cn("mx-auto", className)} />;
    case "steps":
      return <StepBars series={series} fit={fit} className={className} />;
  }
}

/* ───────────────────────── Pill columns ───────────────────────── */

/**
 * One column of stacked pills per series (a pill histogram): reads like a pipeline from left
 * to right. Filled pills scale to the largest value; a non-zero value always shows one pill.
 */
export function PillColumns({
  series,
  rows = 8,
  className,
}: {
  series: VizSeries[];
  rows?: number;
  className?: string;
}) {
  const items = series.length ? series : [{ label: "", value: 0 }];
  const max = Math.max(1, ...items.map((s) => Math.max(0, s.value)));
  const n = items.length;
  const W = 320;
  const gap = n > 8 ? 6 : 10;
  const cw = (W - gap * (n - 1)) / n;
  const ph = 6;
  const pg = 4;
  const H = rows * (ph + pg) - pg;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn("block h-auto w-full", className)} aria-hidden>
      {items.map((s, i) => {
        const v = Math.max(0, s.value);
        const filled = v > 0 ? Math.max(1, Math.round((v / max) * rows)) : 0;
        const x = i * (cw + gap);
        const color = sc(s, i, n);
        return (
          <g key={i}>
            {Array.from({ length: rows }).map((_, k) => {
              const on = k < filled;
              const y = H - (k + 1) * (ph + pg) + pg;
              return (
                <rect
                  key={k}
                  x={x}
                  y={y}
                  width={cw}
                  height={ph}
                  rx={ph / 2}
                  fill={on ? color : TRACK}
                  opacity={on ? 0.6 + (0.4 * (k + 1)) / Math.max(1, filled) : 1}
                  className={on ? "viz-pop" : undefined}
                  style={on ? seq(k + i, rows + n, 800) : undefined}
                />
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/* ───────────────────────── Stacked slit bar ───────────────────────── */

/**
 * One row of slits split by share (done / waiting / open…), shaded strong → light or
 * using each series' own colour. Empty totals draw the track only.
 */
export function SlitStack({
  series,
  segments = 32,
  height = 12,
  className,
  label,
}: {
  series: VizSeries[];
  segments?: number;
  height?: number;
  className?: string;
  label?: string;
}) {
  const total = series.reduce((s, x) => s + Math.max(0, x.value), 0);
  const colors: (string | null)[] = Array.from({ length: segments }, () => null);
  if (total > 0) {
    let at = 0;
    series.forEach((s, si) => {
      const v = Math.max(0, s.value);
      // Any non-zero share keeps at least one slit so small counts stay visible.
      const n = v > 0 ? Math.max(1, Math.round((v / total) * segments)) : 0;
      for (let k = 0; k < n && at < segments; k++) colors[at++] = sc(s, si, series.length);
    });
  }
  return (
    <div
      className={cn("flex w-full items-stretch gap-[3px]", className)}
      style={{ height }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {colors.map((c, i) => (
        <span key={i} className={cn("min-w-0 flex-1 rounded-full transition-colors duration-500", c && "viz-seg-b")} style={{ background: c ?? TRACK, ...(c ? seq(i, segments, 700) : null) }} />
      ))}
    </div>
  );
}

/* ───────────────────────── Stat tile with a mini chart ───────────────────────── */

/**
 * Inner stat block for section cards (radar, site visits, deployments…): quiet label,
 * display numeral, optional chart beside or under it. Sits on the card's soft inner tone,
 * so it reads in light and dark mode alike.
 */
export function VizStat({
  label,
  value,
  sub,
  chart,
  chartSide = false,
  negative = false,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  chart?: React.ReactNode;
  /** Chart to the right of the figure (rings) instead of under it (bars, dots). */
  chartSide?: boolean;
  negative?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex h-full min-w-0 flex-col gap-2 rounded-[var(--r-inner)] bg-secondary/60 p-3", className)}>
      <div className={cn("flex min-w-0 items-center justify-between gap-3", !chartSide && "items-start")}>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span
              aria-hidden
              className="h-1.5 w-1.5 shrink-0 rotate-45 rounded-[2px]"
              style={{ background: negative ? NEGATIVE : PAGE }}
            />
            <span className="truncate">{label}</span>
          </div>
          <div className="display-num mt-1 whitespace-nowrap text-[24px] leading-none tabular-nums text-foreground">{rollIfPlain(value)}</div>
          {sub && <div className="mt-1 truncate text-[11px] text-muted-foreground">{sub}</div>}
        </div>
        {chartSide && chart}
      </div>
      {!chartSide && chart && <div className="mt-auto">{chart}</div>}
    </div>
  );
}
