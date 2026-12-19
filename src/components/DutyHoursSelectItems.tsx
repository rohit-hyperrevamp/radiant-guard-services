import { SelectItem } from "@/components/ui/select";
import { useDutyHoursOptions } from "@/lib/duty-hours";

/** Shift-length options from Control Center → Duty Types (plus 8 / 12 and the saved value). */
export function DutyHoursSelectItems({ current, unit = " hours" }: { current?: unknown; unit?: string }) {
  const options = useDutyHoursOptions(current);
  return (
    <>
      {options.map((h) => (
        <SelectItem key={h} value={String(h)}>
          {h}
          {unit}
        </SelectItem>
      ))}
    </>
  );
}
