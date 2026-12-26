import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, ChevronRight, CircleAlert, Plane, Timer, XCircle } from "lucide-react";
import { MarkAttendanceCard } from "@/components/MarkAttendanceCard";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard } from "@/components/RegisterCard";
import {
  AttendanceDayDialog,
  AttendanceDayTable,
  MonthSwitcher,
  monthLabel,
  monthStart,
  useOpenDay,
  usePersonMonth,
} from "@/components/AttendanceMonth";
import { daysToCheck } from "@/lib/days-to-check";
import { istDateOf } from "@/lib/self-attendance";
import { useDutyLanguage } from "@/lib/duty-language";
import { useMyWorkday } from "@/lib/my-workday";
import { useSessionState } from "@/lib/use-session-state";
import { formatDecimalHours } from "@/lib/workday";

export const Route = createFileRoute("/admin/my-attendance")({
  component: MyAttendancePage,
});

const fmtDays = (n: number | undefined) => (n == null ? "…" : Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * My Attendance: today (status, in/out, live hours, log in/out), this month's totals and one
 * row per day. The month is one database call (attendance_person_month); tapping a day
 * shows its selfies, locations and deviation.
 */
function MyAttendancePage() {
  const wd = useMyWorkday();
  const [month, setMonth] = useSessionState("admin.my-attendance:month", monthStart(new Date()));
  const q = usePersonMonth(null, month);
  const [openDay, setOpenDay] = useOpenDay();
  const s = q.data?.summary;
  const person = q.data?.person;
  const sub = monthLabel(month);
  const { t, lang } = useDutyLanguage();
  const check = daysToCheck(q.data?.days ?? [], istDateOf());

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader
        title={t("myAttendance")}
        description={person ? `${person.full_name}${person.employee_code ? ` · ${person.employee_code}` : ""}` : "Your duty start, duty end and monthly attendance"}
        crumbs={[{ label: "Home", to: "/" }, { label: "My Attendance" }]}
        kpis={
          <>
            <PageStat label={t("present")} value={fmtDays(s?.present)} icon={CheckCircle2} sub={sub} />
            <PageStat label={t("absent")} value={fmtDays(s?.absent)} icon={XCircle} sub={sub} />
            <PageStat label={t("leave")} value={fmtDays(s?.leave)} icon={Plane} sub={sub} />
            <PageStat label={t("overtime")} value={s ? formatDecimalHours(s.ot_hours) : "…"} icon={Timer} sub={s ? t("workedTime", { time: formatDecimalHours(s.hours) }) : sub} />
          </>
        }
      />

      <MarkAttendanceCard candidateId={wd.data?.candidate_id ?? person?.id ?? null} proximityThresholdM={300} simple />

      {check.length > 0 && (
        <section aria-label={t("daysToCheck")} className="overflow-hidden rounded-2xl border border-amber-500/30 bg-amber-500/[0.06]">
          <div className="flex items-start gap-3 px-4 pb-2 pt-4">
            <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-foreground">{t("daysToCheck")} · {check.length}</h2>
              <p className="text-[13px] text-muted-foreground">{t("daysToCheckHelp")}</p>
            </div>
          </div>
          <ul className="divide-y divide-border/60">
            {check.map(({ day, why }) => (
              <li key={day.date}>
                <button type="button" onClick={() => setOpenDay(day)} className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left hover:bg-muted/50">
                  <span className="w-20 shrink-0 text-sm font-semibold tabular-nums text-foreground">
                    {new Date(`${day.date}T00:00:00Z`).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}
                  </span>
                  <span className="min-w-0 flex-1 text-[13px] text-foreground">{t(why === "not_ended" ? "dayNotEnded" : "dayNotCounted")}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <RegisterCard
        title={t("daysTitle")}
        subtitle={t("daysHint")}
        actions={<MonthSwitcher month={month} onChange={setMonth} />}
        count={s ? t("lateAndWorked", { n: s.late, time: formatDecimalHours(s.hours) }) : undefined}
      >
        <AttendanceDayTable days={q.data?.days ?? []} loading={q.isLoading} onOpen={setOpenDay} />
        {q.error && <p className="p-4 text-center text-sm text-muted-foreground">Attendance could not be loaded.</p>}
      </RegisterCard>

      <AttendanceDayDialog day={openDay} onClose={() => setOpenDay(null)} />
    </div>
  );
}
