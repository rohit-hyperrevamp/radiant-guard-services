import { TRIP_KINDS, type TripKind } from "@/lib/transport";
import { cn } from "@/lib/utils";

export type JobKind = TripKind | "day";
const DAY = { value: "day", label: "Whole day", hint: "No fixed place" } as const;

/** Drop only, round trip or (when giving a car) the whole day: one tap, said in words. */
export function TripKindPicker({ value, onChange, withDay = false }: { value: JobKind | ""; onChange: (v: JobKind) => void; withDay?: boolean }) {
  const options = withDay ? [...TRIP_KINDS, DAY] : TRIP_KINDS;
  return (
    <div role="group" aria-label="What is the job" className={cn("grid gap-2", withDay ? "grid-cols-3" : "grid-cols-2")}>
      {options.map((k) => (
        <button key={k.value} type="button" aria-pressed={value === k.value} onClick={() => onChange(k.value)}
          className={cn("min-h-[60px] min-w-0 rounded-2xl border px-2 py-2 text-center transition-colors", value === k.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-muted/40 hover:bg-muted")}>
          <span className="block text-sm font-medium">{k.label}</span>
          <span className={cn("block text-[11px] leading-tight", value === k.value ? "opacity-85" : "text-muted-foreground")}>{k.hint}</span>
        </button>
      ))}
    </div>
  );
}
