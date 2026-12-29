import { OurStaffTabs } from "@/components/attendance/OurStaffTabs";
import { DayProofsDialog } from "@/components/DayProofsDialog";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, MapPin } from "lucide-react";
import { pollMs } from "@/lib/device-perf";
import { PageHeader, PageStat } from "@/components/PageHeader";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RegisterTabs,
} from "@/components/RegisterCard";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  AttendanceDayDialog,
  AttendanceDayTable,
  AttendanceStatusPill,
  MonthSwitcher,
  monthStart,
  useOpenDay,
  usePersonMonth,
  type AttendanceDay,
} from "@/components/AttendanceMonth";
import { supabase } from "@/integrations/supabase/client";
import { checkInMapUrl } from "@/lib/attendance-people";
import { useCurrentPermissions } from "@/lib/rbac";
import { istDateOf } from "@/lib/self-attendance";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { formatDecimalHours, istTimeLabel } from "@/lib/workday";

export const Route = createFileRoute("/admin/live-staff")({
  validateSearch: (s: Record<string, unknown>) => ({
    status: typeof s.status === "string" ? s.status : "all",
  }),
  head: () => ({
    meta: [
      { title: "Staff Attendance | Radiant Guard Services" },
      {
        name: "description",
        content:
          "Daily and monthly attendance, duty start times, late arrivals and overtime for staff in your reach.",
      },
    ],
  }),
  component: StaffAttendance,
});

type StaffRow = {
  id: string;
  full_name: string;
  employee_code: string | null;
  department: string | null;
  designation: string | null;
  unit_name: string | null;
  check_in_unit: string | null;
  check_in_at: string | null;
  check_out_at: string | null;
  check_in_lat: number | null;
  check_in_lng: number | null;
  check_in_accuracy: number | null;
  check_in_place: string | null;
  status: "present" | "absent" | "leave" | "not_marked" | "off";
  late: boolean;
  /** Logged out before the role's office end time (owner 21-Dec). */
  early?: boolean;
  on_duty: boolean;
  hours: number | null;
  ot_hours: number | null;
  shift_hours: number | null;
  codes: string | null;
};
type StaffDay = {
  date: string;
  total: number;
  present: number;
  late: number;
  early?: number;
  absent: number;
  leave: number;
  notMarked: number;
  off: number;
  onDuty: number;
  departments: Array<{ id: string | null; name: string; count: number }>;
  filteredTotal: number;
  rows: StaffRow[];
};

const fmt = (n: number | undefined) => (n == null ? "…" : n.toLocaleString("en-IN"));
// Legacy dashboard links use these filter names.
const LEGACY_FILTER: Record<string, string> = { not_present: "not_marked", checked_in: "present" };

/**
 * Staff Attendance: every person in the viewer's reach for any day — present, late, absent,
 * on leave, not marked or off — with department filter, hours/OT and a per-person month.
 * One RPC (staff_attendance_day) with the same server-enforced reach as the dashboard card.
 */
function StaffAttendance() {
  const initial = Route.useSearch();
  const today = istDateOf();
  // A picked date is remembered for the same day only — a new day (or an old tab
  // refreshed on a later day) always opens on today (owner 21-Dec: two screens showed different days).
  const [date, setDate] = useSessionState(`admin.live-staff:date:${today}`, today);
  const prevToday = useRef(today);
  useEffect(() => {
    // Tab left open past midnight: if it was showing "today", follow the new day.
    if (prevToday.current !== today) {
      if (date === prevToday.current) setDate(today);
      prevToday.current = today;
    }
  }, [today, date, setDate]);
  const [department, setDepartment] = useSessionState("admin.live-staff:department", "all");
  const [filter, setFilter] = useState(LEGACY_FILTER[initial.status] ?? initial.status);
  const [search, setSearch] = useSessionState("admin.live-staff:search", "");
  const [page, setPage] = useState(0);
  const deferredSearch = useDeferredValue(search);
  const session = useHasSupabaseSession();
  const { can, canWidget, canExplicit, isSuperAdmin } = useCurrentPermissions();
  // Our own staff only (owner 30-Dec). People limited to their own sites (field officers) can still look at their guards.
  const siteLimited = !isSuperAdmin && !canExplicit("attendance", "all_units");
  const [pickedGroup, setGroup] = useSessionState("admin.live-staff:group", "staff");
  const group = siteLimited ? pickedGroup : "staff";
  const allowed = session && (isSuperAdmin || can("dashboard")) && canWidget("attendance_today");

  const q = useQuery({
    queryKey: ["staff-attendance-day", date, group, department, deferredSearch, filter, page],
    enabled: allowed,
    staleTime: 30_000,
    // Today refreshes at most every 30s (punch listeners rule); past days are static.
    refetchInterval: () => (date === today ? pollMs(60_000) : false),
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "staff_attendance_day" as never,
        {
          _date: date,
          _group: group,
          _department: department === "all" ? null : department,
          _search: deferredSearch,
          _filter: filter,
          _page: page,
        } as never,
      );
      if (error) throw error;
      return data as unknown as StaffDay;
    },
  });
  const d = q.data;
  const [person, setPerson] = useState<StaffRow | null>(null);

  const pick = (v: string) => {
    setFilter(v);
    setPage(0);
  };
  const totalPages = Math.max(1, Math.ceil((d?.filteredTotal ?? 0) / 50));
  const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const isToday = date === today;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Staff Attendance"
        description={isToday ? `Today · ${dateLabel}` : dateLabel}
        crumbs={[{ label: "Staff Attendance" }]}
        kpis={
          <>
            <PageStat
              label={group === "guards" ? "Guards" : group === "all" ? "Everyone" : "Our staff"}
              value={fmt(d?.total)}
              onClick={() => pick("all")}
              active={filter === "all"}
            />
            <PageStat
              label="Present"
              value={fmt(d?.present)}
              sub={d && isToday ? `${fmt(d.onDuty)} on duty now` : undefined}
              onClick={() => pick("present")}
              active={filter === "present"}
            />
            <PageStat
              label="Late"
              value={fmt(d?.late)}
              tone="warning"
              onClick={() => pick("late")}
              active={filter === "late"}
            />
            <PageStat
              label={isToday ? "Not in yet" : "Absent"}
              value={fmt(isToday ? d?.notMarked : d?.absent)}
              tone="destructive"
              onClick={() => pick(isToday ? "not_marked" : "absent")}
              active={filter === (isToday ? "not_marked" : "absent")}
            />
          </>
        }
      />
      <OurStaffTabs active="daily" />
      <RegisterCard
        title="Attendance"
        subtitle={
          d
            ? `${fmt(d.present)} present · ${fmt(d.late)} late · ${fmt(d.absent)} absent · ${fmt(d.leave)} on leave · ${fmt(d.notMarked)} not marked`
            : "Daily attendance for everyone in your reach"
        }
        actions={
          <div className="flex items-center gap-2">
            <Input
              type="date"
              aria-label="Attendance date"
              value={date}
              max={today}
              onChange={(e) => {
                if (e.target.value) {
                  setDate(e.target.value > today ? today : e.target.value);
                  setPage(0);
                }
              }}
              className="h-10 w-[11rem] rounded-full"
            />
            {!isToday && (
              <Button
                variant="outline"
                className="h-10 rounded-full"
                onClick={() => {
                  setDate(today);
                  setPage(0);
                }}
              >
                Today
              </Button>
            )}
          </div>
        }
        tabs={
          <RegisterTabs
            label="Attendance status"
            value={filter}
            onChange={pick}
            items={[
              { value: "all", label: "All", count: d?.total },
              { value: "present", label: "Present", count: d?.present },
              { value: "late", label: "Late", count: d?.late },
              { value: "early", label: "Left early", count: d?.early ?? 0 },
              ...(isToday ? [{ value: "on_duty", label: "On duty", count: d?.onDuty }] : []),
              { value: "absent", label: "Absent", count: d?.absent },
              { value: "leave", label: "Leave", count: d?.leave },
              ...(isToday
                ? [{ value: "not_marked", label: "Not marked", count: d?.notMarked }]
                : []),
              { value: "off", label: "Off", count: d?.off },
            ]}
          />
        }
        filters={
          <div className="flex flex-col gap-2 sm:flex-row">
            {siteLimited ? (
            <SearchSelect
              className="w-full rounded-full sm:w-48"
              ariaLabel="People"
              value={group}
              onChange={(v) => {
                setGroup(v);
                setDepartment("all");
                setPage(0);
              }}
              options={[
                { value: "staff", label: "Our staff" },
                { value: "guards", label: "Guards" },
                { value: "all", label: "Everyone" },
              ]}
            />
            ) : null}
            <SearchSelect
              className="w-full rounded-full sm:w-60"
              ariaLabel="Department"
              value={department}
              onChange={(v) => {
                setDepartment(v);
                setPage(0);
              }}
              options={[
                { value: "all", label: "All departments" },
                ...(d?.departments ?? [])
                  .filter((x) => x.id)
                  .map((x) => ({ value: x.id as string, label: `${x.name} (${x.count})` })),
              ]}
            />
          </div>
        }
        search={
          <RegisterSearch
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(0);
            }}
            placeholder="Search name, ID, department or site"
          />
        }
        count={d ? `${fmt(d.filteredTotal)} ${d.filteredTotal === 1 ? "person" : "people"}` : ""}
      >
        <table className="ios-table w-full table-fixed text-left text-sm">
          <colgroup>
            <col className="w-[28%]" />
            <col className="w-[18%]" />
            <col className="w-[14%]" />
            <col className="w-[14%]" />
            <col className="w-[10%]" />
            <col className="w-[16%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border text-[12px] text-muted-foreground">
              {["Employee", "Department / site", "Status", "Duty started", "Duty ended", "Hours"].map(
                (h) => (
                  <th key={h} className="px-4 py-3 font-medium">
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {d?.rows.map((r) => {
              const url = checkInMapUrl(r.check_in_lat, r.check_in_lng);
              const ot = Number(r.ot_hours) >= 1 / 60 ? formatDecimalHours(r.ot_hours) : null;
              return (
                <tr
                  key={r.id}
                  onClick={() => setPerson(r)}
                  className="cursor-pointer border-t border-border transition-colors hover:bg-secondary/60"
                >
                  <td data-label="Employee" className="px-4 py-3">
                    <RegisterNameCell
                      name={r.full_name}
                      secondary={
                        [r.employee_code, r.designation].filter(Boolean).join(" · ") || undefined
                      }
                    />
                  </td>
                  <td data-label="Department / site" className="px-4 py-3">
                    <span
                      className="block truncate"
                      title={[r.department, r.check_in_unit].filter(Boolean).join(" · ") || undefined}
                    >
                      {r.department ?? (r.check_in_unit ? "" : "—")}
                      {r.check_in_unit && (
                        <span className="text-[12px] text-muted-foreground">
                          {r.department ? " · " : ""}
                          {r.check_in_unit}
                        </span>
                      )}
                    </span>
                  </td>
                  <td data-label="Status" className="px-4 py-3">
                    <span className="flex flex-wrap items-center gap-1">
                      <AttendanceStatusPill
                        status={r.on_duty ? "on_duty" : (r.status as AttendanceDay["status"])}
                      />
                      {r.late && (
                        <span className="rounded-full bg-[rgb(var(--tint-amber))] px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                          Late
                        </span>
                      )}
                      {r.early && (
                        <span className="rounded-full bg-[rgb(var(--tint-rose))] px-2 py-0.5 text-[11px] font-medium text-rose-800 dark:text-rose-300">
                          Left early
                        </span>
                      )}
                    </span>
                  </td>
                  <td data-label="Duty started" className="px-4 py-3">
                    <div className="whitespace-nowrap tabular-nums">
                      {r.check_in_at ? istTimeLabel(r.check_in_at) : "—"}
                    </div>
                    {url && (
                      <a
                        href={url}
                        onClick={(e) => e.stopPropagation()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[12px] text-accent hover:underline"
                        title={r.check_in_place ?? undefined}
                      >
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{r.check_in_place || "Map"}</span>
                      </a>
                    )}
                  </td>
                  <td data-label="Duty ended" className="px-4 py-3 whitespace-nowrap tabular-nums">
                    {r.check_out_at ? istTimeLabel(r.check_out_at) : "—"}
                  </td>
                  <td data-label="Hours" className="px-4 py-3 whitespace-nowrap tabular-nums">
                    {r.hours != null ? formatDecimalHours(r.hours) : "—"}
                    {ot && (
                      <span className="block text-[12px] text-amber-700 dark:text-amber-300">
                        +{ot} OT
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {(!allowed || q.isLoading || q.error || d?.rows.length === 0) && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  {!allowed
                    ? "You do not have access to staff attendance."
                    : q.error
                      ? "Attendance could not be loaded."
                      : q.isLoading
                        ? "Loading…"
                        : "No one matches this view."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </RegisterCard>
      <div className="flex items-center justify-end gap-3">
        <Button
          variant="outline"
          className="rounded-full"
          disabled={page === 0}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </Button>
        <span className="text-sm tabular-nums text-muted-foreground">
          {page + 1} / {totalPages}
        </span>
        <Button
          variant="outline"
          className="rounded-full"
          disabled={(page + 1) * 50 >= (d?.filteredTotal ?? 0)}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
      </div>
      <PersonMonthDialog
        person={person}
        initialMonth={monthStart(new Date(`${date}T00:00:00`))}
        onClose={() => setPerson(null)}
      />
    </div>
  );
}

/** One person's month: days present, absent, leave, late, hours, OT and every day. */
function PersonMonthDialog({
  person,
  initialMonth,
  onClose,
}: {
  person: StaffRow | null;
  initialMonth: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!person} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        {person && <PersonMonthBody key={person.id} person={person} initialMonth={initialMonth} />}
      </DialogContent>
    </Dialog>
  );
}

function PersonMonthBody({ person, initialMonth }: { person: StaffRow; initialMonth: string }) {
  const [month, setMonth] = useState(initialMonth);
  const [previewDate, setPreviewDate] = useState<string | null>(null);
  const q = usePersonMonth(person.id, month);
  const [openDay, setOpenDay] = useOpenDay();
  const s = q.data?.summary;
  const tiles: Array<[string, string]> = [
    ["Present", s ? String(s.present) : "…"],
    ["Absent", s ? String(s.absent) : "…"],
    ["Leave", s ? String(s.leave) : "…"],
    ["Late", s ? String(s.late) : "…"],
    ["Hours", s ? formatDecimalHours(s.hours) : "…"],
    ["Overtime", s ? formatDecimalHours(s.ot_hours) : "…"],
  ];
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 pr-10">
        <div className="min-w-0">
          <DialogTitle className="truncate text-lg font-medium text-foreground">
            {person.full_name}
          </DialogTitle>
          <DialogDescription className="truncate text-[13px] text-muted-foreground">
            {[person.employee_code, person.designation, person.department]
              .filter(Boolean)
              .join(" · ")}
          </DialogDescription>
        </div>
        <MonthSwitcher month={month} onChange={setMonth} />
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-xl bg-secondary/60 p-2.5">
            <div className="text-[12px] text-muted-foreground">{label}</div>
            <div className="mt-0.5 font-medium tabular-nums text-foreground">{value}</div>
          </div>
        ))}
      </div>
      <div className="register-list min-w-0 overflow-x-auto rounded-[var(--r-card)] border border-border">
        <AttendanceDayTable days={q.data?.days ?? []} loading={q.isLoading} onOpen={setOpenDay} />
      </div>
      {q.error && (
        <p className="text-center text-sm text-muted-foreground">
          <CalendarDays className="mr-1 inline h-4 w-4" />
          Attendance could not be loaded.
        </p>
      )}
      <AttendanceDayDialog
        day={openDay}
        personName={person.full_name}
        onClose={() => setOpenDay(null)}
        onPreview={setPreviewDate}
      />
      {previewDate && <DayProofsDialog candidateId={person.id} date={previewDate} onClose={() => setPreviewDate(null)} />}
    </>
  );
}
