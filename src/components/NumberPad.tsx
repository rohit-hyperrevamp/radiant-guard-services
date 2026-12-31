import { useEffect, useState } from "react";
import { Delete } from "lucide-react";

/**
 * Number buttons on the page itself, for Android phones whose keyboard opens but types nothing (phone app 1.8 and
 * older with some Samsung and realme keyboards). They never use the phone's keyboard, so they work on every phone.
 */
export function NumberPad({ value, max, onChange, disabled }: { value: string; max: number; onChange: (next: string) => void; disabled?: boolean }) {
  const [android, setAndroid] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => setAndroid(/Android/i.test(navigator.userAgent)), []);
  if (!android) return null;
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          (document.activeElement as HTMLElement | null)?.blur();
          setOpen(true);
        }}
        className="mt-1 min-h-11 text-left text-[13px] font-semibold text-brand"
      >
        Keyboard not typing? Use number buttons
      </button>
    );
  }
  const key = "grid h-12 place-items-center rounded-2xl bg-muted text-xl font-semibold tabular-nums text-foreground active:bg-brand/15 disabled:opacity-50";
  const add = (d: string) => value.length < max && onChange(value + d);
  return (
    <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Number buttons">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
        <button key={d} type="button" disabled={disabled} className={key} onClick={() => add(d)}>{d}</button>
      ))}
      <span />
      <button type="button" disabled={disabled} className={key} onClick={() => add("0")}>0</button>
      <button type="button" disabled={disabled} className={key} aria-label="Delete last digit" onClick={() => onChange(value.slice(0, -1))}>
        <Delete className="h-5 w-5" />
      </button>
    </div>
  );
}
