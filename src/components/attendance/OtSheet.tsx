import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { otDuties, otHours, otHoursText, parseOtHours, type OtUnit } from "@/lib/attendance-ot";
import { useDutyLanguage } from "@/lib/duty-language";

const HOURS = [1, 2, 3, 4, 4.5, 6, 8, 12];

/**
 * The one place to give extra duty on a phone: common hours, any hours typed, or half / 1 / 2 duties. One tap
 * saves and closes. What is saved comes from `otDuties` (the person's own duty length), as on the computer sheet.
 */
export function OtSheet(p: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Person's name, or "3 people". */
  who: string;
  /** Duty length of the (first) person. */
  shift: number;
  /** OT saved now, in duties (0 = none). */
  current: number;
  onApply: (amount: number, unit: OtUnit) => void;
}) {
  const { t } = useDutyLanguage();
  const [typed, setTyped] = useState("");
  useEffect(() => { if (p.open) setTyped(""); }, [p.open]);
  const hours = parseOtHours(typed);
  const is = (duties: number) => p.current > 0 && Math.abs(p.current - duties) < 1e-4;
  const duties = [
    { d: 0.5, label: t("attHalfDuty") },
    { d: 1, label: t("attOneDuty") },
    { d: 2, label: t("attTwoDuties") },
  ];
  const pick = (on: boolean) => cn("rounded-2xl border transition-colors disabled:opacity-50", on ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card active:bg-muted");
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="max-w-sm" data-ot-sheet onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t("attOtTitle")}</DialogTitle>
          <DialogDescription className="sr-only">{t("attOtTitle")}</DialogDescription>
          <p className="truncate text-left text-base text-muted-foreground">{p.who}{p.current > 0 ? ` · ${otHoursText(otHours(p.current, p.shift))}` : ""}</p>
        </DialogHeader>
        <div>
          <div className="grid grid-cols-4 gap-2">
            {HOURS.map((h) => {
              const on = is(otDuties(h, "hours", p.shift));
              return (
                <button key={h} type="button" data-no-pill aria-pressed={on} onClick={() => p.onApply(h, "hours")} className={cn(pick(on), "h-14 text-lg font-semibold")}>
                  {h} h
                </button>
              );
            })}
          </div>
        </div>
        <form data-no-dirty className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (hours) p.onApply(hours, "hours"); }}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} inputMode="decimal" placeholder={t("attTypeHours")} aria-label={t("attTypeHours")} className="h-12 min-w-0 flex-1 text-base" />
          <Button type="submit" data-no-confirm="true" className="h-12 shrink-0 rounded-full px-5" disabled={!hours}><Check className="h-4 w-4" /> {t("attSave")}</Button>
        </form>
        <div className="grid grid-cols-3 gap-2">
          {duties.map((x) => (
            <button key={x.d} type="button" data-no-pill aria-pressed={is(x.d)} onClick={() => p.onApply(x.d, "duties")} className={cn(pick(is(x.d)), "min-h-12 px-1 py-1.5 text-sm font-semibold leading-tight")}>
              {x.label}
              <span className="mt-0.5 block text-xs font-normal opacity-75">{otHoursText(x.d * p.shift)}</span>
            </button>
          ))}
        </div>
        {p.current > 0 ? (
          <Button type="button" variant="outline" data-no-confirm="true" className="h-12 w-full rounded-full text-destructive" onClick={() => p.onApply(0, "hours")}>{t("attNoOt")}</Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
