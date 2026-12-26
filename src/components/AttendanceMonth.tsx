import { useDutyLanguage } from "@/lib/duty-language";
import type { DutyKey, DutyLang } from "@/lib/duty-words";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, MapPin, ScanFace } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { selfieUrl } from "@/lib/attendance-selfie";
import { DEVIATION_THRESHOLD_M, distanceMeters, formatDistance, mapsUrl } from "@/lib/self-attendance";
import { formatDecimalHours, istTimeLabel } from "@/lib/workday";
import { cn } from "@/lib/utils";

/** One day from attendance_person_month (punch + saved attendance marks, computed in the database). */
export type AttendanceDay = {
  date: string;
  status: "present" | "half_day" | "on_duty" | "absent" | "leave" | "off" | "not_marked" | "upcoming";
  codes: string | null;
  labels: string | null;
  late: boolean;
  missed_logout: boolean;
  check_in_at: string | null;
  check_out_at: string | null;
  hours: number | null;
  shift_hours: number | null;
  ot_hours: number | null;
  ot_days: number | null;
  unit_name: string | null;
  check_in_lat: number | null;
  check_in_lng: number | null;
  check_in_accuracy: number | null;
  check_in_place: string | null;
  check_in_photo_path: string | null;
  check_in_face_verified: boolean | null;
  check_out_lat: number | null;
  check_out_lng: number | null;
  check_out_accuracy: number | null;
  check_out_place: string | null;
  check_out_photo_path: string | null;
  check_out_face_verified: boolean | null;
  notes: string | null;
};

export type PersonMonth = {
  person: { id: string; full_name: string; employee_code: string | null; department: string | null; designation: string | null; role_key: string | null };
  month: string;
  late_after: string | null;
  days: AttendanceDay[];
  summary: { present: number; absent: number; leave: number; off: number; late: number; hours: number; ot_hours: number };
};

/** First day of a month as YYYY-MM-01. */
export function monthStart(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  return monthStart(new Date(y, m - 1 + delta, 1));
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

/** One request per person-month (own month when candidateId is null). */
export function usePersonMonth(candidateId: string | null, month: string, enabled = true) {
  const session = useHasSupabaseSession();
  return useQuery({
    queryKey: ["attendance-person-month", candidateId ?? "me", month],
    enabled: enabled && session,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("attendance_person_month" as never, { _candidate: candidateId, _month: month } as never);
      if (error) throw error;
      return (data as unknown as PersonMonth | null) ?? null;
    },
  });
}

/** The same words in the guard's language; office staff read English. */
const STATUS_WORD: Partial<Record<AttendanceDay["status"], DutyKey>> = {
  present: "present", half_day: "halfDay", on_duty: "onDuty", absent: "absent", leave: "leave", off: "off", not_marked: "notMarkedDay",
};
const STATUS: Record<AttendanceDay["status"], { label: string; cls: string }> = {
  present: { label: "Present", cls: "bg-[rgb(var(--tint-emerald))] text-emerald-800 dark:text-emerald-300" },
  half_day: { label: "Half day", cls: "bg-[rgb(var(--tint-amber))] text-amber-800 dark:text-amber-300" },
  on_duty: { label: "On duty", cls: "bg-[rgb(var(--tint-sky))] text-sky-800 dark:text-sky-300" },
  absent: { label: "Absent", cls: "bg-[rgb(var(--tint-rose))] text-rose-800 dark:text-rose-300" },
  leave: { label: "Leave", cls: "bg-[rgb(var(--tint-violet))] text-violet-800 dark:text-violet-300" },
  off: { label: "Off", cls: "bg-secondary text-muted-foreground" },
  not_marked: { label: "Not marked", cls: "bg-secondary text-muted-foreground" },
  upcoming: { label: "Upcoming", cls: "bg-secondary text-muted-foreground" },
};

export function AttendanceStatusPill({ status, label }: { status: AttendanceDay["status"]; label?: string }) {
  const { t } = useDutyLanguage();
  const word = STATUS_WORD[status];
  const s = STATUS[status] ?? STATUS.not_marked;
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium", s.cls)}>{label ?? (word ? t(word) : s.label)}</span>;
}

// Made once: building a date formatter for every day of the month took a slow phone a fifth of a second.
const DAY = new Intl.DateTimeFormat("en-IN", { day: "2-digit" });
const LONG_DAY = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const WEEKDAY: Partial<Record<DutyLang, Intl.DateTimeFormat>> = {};
function dayLabel(date: string, lang: DutyLang = "en") {
  const d = new Date(`${date}T00:00:00`);
  const weekday = (WEEKDAY[lang] ??= new Intl.DateTimeFormat(`${lang}-IN`, { weekday: "short" }));
  return { day: DAY.format(d), weekday: weekday.format(d), long: LONG_DAY.format(d) };
}

/** Month arrows + label. */
export function MonthSwitcher({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const current = monthStart(new Date());
  return (
    <div className="flex items-center gap-1">
      <button type="button" data-icon-only="true" aria-label="Previous month" onClick={() => onChange(shiftMonth(month, -1))} className="grid h-10 w-10 place-items-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/70">
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span className="min-w-[9.5rem] text-center text-[14px] font-medium tabular-nums text-foreground">{monthLabel(month)}</span>
      <button type="button" data-icon-only="true" aria-label="Next month" disabled={month >= current} onClick={() => onChange(shiftMonth(month, 1))} className="grid h-10 w-10 place-items-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/70 disabled:opacity-40">
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Day list: date, in, out, hours, status. Tap a day for selfies and locations. */
export function AttendanceDayTable({ days, loading, onOpen }: { days: AttendanceDay[]; loading?: boolean; onOpen: (d: AttendanceDay) => void }) {
  const { t, lang } = useDutyLanguage();
  const shown = days.filter((d) => d.status !== "upcoming").slice().reverse();
  return (
    <>
    {/* Phones: one compact row per day (date · in → out · hours · status), tap for selfies and map. */}
    <ul className="divide-y divide-border sm:hidden" aria-label="Days">
      {shown.map((d) => {
        const l = dayLabel(d.date, lang);
        const ot = Number(d.ot_hours) >= 1 / 60 ? formatDecimalHours(d.ot_hours) : null;
        return (
          <li key={d.date}>
            <button type="button" onClick={() => onOpen(d)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-secondary/60">
              <span className="grid w-11 shrink-0 place-items-center rounded-xl bg-secondary py-1.5 leading-none">
                <span className="text-base font-bold tabular-nums text-foreground">{l.day}</span>
                <span className="mt-1 text-[10px] uppercase text-muted-foreground">{l.weekday}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm tabular-nums text-foreground">
                  {d.check_in_at ? istTimeLabel(d.check_in_at) : "—"} → {d.check_out_at ? istTimeLabel(d.check_out_at) : d.missed_logout ? <span className="text-rose-700 dark:text-rose-300">{t("notEnded")}</span> : "—"}
                </span>
                <span className="block text-xs tabular-nums text-muted-foreground">
                  {d.hours != null ? formatDecimalHours(d.hours) : t("noHours")}
                  {ot && <span className="ml-1 text-amber-700 dark:text-amber-300">+{ot} OT</span>}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <AttendanceStatusPill status={d.status} />
                {d.late && <span className="rounded-full bg-[rgb(var(--tint-amber))] px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">{t("late")}</span>}
              </span>
            </button>
          </li>
        );
      })}
      {(loading || shown.length === 0) && <li className="p-6 text-center text-sm text-muted-foreground">{t(loading ? "loading" : "noDaysYet")}</li>}
    </ul>
    {/* Hidden by its wrapper: the phone-card rules put `display: block` on every table, so a hidden table still showed the month twice. */}
    <div className="max-sm:hidden">
    <table className="ios-table w-full table-fixed text-left text-sm">
      <colgroup>
        <col className="w-[22%]" />
        <col className="w-[16%]" />
        <col className="w-[16%]" />
        <col className="w-[18%]" />
        <col className="w-[28%]" />
      </colgroup>
      <thead>
        <tr className="border-b border-border text-[12px] text-muted-foreground">
          {["Date", "In", "Out", "Hours", "Status"].map((h) => (
            <th key={h} className="px-4 py-3 font-medium">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.map((d) => {
          const l = dayLabel(d.date);
          const ot = Number(d.ot_hours) >= 1 / 60 ? formatDecimalHours(d.ot_hours) : null;
          return (
            <tr key={d.date} onClick={() => onOpen(d)} className="cursor-pointer border-t border-border transition-colors hover:bg-secondary/60">
              <td data-label="Date" className="px-4 py-3">
                <span className="font-medium tabular-nums text-foreground">{l.day}</span> <span className="text-muted-foreground">{l.weekday}</span>
              </td>
              <td data-label="In" className="px-4 py-3 whitespace-nowrap tabular-nums">{d.check_in_at ? istTimeLabel(d.check_in_at) : "—"}</td>
              <td data-label="Out" className="px-4 py-3 whitespace-nowrap tabular-nums">{d.check_out_at ? istTimeLabel(d.check_out_at) : d.missed_logout ? <span className="text-rose-700 dark:text-rose-300">Not ended</span> : "—"}</td>
              <td data-label="Hours" className="px-4 py-3 whitespace-nowrap tabular-nums">
                {d.hours != null ? formatDecimalHours(d.hours) : "—"}
                {ot && <span className="ml-1 text-[12px] text-amber-700 dark:text-amber-300">+{ot} OT</span>}
              </td>
              <td data-label="Status" className="px-4 py-3">
                <span className="flex flex-wrap items-center gap-1">
                  <AttendanceStatusPill status={d.status} />
                  {d.late && <span className="rounded-full bg-[rgb(var(--tint-amber))] px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">Late</span>}
                </span>
              </td>
            </tr>
          );
        })}
        {(loading || shown.length === 0) && (
          <tr>
            <td colSpan={5} className="p-6 text-center text-muted-foreground">{loading ? "Loading…" : "No days yet this month."}</td>
          </tr>
        )}
      </tbody>
    </table>
    </div>
    </>
  );
}

function Selfie({ path, label }: { path: string | null; label: string }) {
  const q = useQuery({ queryKey: ["selfie-url", path], enabled: !!path, staleTime: 50 * 60_000, queryFn: () => selfieUrl(path) });
  if (!path) return <div className="grid aspect-[3/4] w-full place-items-center rounded-xl bg-secondary text-[12px] text-muted-foreground">No photo</div>;
  return (
    <a href={q.data ?? undefined} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl bg-secondary">
      {q.data ? <img src={q.data} alt={`${label} photo`} className="aspect-[3/4] w-full object-cover" loading="lazy" /> : <div className="grid aspect-[3/4] place-items-center text-[12px] text-muted-foreground">Loading…</div>}
    </a>
  );
}

function PunchSide({ label, at, place, lat, lng, accuracy, photo, face }: { label: string; at: string | null; place: string | null; lat: number | null; lng: number | null; accuracy: number | null; photo: string | null; face: boolean | null }) {
  const url = mapsUrl(lat, lng);
  return (
    <div className="min-w-0 space-y-2">
      <Selfie path={photo} label={label} />
      <div>
        <div className="text-[12px] text-muted-foreground">{label}</div>
        <div className="font-medium tabular-nums text-foreground">{at ? istTimeLabel(at) : "—"}</div>
        {place && <div className="mt-0.5 line-clamp-2 text-[12px] text-muted-foreground">{place}</div>}
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">
            <MapPin className="h-3.5 w-3.5" /> Map{accuracy != null ? ` · ±${Math.round(Number(accuracy))} m` : ""} <ExternalLink className="h-3 w-3 opacity-70" />
          </a>
        )}
        {face && (
          <div className="mt-1 inline-flex items-center gap-1 text-[12px] text-emerald-700 dark:text-emerald-300">
            <ScanFace className="h-3.5 w-3.5" /> Face ID confirmed
          </div>
        )}
      </div>
    </div>
  );
}

/** Day detail: selfies, places, maps, in → out distance and saved attendance marks. */
export function AttendanceDayDialog({
  day,
  onClose,
  personName,
  onPreview,
}: {
  day: AttendanceDay | null;
  onClose: () => void;
  personName?: string;
  /** Opens every record of the day (presence checks and client visits too). */
  onPreview?: (date: string) => void;
}) {
  const dist = day
    ? distanceMeters(
        day.check_in_lat != null && day.check_in_lng != null ? { lat: Number(day.check_in_lat), lng: Number(day.check_in_lng) } : null,
        day.check_out_lat != null && day.check_out_lng != null ? { lat: Number(day.check_out_lat), lng: Number(day.check_out_lng) } : null,
      )
    : null;
  const deviated = dist != null && dist > DEVIATION_THRESHOLD_M;
  return (
    <Dialog open={!!day} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        {day && (
          <>
            <div>
              <DialogTitle className="text-lg font-medium text-foreground">{dayLabel(day.date).long}</DialogTitle>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
                {personName && <span>{personName} ·</span>}
                <AttendanceStatusPill status={day.status} />
                {day.late && <span className="rounded-full bg-[rgb(var(--tint-amber))] px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">Late</span>}
                {day.unit_name && <span className="truncate">{day.unit_name}</span>}
              </DialogDescription>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-[13px]">
              <div className="rounded-xl bg-secondary/60 p-2.5">
                <dt className="text-muted-foreground">Hours</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">{day.hours != null ? formatDecimalHours(day.hours) : "—"}</dd>
              </div>
              <div className="rounded-xl bg-secondary/60 p-2.5">
                <dt className="text-muted-foreground">Overtime</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">{Number(day.ot_hours) > 0 ? formatDecimalHours(day.ot_hours) : "—"}</dd>
              </div>
              <div className="rounded-xl bg-secondary/60 p-2.5">
                <dt className="text-muted-foreground">Shift</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-foreground">{day.shift_hours ? `${day.shift_hours}h` : "—"}</dd>
              </div>
            </dl>
            {day.check_in_at ? (
              <div className="grid grid-cols-2 gap-3">
                <PunchSide label="Start duty" at={day.check_in_at} place={day.check_in_place} lat={day.check_in_lat} lng={day.check_in_lng} accuracy={day.check_in_accuracy} photo={day.check_in_photo_path} face={day.check_in_face_verified} />
                <PunchSide label="End duty" at={day.check_out_at} place={day.check_out_place} lat={day.check_out_lat} lng={day.check_out_lng} accuracy={day.check_out_accuracy} photo={day.check_out_photo_path} face={day.check_out_face_verified} />
              </div>
            ) : (
              <p className="rounded-xl bg-secondary/60 p-3 text-[13px] text-muted-foreground">Duty was not started from the app this day.</p>
            )}
            {dist != null && (
              <div className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-[13px]", deviated ? "bg-[rgb(var(--tint-amber))] text-amber-800 dark:text-amber-300" : "bg-[rgb(var(--tint-emerald))] text-emerald-800 dark:text-emerald-300")}>
                {deviated ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                {deviated ? "Location deviation" : "Same location"} · start → end of duty {formatDistance(dist)}
              </div>
            )}
            {day.missed_logout && <p className="text-[13px] text-rose-700 dark:text-rose-300">Duty was not ended, so this day counts as absent unless corrected on the attendance sheet.</p>}
            {day.labels && <p className="text-[13px] text-muted-foreground">Attendance sheet: <span className="text-foreground">{day.labels}</span>{Number(day.ot_days) > 0 ? ` · ${day.ot_days} extra duty` : ""}</p>}
            {onPreview && day.check_in_at && (
              <button type="button" onClick={() => onPreview(day.date)} className="h-10 w-full rounded-full border border-border text-[14px] font-medium text-foreground hover:bg-secondary">
                Preview the whole day
              </button>
            )}
            {day.notes && <p className="text-[13px] text-muted-foreground">Note: {day.notes}</p>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Opened-day state helper. */
export function useOpenDay() {
  return useState<AttendanceDay | null>(null);
}
