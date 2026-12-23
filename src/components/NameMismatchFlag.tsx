import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { EmployeePicker } from "@/components/EmployeePicker";

export type NameMismatchInfo = {
  id: string;
  sheet_name: string;
  sheet_code: string | null;
  system_name: string | null;
  system_code: string | null;
};

/**
 * The "!" on a muster row whose attendance-sheet name (or ID) is not the name of the
 * Radiant employee who owns the ID. The days were saved to the Radiant employee;
 * a person confirms it here.
 */
export function NameMismatchFlag({
  info,
  canClear,
  onClear,
  onMove,
}: {
  info: NameMismatchInfo;
  canClear: boolean;
  onClear: (id: string) => Promise<void>;
  /** Move every day of this row to another employee (owner 23-Dec); omit when the sheet is locked. */
  onMove?: (toCandidateId: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState("");
  const [open, setOpen] = useState(false);
  const idDiffers =
    !!info.sheet_code &&
    !!info.system_code &&
    info.sheet_code.replace(/\D/g, "") !== info.system_code.replace(/\D/g, "");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Name does not match the attendance sheet"
          title="Name does not match the attendance sheet — click to see"
          data-name-mismatch="true"
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[12px] font-bold leading-none text-white shadow-sm hover:bg-amber-600 print:hidden"
        >
          !
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3 text-sm">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="font-semibold">
            {idDiffers
              ? "The ID on the attendance sheet is different"
              : "Name doesn't match the attendance sheet"}
          </div>
        </div>
        <dl className="grid grid-cols-[7.5rem_1fr] gap-x-2 gap-y-1 text-xs">
          <dt className="text-muted-foreground">In Radiant</dt>
          <dd className="font-medium">
            {info.system_name || "—"}
            {info.system_code ? (
              <span className="text-muted-foreground"> · {info.system_code}</span>
            ) : null}
          </dd>
          <dt className="text-muted-foreground">On the sheet</dt>
          <dd className="font-medium">
            {info.sheet_name || "—"}
            {info.sheet_code ? (
              <span className="text-muted-foreground"> · {info.sheet_code}</span>
            ) : null}
          </dd>
        </dl>
        <p className="text-xs text-muted-foreground">
          {idDiffers
            ? "The name on the sheet matched this employee, but the sheet shows another ID. The days were saved here — check the sheet."
            : "The days were saved to the Radiant employee who owns this ID. Check the sheet: if it is the same person, clear the mark; if not, move the days to the right employee."}
        </p>
        {canClear && onMove ? (
          moving ? (
            <div className="space-y-2 rounded-md border border-border p-2">
              <div className="text-xs font-medium">
                Move this row's attendance to{info.sheet_name ? ` (sheet says "${info.sheet_name}")` : ""}:
              </div>
              <EmployeePicker value={target} onChange={setTarget} placeholder="Search name or employee ID" activeOnly />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => { setMoving(false); setTarget(""); }}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!target || busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onMove(target);
                      setOpen(false);
                      setMoving(false);
                      setTarget("");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy ? "Moving…" : "Move attendance"}
                </Button>
              </div>
            </div>
          ) : null
        ) : null}
        {canClear && !moving ? (
          <div className="flex flex-wrap justify-end gap-2">
            {onMove ? (
              <Button size="sm" variant="outline" onClick={() => setMoving(true)}>
                Change employee
              </Button>
            ) : null}
            {!onMove ? (
              <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
                Check later
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onClear(info.id);
                  setOpen(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Same person — clear
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
