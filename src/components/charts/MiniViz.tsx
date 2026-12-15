import { cn } from "@/lib/utils";

/**
 * Compact reference-style visuals for KPI tiles (design system v4).
 * Every mark is proportional to real counts passed in; nothing is decorative data.
 */
export type MiniTone = "ink" | "navy" | "blue" | "sky" | "red" | "amber" | "green" | "empty";
const TONE: Record<MiniTone, string> = {
  ink: "bg-chart-3",
  navy: "bg-accent-secondary",
  blue: "bg-accent",
  sky: "bg-sky",
  red: "bg-destructive",
  amber: "bg-warning",
  green: "bg-success",
  empty: "bg-secondary",
};

/** Striped capsule split into segments (status mix). */
export function MiniSegBar({ parts, className }: { parts: Array<{ value: number; tone: MiniTone; label: string }>; className?: string }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return (
    <div className={cn("flex h-2.5 w-full gap-[3px] overflow-hidden rounded-full bg-secondary", className)} role="img"
      aria-label={parts.map((p) => `${p.label} ${p.value}`).join(", ")}>
      {total > 0 &&
        parts.map((p, i) =>
          p.value > 0 ? (
            <span key={i} className={cn("stripes h-full rounded-full", TONE[p.tone])} style={{ width: `${(p.value / total) * 100}%` }} />
          ) : null,
        )}
    </div>
  );
}

/** Dot matrix: `filled` of `total`, drawn as rows × cols fixed-size dots (alternating solid/striped like the reference). */
export function MiniDotMatrix({
  filled,
  total,
  cols = 10,
  rows = 2,
  size = 9,
  tone = "blue",
  className,
  label,
}: {
  filled: number;
  total: number;
  cols?: number;
  rows?: number;
  /** Dot diameter in px. */
  size?: number;
  tone?: MiniTone;
  className?: string;
  label: string;
}) {
  const n = cols * rows;
  const on = total > 0 ? Math.min(n, Math.max(filled > 0 ? 1 : 0, Math.round((filled / total) * n))) : 0;
  // Dots scale with the card: columns share the width, each dot capped at `size`,
  // so a narrow tile never pushes the matrix past its edge.
  return (
    <div
      className={cn("grid w-full min-w-0 gap-[4px]", className)}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, ${size}px))`, justifyContent: "space-between" }}
      role="img"
      aria-label={label}
    >
      {Array.from({ length: n }).map((_, i) => (
        <span
          key={i}
          style={{ maxWidth: size }}
          className={cn("aspect-square w-full rounded-full", i < on ? cn(TONE[tone], i % 2 === 1 && "stripes") : TONE.empty)}
        />
      ))}
    </div>
  );
}
