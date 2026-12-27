import { cn } from "@/lib/utils";
import { MAP_KIND_LABEL, type MapPersonKind } from "@/lib/map-people";

export type MapKindChoice = "all" | MapPersonKind;

/**
 * On-map filter chips (bottom-left of a map): Everyone / Field officers / Guards (/ Drivers),
 * each with its marker colour and live count. Place inside a `relative` map wrapper.
 */
export function MapKindFilter({
  value,
  onChange,
  counts,
  kinds = ["field_officer", "guard"],
  className,
}: {
  value: MapKindChoice;
  onChange: (v: MapKindChoice) => void;
  counts: Partial<Record<MapPersonKind, number>>;
  kinds?: MapPersonKind[];
  className?: string;
}) {
  const total = kinds.reduce((t, k) => t + (counts[k] ?? 0), 0);
  const opts: MapKindChoice[] = ["all", ...kinds];
  return (
    <div
      role="radiogroup"
      aria-label="Show on map"
      className={cn(
        "pointer-events-auto inline-flex flex-wrap gap-1 rounded-full bg-card/90 p-1 shadow-[0_4px_16px_-6px_rgb(0_0_0/.3)] backdrop-blur",
        className,
      )}
    >
      {opts.map((k) => {
        const on = value === k;
        const n = k === "all" ? total : (counts[k] ?? 0);
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(k)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors",
              on ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {k !== "all" && <span className={cn("rmap-legend-dot", `rmap-legend-${k}`)} aria-hidden />}
            {k === "all" ? "Everyone" : k === "staff" ? MAP_KIND_LABEL[k] : `${MAP_KIND_LABEL[k]}s`}
            <span className={cn("tabular-nums", on ? "opacity-70" : "opacity-60")}>{n}</span>
          </button>
        );
      })}
    </div>
  );
}
