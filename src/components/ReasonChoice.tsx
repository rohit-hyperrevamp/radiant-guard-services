import { useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Ready answers plus "Other" with a line to type. The value is the reason itself; empty = not answered. */
export function ReasonChoice({ label, choices, value, onChange }: { label: string; choices: string[]; value: string; onChange: (reason: string) => void }) {
  const [other, setOther] = useState(!!value && !choices.includes(value));
  const chip = (on: boolean) => cn("min-h-11 rounded-full border px-4 text-sm font-medium", on ? "border-accent bg-accent text-white" : "border-border bg-card");
  return (
    <div className="grid gap-2" role="group" aria-label={label}>
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-2">
        {choices.map((c) => <button key={c} type="button" data-no-confirm="true" aria-pressed={!other && value === c} className={chip(!other && value === c)} onClick={() => { setOther(false); onChange(c); }}>{c}</button>)}
        <button type="button" data-no-confirm="true" aria-pressed={other} className={chip(other)} onClick={() => { if (!other) { setOther(true); onChange(""); } }}>Other</button>
      </div>
      {other && <Input autoFocus aria-label="Other reason" placeholder="Type the reason" maxLength={200} value={value} onChange={(e) => onChange(e.target.value)} className="h-11" />}
    </div>
  );
}
