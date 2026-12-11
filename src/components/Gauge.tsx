import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Dashboard dials. Pure SVG, theme-aware (colours come from CSS variables, so they stay
 * readable in light and dark mode). Use for ratios that have a natural 0–100% range:
 * attendance today, stock health, compliance score, closure rate, fleet documents valid…
 *
 *   <SpeedGauge value={92} max={100} label="Present today" caption="22 of 24" tone="brand" />
 *   <RingDial value={0.64} label="Invoiced" />
 */
export type GaugeTone = "brand" | "good" | "warn" | "bad" | "ink" | "auto";

const TONE_VAR: Record<Exclude<GaugeTone, "auto">, string> = {
  brand: "var(--accent)",
  good: "oklch(0.68 0.15 155)",
  warn: "oklch(0.76 0.15 75)",
  bad: "oklch(0.64 0.2 25)",
  ink: "var(--foreground)",
};

/** "auto": red below 50%, amber below 80%, green from 80% (higher is better). */
export function toneFor(ratio: number, tone: GaugeTone, invert = false): string {
  if (tone !== "auto") return TONE_VAR[tone];
  const r = invert ? 1 - ratio : ratio;
  return r >= 0.8 ? TONE_VAR.good : r >= 0.5 ? TONE_VAR.warn : TONE_VAR.bad;
}

function clamp01(n: number) {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

function arc(cx: number, cy: number, r: number, from: number, to: number) {
  const s = polar(cx, cy, r, to);
  const e = polar(cx, cy, r, from);
  const large = to - from <= 180 ? 0 : 1;
  return `M ${s.x} ${s.y} A ${r} ${r} 0 ${large} 0 ${e.x} ${e.y}`;
}

/** Semicircle speedometer with tick marks and a needle. */
export function SpeedGauge({
  value,
  max = 100,
  label,
  display,
  caption,
  tone = "brand",
  invert = false,
  className,
  size = 168,
  track = "var(--secondary)",
}: {
  value: number;
  max?: number;
  label?: React.ReactNode;
  /** Text in the middle (defaults to the percentage). */
  display?: React.ReactNode;
  caption?: React.ReactNode;
  tone?: GaugeTone;
  /** For "auto" tone when lower is better (e.g. overdue share). */
  invert?: boolean;
  className?: string;
  /** Pixel width; the SVG scales down inside narrow parents (max-width: 100%). */
  size?: number;
  /** Track colour (override on dark hero cards). */
  track?: string;
}) {
  const ratio = clamp01(max ? value / max : 0);
  const color = toneFor(ratio, tone, invert);
  const W = 200;
  const H = 116;
  const cx = 100;
  const cy = 104;
  const r = 82;
  const start = -90;
  const end = 90;
  const at = start + (end - start) * ratio;
  const needle = polar(cx, cy, r - 18, at);
  const ticks = Array.from({ length: 11 }, (_, i) => start + ((end - start) * i) / 10);
  return (
    <div className={cn("flex min-w-0 flex-col items-center", className)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={size} height={(size * H) / W} className="h-auto max-w-full" role="img" aria-label={typeof label === "string" ? `${label}: ${Math.round(ratio * 100)}%` : undefined}>
        <path d={arc(cx, cy, r, start, end)} fill="none" stroke={track} strokeWidth={14} strokeLinecap="round" />
        {ratio > 0 && <path d={arc(cx, cy, r, start, Math.max(start + 0.5, at))} fill="none" stroke={color} strokeWidth={14} strokeLinecap="round" />}
        {ticks.map((t, i) => {
          const a = polar(cx, cy, r - 14, t);
          const b = polar(cx, cy, r - (i % 5 === 0 ? 24 : 19), t);
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--muted-foreground)" strokeOpacity={0.45} strokeWidth={i % 5 === 0 ? 2 : 1.2} strokeLinecap="round" />;
        })}
        <line x1={cx} y1={cy} x2={needle.x} y2={needle.y} stroke="var(--foreground)" strokeWidth={3} strokeLinecap="round" style={{ transition: "all .6s cubic-bezier(.2,.8,.2,1)" }} />
        <circle cx={cx} cy={cy} r={7} fill="var(--card)" stroke="var(--foreground)" strokeWidth={3} />
      </svg>
      <div className="mt-2 text-center">
        <div className="font-display text-[26px] font-medium leading-none tabular-nums text-foreground">{display ?? `${Math.round(ratio * 100)}%`}</div>
        {label && <div className="mt-1.5 text-[13px] font-medium text-foreground">{label}</div>}
        {caption && <div className="mt-0.5 text-[12px] text-muted-foreground">{caption}</div>}
      </div>
    </div>
  );
}

/** Full ring dial with the value in the centre — compact, fits inside tiles. */
export function RingDial({
  value,
  max = 1,
  label,
  display,
  tone = "brand",
  invert = false,
  size = 76,
  thickness = 9,
  className,
  track = "var(--secondary)",
  valueClassName,
}: {
  value: number;
  max?: number;
  label?: React.ReactNode;
  display?: React.ReactNode;
  tone?: GaugeTone;
  invert?: boolean;
  size?: number;
  thickness?: number;
  className?: string;
  /** Track colour (override on dark hero cards). */
  track?: string;
  /** Classes for the centre value (size/colour). */
  valueClassName?: string;
}) {
  const ratio = clamp01(max ? value / max : 0);
  const color = toneFor(ratio, tone, invert);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={cn("inline-flex min-w-0 flex-col items-center gap-1.5", className)}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90" aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={thickness} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={thickness}
            strokeLinecap="round"
            strokeDasharray={`${c * ratio} ${c}`}
            style={{ transition: "stroke-dasharray .6s cubic-bezier(.2,.8,.2,1)" }}
          />
        </svg>
        <span className={cn("absolute inset-0 grid place-items-center font-display text-[15px] font-medium tabular-nums text-foreground", valueClassName)}>
          {display ?? `${Math.round(ratio * 100)}%`}
        </span>
      </div>
      {label && <span className="max-w-full truncate text-[12px] text-muted-foreground">{label}</span>}
    </div>
  );
}

/**
 * Subtle geometric detail for a card corner: two concentric rings and a tilted rounded
 * square, drawn in the current text colour at low opacity so it works on light, dark and
 * hero (ink / brand) surfaces. Put it inside a `relative overflow-hidden` card.
 */
export function CardGeometry({ className, tone = "muted" }: { className?: string; tone?: "muted" | "light" }) {
  const c = tone === "light" ? "border-white/15" : "border-foreground/[0.07]";
  const f = tone === "light" ? "from-white/20 to-white/[0.02]" : "from-accent/10 to-transparent";
  return (
    <span aria-hidden className={cn("pointer-events-none absolute -right-10 -top-10 h-40 w-40", className)}>
      <span className={cn("absolute inset-0 rounded-full border", c)} />
      <span className={cn("absolute inset-6 rounded-full border", c)} />
      <span className={cn("absolute bottom-2 left-2 h-12 w-12 rotate-12 rounded-[14px] bg-gradient-to-br", f)} />
    </span>
  );
}
