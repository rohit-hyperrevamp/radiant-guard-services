/**
 * Client login, server side only: turns the raw answer of `client_portal_attendance` into the sheet a
 * client may see. The raw shape carries holiday rules, joining dates and record ids that never leave the server.
 */
import {
  computeAttendanceTotals,
  type AttendanceCodeLike,
  type AttendanceEntryLike,
} from "@/lib/payroll-calc";
import { weeklyOffPaidOn, type WeeklyOffRule } from "@/lib/weekly-off-paid";
import { roundDutyDays } from "@/lib/duty-days";
import { holidayMapForDates, type PublicHoliday } from "@/lib/public-holidays";
import type {
  ClientReview,
  ClientSheet,
  ClientSheetRow,
  ClientSheetTotals,
} from "@/lib/client-portal";

/** [candidate, date, designation id, designation, shift hours, reliever, code, extra duty] */
type RawEntry = [string, string, string | null, string, number, boolean, string, number];
export type RawClientSheet = {
  site: { id: string; name: string; code: string };
  fingerprint: string;
  review: ClientReview | null;
  rules: {
    ph_enabled: boolean;
    ph_multiplier: number | null;
    ph_day_value: number | null;
    ph_off_people: string[];
    ph_off_days: string[];
    wo_as_present: boolean;
    /** Roles whose weekly off is billed (role switch), by day. */
    wo_roles?: WeeklyOffRule[];
    public_holidays: { month: number; day: number }[];
    site_holidays: string[];
  };
  codes: {
    code: string;
    label: string;
    day_value: number | null;
    counts_as_present: boolean;
    is_paid: boolean;
  }[];
  people: { id: string; name: string; employee_id: string | null; joined: string | null }[];
  entries: RawEntry[];
};

export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const last = Date.parse(`${end}T00:00:00Z`);
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= last && out.length < 400; t += 86_400_000)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The muster a client sees, one row per guard, post and duty length. Totals come from the shared
 * `computeAttendanceTotals` with the same arguments the staff attendance sheet passes, so both agree.
 */
export function buildClientSheet(raw: RawClientSheet, start: string, end: string): ClientSheet {
  const dates = datesBetween(start, end);
  const codes = raw.codes as unknown as AttendanceCodeLike[];
  const codeMap = new Map(raw.codes.map((c) => [c.code, c]));
  const people = new Map(raw.people.map((p) => [p.id, p]));
  const holidays = raw.rules.public_holidays.map(
    (h) => ({ month: h.month, day: h.day, name: "Holiday" }) as PublicHoliday,
  );
  const siteHolidays = raw.rules.site_holidays.map((date) => ({
    id: date,
    date,
    name: "Holiday",
    unitIds: [raw.site.id],
  }));
  const holidayDates = raw.rules.ph_enabled
    ? [...holidayMapForDates(dates, holidays, siteHolidays, raw.site.id).keys()]
    : [];
  const offPeople = new Set(raw.rules.ph_off_people);
  const offDays = new Set(raw.rules.ph_off_days);

  const lines = new Map<string, RawEntry[]>();
  for (const e of raw.entries) {
    const key = [e[0], e[2] ?? "", e[4], e[5]].join("|");
    const list = lines.get(key);
    if (list) list.push(e);
    else lines.set(key, [e]);
  }

  const rows = [...lines.values()].map((list): ClientSheetRow => {
    const [id, , designationId, designation, shiftHours, relief] = list[0]!;
    const woBilled = (date: string) => raw.rules.wo_as_present || weeklyOffPaidOn(raw.rules.wo_roles ?? [], designationId, shiftHours, date);
    const person = people.get(id);
    const byDate = new Map(list.map((e) => [e[1], e]));
    const earned =
      relief || offPeople.has(id) ? [] : holidayDates.filter((d) => !offDays.has(`${id}|${d}`));
    const t = computeAttendanceTotals(
      id,
      dates,
      list.map(
        (e) =>
          ({
            candidate_id: id,
            entry_date: e[1],
            code: e[6],
            ot_hours: Number(e[7]) || 0,
          }) as AttendanceEntryLike,
      ),
      codes,
      earned.length
        ? { dates: earned, multiplier: Number(raw.rules.ph_multiplier ?? 1) || 1 }
        : null,
      person?.joined ?? null,
      raw.rules.ph_enabled ? raw.rules.ph_day_value : 0,
      woBilled,
    );
    let weeklyOff = 0;
    let billedOff = 0;
    for (const e of list)
      if (e[6] === "WO" || e[6] === "W") {
        const value = Number(codeMap.get(e[6])?.day_value ?? 1) || 1;
        weeklyOff += value;
        if (woBilled(e[1])) billedOff += value;
      }
    return {
      name: person?.name ?? "—",
      employeeId: person?.employee_id ?? "",
      designation,
      shiftHours,
      relief,
      marks: dates.map((d) => byDate.get(d)?.[6] ?? ""),
      extra: dates.map((d) => Number(byDate.get(d)?.[7]) || 0),
      totals: {
        // The shared total counts paid weekly offs inside Present; like the staff sheet they get their own column.
        present: r2(t.pDays - billedOff),
        weeklyOff,
        holiday: t.phDays,
        extra: t.otDays,
        total: t.tDays,
      },
    };
  });
  rows.sort(
    (a, b) =>
      Number(a.relief) - Number(b.relief) ||
      a.name.localeCompare(b.name) ||
      a.designation.localeCompare(b.designation),
  );

  const sum = (key: keyof ClientSheetTotals) =>
    roundDutyDays(rows.reduce((s, r) => s + r.totals[key], 0));
  const used = new Set(raw.entries.map((e) => e[6]));
  return {
    site: { id: raw.site.id, name: raw.site.name, code: raw.site.code },
    start,
    end,
    fingerprint: raw.fingerprint,
    review: raw.review,
    dates,
    // "Weekly Off (With Pay)" → "Weekly Off": how a day is paid is not the client's business.
    codes: raw.codes
      .filter((c) => used.has(c.code))
      .map((c) => ({ code: c.code, label: c.label.replace(/\s*\(.*?\)\s*$/, "") })),
    rows,
    totals: {
      present: sum("present"),
      weeklyOff: sum("weeklyOff"),
      holiday: sum("holiday"),
      extra: sum("extra"),
      total: sum("total"),
    },
  };
}
