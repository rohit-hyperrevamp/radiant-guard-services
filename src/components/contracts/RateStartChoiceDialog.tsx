import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { RoleChangeWhen, RoleRateChange } from "@/lib/contract-role-change";

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/** Bills are already made with the rate being changed: from the next invoice, or the existing bills too? */
export function RateStartChoiceDialog({ changes, nameOf, onChoose, onClose }: {
  changes: RoleRateChange[]; nameOf: (designationId: string) => string; onChoose: (w: RoleChangeWhen) => void; onClose: () => void;
}) {
  const nextFrom = [...new Set(changes.map((c) => day(c.effect.first_open)))].join(", ");
  const bills = [...new Map(changes.flatMap((c) => c.effect.invoices).map((i) => [`${i.start}${i.end}`, i])).values()].sort((a, b) => a.start.localeCompare(b.start));
  const drafted = changes.find((c) => c.effect.draft_open);
  const later = changes.find((c) => c.effect.next_rate);
  const noNext = drafted ? `${nameOf(drafted.designationId)} already has a revised rate in preparation. Finish or discard it first.`
    : later ? `${nameOf(later.designationId)} already has a new rate starting ${day(later.effect.next_rate)}. Change that rate in its list below the designation.` : null;
  const noAll = changes.some((c) => c.effect.rate_from && ("payroll_day_base_id" in c.patch || "billing_day_base_id" in c.patch))
    ? "Payroll days / billing days cannot change for a month that is already billed or paid." : null;
  const [when, setWhen] = useState<RoleChangeWhen | null>(noNext ? null : "next");
  const options: { key: RoleChangeWhen; title: string; text: string; blocked: string | null }[] = [
    { key: "next", title: `Only from the next invoice (${nextFrom})`, text: "Invoices and payroll already made stay exactly as they are.", blocked: noNext },
    {
      key: "current", title: "The existing invoices too", blocked: noAll,
      text: `${bills.length ? `Changes the amounts of ${bills.length} invoice${bills.length === 1 ? "" : "s"} already generated: ${bills.map((b) => `${day(b.start)} – ${day(b.end)}`).join("; ")}. A printed invoice must be generated again.` : "Changes months whose payroll is already done."} Salaries already paid do not change.`,
    },
  ];
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{bills.length ? "Invoices are already made with this rate" : "Payroll is already done with this rate"}</DialogTitle>
          <DialogDescription>You changed {changes.map((c) => nameOf(c.designationId)).join(", ")}. From when should the change apply?</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {options.map((o) => (
            <button key={o.key} type="button" disabled={!!o.blocked} aria-pressed={when === o.key} onClick={() => setWhen(o.key)}
              className={cn("block w-full whitespace-normal rounded-2xl border border-border p-4 text-left text-sm disabled:opacity-60", when === o.key && "bg-primary/5 outline outline-2 outline-primary")}>
              <span className="block font-medium text-foreground">{o.title}</span>
              <span className="mt-1 block text-muted-foreground">{o.blocked ?? o.text}</span>
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Go back</Button>
          <Button data-no-confirm disabled={!when} onClick={() => when && onChoose(when)}>Save changes</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
