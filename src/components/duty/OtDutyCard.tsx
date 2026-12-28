import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Loader2, LogIn, LogOut, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ConfirmProvider";
import { captureAttendanceSelfie } from "@/lib/attendance-selfie";
import { useDutyLanguage } from "@/lib/duty-language";
import { requireLocation } from "@/lib/location-prompt";
import { endOtDuty, fetchMyOtDuty, MY_OT_DUTY_KEY, otDutyStage, startOtDuty } from "@/lib/ot-duty";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { punchErrorMessage } from "@/lib/use-self-punch";
import { formatHoursMinutes, istTimeLabel } from "@/lib/workday";

/** The OT duty the officer assigned: where, when, how many hours, and its own Start / End. Hidden when there is none. */
export function OtDutyCard({ candidateId, name }: { candidateId: string | null; name?: string | null }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const { lang, t } = useDutyLanguage();
  const q = useQuery({ queryKey: MY_OT_DUTY_KEY, enabled: session && !!candidateId, queryFn: fetchMyOtDuty, refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  const d = q.data ?? null;
  const punch = useMutation({
    networkMode: "always",
    mutationFn: async (action: "in" | "out") => {
      if (!navigator.onLine) throw new Error(t("noInternet"));
      const geo = await requireLocation(action, false);
      if (geo === "cancel" || !geo) return;
      const place = `${d!.unit_code ?? ""} ${d!.unit_name ?? ""}`.trim();
      const ok = await confirmAction({
        title: t(action === "in" ? "otStartAsk" : "otEndAsk"),
        description: `${istTimeLabel(Date.now())} · ${place}`,
        confirmText: t(action === "in" ? "otStart" : "otEnd"),
        cancelText: t("notNow"),
      });
      if (!ok) return;
      const photo = d!.require_selfie ? (await captureAttendanceSelfie({ candidateId: candidateId!, name: name || "Employee", action, geo })).path : null;
      await (action === "in" ? startOtDuty : endOtDuty)(d!.id, geo, photo);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: MY_OT_DUTY_KEY });
      void qc.invalidateQueries({ queryKey: ["self-attendance-month", candidateId] });
      void qc.invalidateQueries({ queryKey: ["attendance-person-month"] });
    },
    onError: (e: unknown, action) =>
      void confirmAction({ title: t(action === "in" ? "couldNotStart" : "couldNotEnd"), description: punchErrorMessage(e) ?? t(action === "in" ? "startNotDone" : "endNotDone"), confirmText: t("gotIt"), hideCancel: true, tone: "warning" }),
  });
  if (!d) return null;
  const stage = otDutyStage(d, now);
  if (stage === "over") return null;
  const ran = d.in_at ? Math.max(0, (d.out_at ? Date.parse(d.out_at) : now) - Date.parse(d.in_at)) : 0;
  return (
    <section className="rounded-[var(--r-card)] border border-amber-500/40 bg-card p-4 shadow-sm sm:p-5" data-testid="ot-duty-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{t("otDuty")}</h2>
          <p className="mt-0.5 flex items-start gap-1 text-sm text-foreground"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><span className="min-w-0 break-words">{d.unit_code} {d.unit_name}</span></p>
          <p className="mt-0.5 flex items-center gap-1 text-sm text-muted-foreground"><Clock className="h-4 w-4 shrink-0" /> {t("otWhen", { from: istTimeLabel(d.starts_at), hours: d.ot_hours })}{d.role ? ` · ${d.role}` : ""}</p>
        </div>
        <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {stage === "done" ? <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" /> {t("completed")}</span> : stage === "running" ? `${t("onDuty")} · ${formatHoursMinutes(ran, lang)}` : t("hoursShort", { hours: d.ot_hours })}
        </span>
      </div>
      {stage === "early" && <p className="mt-3 text-sm text-muted-foreground">{t("otOpensAt", { time: istTimeLabel(d.opens_at) })}</p>}
      {stage === "endRegular" && <p className="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-foreground">{t("otEndNormalFirst")}</p>}
      {stage === "done" && <p className="mt-3 text-sm text-muted-foreground">{t("otDone", { time: formatHoursMinutes(ran, lang) })}</p>}
      {(stage === "ready" || stage === "running") && (
        <Button className="mt-3 h-12 w-full rounded-xl text-sm font-semibold" disabled={punch.isPending} onClick={() => punch.mutate(stage === "ready" ? "in" : "out")}>
          {punch.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : stage === "ready" ? <LogIn className="h-4 w-4" /> : <LogOut className="h-4 w-4" />}
          {t(stage === "ready" ? "otStart" : "otEnd")}
        </Button>
      )}
    </section>
  );
}
