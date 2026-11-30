import { cn } from "@/lib/utils";

/**
 * Reference-style data bars (design system v4): rounded capsule track, diagonal
 * stripes on the fill, values labelled next to the bar. Colours come from tokens.
 */
export function StripedProgress({
  value,
  label,
  caption,
  className,
}: {
  /** 0–100; values above 100 render a full bar. */
  value: number | null;
  label: string;
  caption?: string;
  className?: string;
}) {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-foreground">{label}</span>
        <span className="display-num text-base text-foreground">{value == null ? "—" : `${Math.round(value)}%`}</span>
      </div>
      <div
        className="h-3.5 w-full overflow-hidden rounded-full bg-secondary"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value == null ? undefined : Math.round(pct)}
      >
        <div className="stripes h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />
      </div>
      {caption && <p className="text-xs text-muted-foreground">{caption}</p>}
    </div>
  );
}

export type SplitPart = { label: string; value: number; tone: "ink" | "navy" | "blue" | "sky" | "green" | "red" };
const TONE: Record<SplitPart["tone"], string> = {
  ink: "bg-chart-3",
  navy: "bg-accent-secondary",
  blue: "bg-accent",
  sky: "bg-sky",
  green: "bg-success",
  red: "bg-destructive",
};

/** One capsule split into striped segments with a legend (reference: Income Sources / Gross Volume bars). */
export function StripedSplitBar({
  parts,
  format,
  className,
}: {
  parts: SplitPart[];
  format: (n: number) => string;
  className?: string;
}) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex h-3.5 w-full gap-1 overflow-hidden rounded-full bg-secondary">
        {total > 0 &&
          parts.map((p) =>
            p.value > 0 ? (
              <div
                key={p.label}
                className={cn("stripes h-full rounded-full", TONE[p.tone])}
                style={{ width: `${(p.value / total) * 100}%` }}
                title={`${p.label}: ${format(p.value)}`}
              />
            ) : null,
          )}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className={cn("h-2.5 w-2.5 rounded-full", TONE[p.tone])} aria-hidden />
            {p.label}
            <span className="font-medium text-foreground tabular-nums">
              {total > 0 ? `${Math.round((Math.max(0, p.value) / total) * 100)}%` : "—"}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
