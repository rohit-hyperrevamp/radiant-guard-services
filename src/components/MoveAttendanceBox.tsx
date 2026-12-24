import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmployeePicker } from "@/components/EmployeePicker";

/**
 * Give a row's saved attendance to another employee; the days themselves do not change.
 * One box for the name-mismatch "!" and the pencil on a muster line.
 */
export function MoveAttendanceBox({
  label,
  onMove,
  onCancel,
  onDone,
}: {
  label: string;
  onMove: (toCandidateId: string) => Promise<void>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <div className="text-xs font-medium">{label}</div>
      <EmployeePicker value={target} onChange={setTarget} placeholder="Search name or employee ID" activeOnly />
      <p className="text-[11px] text-muted-foreground">
        If this person's main duty is at another site, these days become OT here by themselves.
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!target || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onMove(target);
              onDone();
            } catch {
              // The reason was already shown; keep the box open so another person can be chosen.
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Changing…" : "Change employee"}
        </Button>
      </div>
    </div>
  );
}
