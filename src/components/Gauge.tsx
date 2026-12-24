import * as React from "react";
import { cn } from "@/lib/utils";
import { SlitDial, SlitRing } from "@/components/viz/Viz";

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

/**
 * Half dial built from slits (the segmented "Profit Margin" look) — no needle, no ticks.
 * Kept under the old name so every dashboard picked the new style up at once.
 */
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
  track,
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
  /** Pixel width; scales down inside narrow parents. */
  size?: number;
  /** Unfilled slit colour (override on dark hero cards). */
  track?: string;
}) {
  const ratio = clamp01(max ? value / max : 0);
  const color = tone === "brand" ? "var(--page, var(--accent))" : toneFor(ratio, tone, invert);
  return (
    <div className={cn("flex min-w-0 flex-col items-center", className)} style={{ width: "100%", maxWidth: size * 1.25 }}>
      <SlitDial value={ratio} max={1} color={color} track={track} label={typeof label === "string" ? label : undefined}>
        <div className="font-display text-[24px] font-medium leading-none tabular-nums text-foreground">{display ?? `${Math.round(ratio * 100)}%`}</div>
      </SlitDial>
      {(label || caption) && (
        <div className="mt-2 text-center">
          {label && <div className="text-[13px] font-medium text-foreground">{label}</div>}
          {caption && <div className="mt-0.5 text-[12px] text-muted-foreground">{caption}</div>}
        </div>
      )}
    </div>
  );
}

/** Full ring dial built from slits, value in the centre — compact, fits inside tiles. */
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
  track,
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
  /** Unfilled slit colour (override on dark hero cards). */
  track?: string;
  /** Classes for the centre value (size/colour). */
  valueClassName?: string;
}) {
  const ratio = clamp01(max ? value / max : 0);
  const color = tone === "brand" ? "var(--page, var(--accent))" : toneFor(ratio, tone, invert);
  const segments = size >= 100 ? 40 : size >= 64 ? 30 : 22;
  return (
    <div className={cn("inline-flex min-w-0 flex-col items-center gap-1.5", className)}>
      <SlitRing value={ratio} max={1} size={size} thickness={thickness * 1.15} segments={segments} color={color} track={track}>
        <span className={cn("font-display text-[15px] font-medium tabular-nums text-foreground", valueClassName)}>
          {display ?? `${Math.round(ratio * 100)}%`}
        </span>
      </SlitRing>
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
      <span className={cn("absolute bottom-2 left-2 h-12 w-12 rotate-12 rounded-[var(--r-inner)] bg-gradient-to-br", f)} />
    </span>
  );
}
