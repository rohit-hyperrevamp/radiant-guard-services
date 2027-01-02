import { attendancePositionStatus } from "@/lib/attendance-position";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { formatDistance } from "@/lib/self-attendance";
import type { SelfPunchController } from "@/lib/use-self-punch";
import { useDutyLanguage } from "@/lib/duty-language";
import { cn } from "@/lib/utils";

/** "Where are you starting duty?" — shown when a person is mapped to more than one site. */
export function SelfPunchUnitPicker({ picker }: { picker: SelfPunchController["picker"] }) {
  const { t } = useDutyLanguage();
  const { open, onClose } = picker;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!picker.open) return null;
  const radii = new Set(picker.nearby.map((n) => n.unit.radiusM ?? picker.proximityThresholdM));
  return (
    <div className="modal-scrim fixed inset-0 z-[120] flex items-end justify-center p-3 sm:items-center" onClick={picker.onClose}>
      <div
        role="dialog"
        data-state="open"
        aria-modal="true"
        aria-label={t("selectUnit")}
        className="w-full max-w-md rounded-2xl border border-border/60 bg-card p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted-foreground">{t("selectUnit")}</div>
        <h4 className="mt-0.5 font-display text-base font-bold text-foreground">{t("whereStarting")}</h4>
        <p className="mt-1 text-xs text-muted-foreground">{radii.size === 1 ? t("pickUnit", { metres: [...radii][0] }) : t("pickUnitNear")}</p>
        <div className="mt-3 space-y-2">
          {picker.nearby.map((n) => {
            const inRange = attendancePositionStatus(n.distance, picker.accuracy, n.unit.radiusM ?? picker.proximityThresholdM) === "within";
            return (
              <button
                key={n.unit.id}
                type="button"
                disabled={picker.busy}
                onClick={() => picker.onPick(n.unit.id)}
                className={cn(
                  "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-medium text-foreground disabled:opacity-60",
                  inRange ? "border-primary/30 bg-primary/5 hover:bg-primary/10" : "border-border/60 bg-background/60 hover:bg-muted/60",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block line-clamp-2">{n.unit.name}</span>
                  <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    {n.unit.isPrimary ? t("primary") : t("extraDuty")}
                  </span>
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold",
                    inRange ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                  )}
                >
                  {n.distance < 0 ? t("setsLocation") : inRange ? formatDistance(n.distance) : t("distanceAway", { distance: formatDistance(n.distance) })}
                </span>
              </button>
            );
          })}
        </div>
        <Button variant="ghost" className="mt-3 h-9 w-full text-xs" onClick={picker.onClose} disabled={picker.busy}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
