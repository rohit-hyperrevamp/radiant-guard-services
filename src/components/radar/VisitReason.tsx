import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** Pick or type why a visit is not done. `required` = a manager reads it. */
export function VisitReason({ choices, required, busy, submit, back, onSubmit, onBack }: {
  choices: string[]; required: boolean; busy: boolean; submit: string; back: string; onSubmit: (reason: string) => void; onBack: () => void;
}) {
  const [why, setWhy] = useState("");
  return (
    <div className="space-y-3 text-left">
      <div className="flex flex-wrap gap-2">
        {choices.map((c) => (
          <button key={c} type="button" aria-pressed={why === c} onClick={() => setWhy(c)}
            className={cn("min-h-11 rounded-full border px-4 text-sm font-medium", why === c ? "border-accent bg-accent text-white" : "border-border bg-card")}>{c}</button>
        ))}
      </div>
      <Textarea aria-label="Reason" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={required ? "Reason / कारण *" : "Reason / कारण (optional)"} className="text-base" />
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" className="h-12 rounded-full" disabled={busy} onClick={onBack}>{back}</Button>
        <Button type="button" variant="destructive" data-no-confirm="true" className="h-12 rounded-full" disabled={busy || (required && !why.trim())} onClick={() => onSubmit(why.trim())}>
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{submit}
        </Button>
      </div>
    </div>
  );
}
export const CANCEL_REASONS = ["Emergency", "Client not available", "Road or vehicle problem"];
