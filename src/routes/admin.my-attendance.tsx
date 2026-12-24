import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Plane, Timer, XCircle } from "lucide-react";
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

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader
        title="My Attendance"
        description={person ? `${person.full_name}${person.employee_code ? ` · ${person.employee_code}` : ""}` : "Your duty start, duty end and monthly attendance"}
        crumbs={[{ label: "Home", to: "/" }, { label: "My Attendance" }]}
        kpis={
          <>
            <PageStat label="Present" value={fmtDays(s?.present)} icon={CheckCircle2} sub={sub} />
            <PageStat label="Absent" value={fmtDays(s?.absent)} icon={XCircle} sub={sub} />
            <PageStat label="Leave" value={fmtDays(s?.leave)} icon={Plane} sub={sub} />
            <PageStat label="Overtime" value={s ? formatDecimalHours(s.ot_hours) : "…"} icon={Timer} sub={s ? `${formatDecimalHours(s.hours)} worked` : sub} />
          </>
        }
      />

      <MarkAttendanceCard candidateId={wd.data?.candidate_id ?? person?.id ?? null} proximityThresholdM={300} simple />

      <RegisterCard
        title="Days"
        subtitle="Tap a day to see its photos and locations."
        actions={<MonthSwitcher month={month} onChange={setMonth} />}
        count={s ? `${s.late} late · ${formatDecimalHours(s.hours)} worked` : undefined}
      >
        <AttendanceDayTable days={q.data?.days ?? []} loading={q.isLoading} onOpen={setOpenDay} />
        {q.error && <p className="p-4 text-center text-sm text-muted-foreground">Attendance could not be loaded.</p>}
      </RegisterCard>

      <AttendanceDayDialog day={openDay} onClose={() => setOpenDay(null)} />
    </div>
  );
}
