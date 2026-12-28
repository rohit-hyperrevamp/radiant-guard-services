import { useState } from "react";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { DutyScreen, useMyDuties } from "@/components/duty/my-duties";
import { useDutyLanguage } from "@/lib/duty-language";
import { cn } from "@/lib/utils";
import { dutyDatesLabel, dutyLength, dutyTimeLabel, todayIST, type DutyRow } from "@/lib/duty-assignments";

/** Employee home: upcoming duties (waiting and accepted), each opening the full duty screen again. */
export function MyDutiesCard() {
  const { lang, t } = useDutyLanguage();
  const q = useMyDuties();
  const [open, setOpen] = useState<DutyRow | null>(null);
  const today = todayIST();
  const rows = (q.data ?? []).filter((d) => d.end_date >= today);
  if (!rows.length) return null;
  return (
    <div className="rounded-[var(--r-card)] bg-card p-4 shadow-sm ring-1 ring-border/50 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> {t("myDuties")}</h2>
      <ul className="mt-2 divide-y">
        {rows.map((d) => {
          const now = d.duty_date <= today && d.end_date >= today;
          return (
            <li key={d.id}>
              <button type="button" onClick={() => setOpen(d)} className="flex w-full items-center gap-3 py-3 text-left">
                <span className={cn("flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl text-[11px] font-semibold leading-tight",
                  now ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground")}>
                  <span className="text-base leading-none">{new Date(`${d.duty_date}T00:00:00`).getDate()}</span>
                  {new Date(`${d.duty_date}T00:00:00`).toLocaleDateString(`${lang}-IN`, { month: "short" })}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{d.unit_code} {d.unit_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {dutyDatesLabel(d.duty_date, d.end_date, lang)} · {dutyTimeLabel(d.start_time)} · {`${d.is_ot ? `${t("otDuty")} ` : ""}${t("hoursShort", { hours: dutyLength(d) })}`}{d.role ? ` · ${d.role}` : ""}
                  </span>
                </span>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                  d.status === "pending" ? "bg-amber-500/15 text-amber-600 dark:text-amber-300" : now ? "bg-primary/15 text-primary" : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300")}>
                  {t(d.status === "pending" ? "answer" : now ? "today" : "accepted")}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
      {open && <DutyScreen duty={open} mode="view" onClose={() => setOpen(null)} />}
    </div>
  );
}
