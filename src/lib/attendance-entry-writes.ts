import { supabase } from "@/integrations/supabase/client";
import { ATTENDANCE_ENTRY_COLUMNS, attendanceEntryLineKey } from "@/lib/attendance-fetch";
import type { ImportedCell } from "@/lib/attendance-sheet-people";
import { withNetworkRetry } from "@/lib/net-retry";
import type { PayrollDayBaseLike } from "@/lib/payroll-days";
import { isDutyHours } from "@/lib/shift-resources";

/**
 * Saving attendance cells — the one implementation behind manual marking, Compare and every upload.
 * Everything it needs is passed in, so a background upload keeps writing to the site it was started
 * on, whatever page is open.
 */

export type EntryRow = {
  candidate_id: string;
  designation_id: string | null;
  entry_date: string;
  code: string;
  ot_hours: number;
  shift_hours?: number | null;
  is_reliever?: boolean | null;
};

export type SheetCellRow = { entry_date: string; code: string; ot_hours: number };

/** One line's prepared save (see prepareEntryWrite). */
export type PreparedEntryWrite = {
  payload: Array<{
    unit_id: string;
    candidate_id: string;
    designation_id: string | null;
    shift_hours: number | null;
    is_reliever: boolean;
    entry_date: string;
    code: string;
    ot_hours: number;
    ed_from_cap: boolean;
  }>;
  /** The requested cells (after cap/de-dup) that must read back as written. */
  capped: Array<{ entry_date: string; code: string; ot_hours: number }>;
  convertedDays: number;
  movedDays: number;
  cap: number | null;
  written?: ImportedCell[];
};

export type UnitLine = {
  id: string;
  designation_id: string | null;
  shift_hours: number | null;
  is_reliever: boolean;
  is_primary: boolean;
};

export type AttendanceCode = {
  id: string;
  code: string;
  label: string;
  color: string;
  counts_as_present: boolean;
  is_paid: boolean;
  is_leave: boolean;
  day_value: number | string | null;
  sort_order: number;
};

export type SheetContractRole = {
  designationId: string;
  designationName: string;
  payrollDayBase?: PayrollDayBaseLike | null;
};

/** What the attendance screens and uploads use to tell the person something. */
export type SheetNotifier = Record<"error" | "warning" | "info" | "success", (message: string, opts?: { duration?: number }) => unknown>;

export const NULL_DESIG = "__none__"; // sentinel row-key segment when an employee has no designation

/** Line variant: duty length (0 = default) + reliever flag, e.g. "0", "8", "12r". */
export const lineVariant = (shift: unknown, reliever: unknown) =>
  `${isDutyHours(Number(Number(shift))) ? Number(shift) : 0}${reliever ? "r" : ""}`;
export const parseVariant = (v: string | undefined) => ({
  shift: Number.parseInt(v ?? "0", 10) || 0,
  reliever: (v ?? "").endsWith("r"),
});
export const rowKey = (candidateId: string, designationId: string | null, variant = "0") =>
  `${candidateId}|${designationId ?? NULL_DESIG}|${variant}`;
export const entryRowKey = (e: { candidate_id: string; designation_id: string | null; shift_hours?: number | null; is_reliever?: boolean | null }) =>
  rowKey(e.candidate_id, e.designation_id, lineVariant(e.shift_hours, e.is_reliever));

/**
 * Log-ins that may still fill a day on the sheet: only days where the person has no saved mark at
 * this site on ANY line (the database may have put the duty on another role, length or the reliever
 * line — filling the regular line too would count one duty twice). Nothing while the marks are still
 * loading (null) or once the sheet is approved: the screen must show what payroll counts.
 */
export function punchesWithoutMark<T extends { candidate_id: string; punch_date: string }>(
  punches: readonly T[], saved: ReadonlyArray<{ candidate_id: string; entry_date: string }> | null, locked: boolean,
): T[] {
  if (!saved || locked) return [];
  const marked = new Set(saved.map((e) => `${e.candidate_id}|${e.entry_date}`));
  return punches.filter((p) => !marked.has(`${p.candidate_id}|${p.punch_date}`));
}

export type EntryWriterContext = {
  unitId: string;
  periodStart: string;
  periodEnd: string;
  todayStr: string;
  periodCells: ReadonlyArray<{ date: string }>;
  codeMap: ReadonlyMap<string, AttendanceCode>;
  contractDesignations: ReadonlyArray<SheetContractRole>;
  maxPDaysByDesignation: ReadonlyMap<string, number>;
  unitMaxPDays: number | null;
  entryMap: ReadonlyMap<string, EntryRow>;
  rosterEmployees: ReadonlyArray<{ id: string; lines?: UnitLine[] }> | undefined;
  toast: SheetNotifier;
  /** A day that must not receive a moved Extra Duty (changed by hand while an upload runs). */
  isTaken?: (candidateId: string, date: string) => boolean;
};

export function createEntryWriter(ctx: EntryWriterContext) {
  const { unitId, periodStart, periodEnd, todayStr, periodCells, codeMap, contractDesignations, maxPDaysByDesignation, unitMaxPDays, entryMap, rosterEmployees, toast, isTaken } = ctx;

  /**
   * Everything one line's save would write (Payroll-days cap, de-dup), without
   * writing it — so several lines can go to the database in one upsert.
   * Null = nothing to write.
   */
  const prepareEntryWrite = (
    candidate_id: string,
    designation_id: string | null,
    rows: Array<{ entry_date: string; code: string; ot_hours: number }>,
    line?: { variant?: string; reliever?: boolean; written?: ImportedCell[] },
  ): PreparedEntryWrite | null => {
    // Which line of this person the rows belong to. Without an explicit
    // variant, use the person's matching posting at this unit.
    let variant = line?.variant;
    if (variant == null) {
      const emp = (rosterEmployees ?? []).find((e) => e.id === candidate_id);
      const lines = ((emp as { lines?: UnitLine[] } | undefined)?.lines ?? []) as UnitLine[];
      const want = line?.reliever;
      const match =
        lines.find(
          (l) =>
            (l.designation_id ?? null) === (designation_id ?? null) &&
            (want == null || l.is_reliever === want),
        ) ?? lines.find((l) => want == null || l.is_reliever === want);
      variant = lineVariant(match?.shift_hours ?? 0, want ?? match?.is_reliever ?? false);
    }
    const lineParts = parseVariant(variant);
    // Reliever status belongs to a specific muster line, not the employee as
    // a whole. A guard may have an ED-only reliever line and a normal primary
    // line in the same unit; blanking by employee silently discarded valid P
    // marks on the primary line. Callers block reliever lines and the database
    // trigger remains the final invariant.
    const filtered = rows.filter((r) => r.entry_date <= todayStr);
    if (filtered.length === 0) {
      toast.error("All selected dates are in the future — nothing marked");
      return null;
    }

    // ---- Payroll-days cap: max present days = contract's Payroll Days base.
    // Days beyond the cap are NOT discarded — they are converted to Extra Duty
    // (code blanked, day value moved into ot_hours, which stores ED DAYS), the
    // same conversion the database trigger performs as the final invariant.
    const dayValueOf = (code: string) => {
      const c = codeMap.get(code);
      if (!c || !c.counts_as_present) return 0;
      const v = c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value);
      return v;
    };
    const contractResource = designation_id
      ? contractDesignations.find((resource) => resource.designationId === designation_id)
      : undefined;
    const usesActualCalendarDays = contractResource?.payrollDayBase?.method === "actual_days";
    const desigCap = designation_id ? maxPDaysByDesignation.get(designation_id) : undefined;
    // A known contract designation must use its own rule. The unit fallback is
    // only for designations absent from the contract; otherwise an Accounts
    // line configured as Actual Days could incorrectly inherit another line's
    // Fixed 26 Days restriction.
    const cap = usesActualCalendarDays
      ? null
      : contractResource
        ? (desigCap ?? null)
        : unitMaxPDays;
    let capped = filtered;
    let convertedDays = 0;
    let movedDays = 0;
    const extraRows: Array<{ entry_date: string; code: string; ot_hours: number }> = [];
    const capConvertedDates = new Set<string>();
    if (cap != null) {
      const rk = rowKey(candidate_id, designation_id, variant);
      const touched = new Set(filtered.map((r) => r.entry_date));
      let used = 0;
      for (const cell of periodCells) {
        if (touched.has(cell.date)) continue;
        const e = entryMap.get(`${rk}|${cell.date}`);
        if (!e) continue;
        used += dayValueOf(e.code);
      }
      // A converted duty must not stack on a date that already carries extra
      // duty (that produced "24h" cells). It is parked on the next free date
      // of the same period instead.
      const overflow: Array<{ afterDate: string; days: number }> = [];
      capped = [...filtered]
        .sort((a, b) => a.entry_date.localeCompare(b.entry_date))
        .map((r) => {
          const dv = dayValueOf(r.code);
          if (dv <= 0) return r;
          if (used + dv <= cap) {
            used += dv;
            return r;
          }
          convertedDays += dv;
          if ((Number(r.ot_hours) || 0) > 0) {
            overflow.push({ afterDate: r.entry_date, days: dv });
            return { ...r, code: "" };
          }
          capConvertedDates.add(r.entry_date);
          return { ...r, code: "", ot_hours: dv };
        });

      if (overflow.length > 0) {
        const taken = new Set(capped.map((r) => r.entry_date));
        const isFree = (date: string) => {
          if (taken.has(date) || date > todayStr || isTaken?.(candidate_id, date)) return false;
          const e = entryMap.get(`${rk}|${date}`);
          if (!e) return true;
          return (e.code ?? "") === "" && (Number(e.ot_hours) || 0) === 0;
        };
        for (const o of overflow) {
          const free = periodCells.find((cell) => cell.date > o.afterDate && isFree(cell.date));
          if (free) {
            taken.add(free.date);
            extraRows.push({ entry_date: free.date, code: "", ot_hours: o.days });
            capConvertedDates.add(free.date);
            movedDays += o.days;
          } else {
            const target = capped.find((r) => r.entry_date === o.afterDate);
            if (target) target.ot_hours = (Number(target.ot_hours) || 0) + o.days;
            capConvertedDates.add(o.afterDate);
          }
        }
      }
    }

    if (capped.length === 0 && extraRows.length === 0) return null;

    // One row per date: a sheet can list the same person twice (duplicate
    // names / repeated lines). Postgres rejects an upsert that touches the same
    // row twice, which failed the whole import. Keep the mark that carries a
    // code, and the larger Extra Duty.
    const byDate = new Map<string, { entry_date: string; code: string; ot_hours: number }>();
    for (const r of [...capped, ...extraRows]) {
      const prev = byDate.get(r.entry_date);
      if (!prev) {
        byDate.set(r.entry_date, { ...r });
        continue;
      }
      byDate.set(r.entry_date, {
        entry_date: r.entry_date,
        code: prev.code || r.code,
        ot_hours: Math.max(Number(prev.ot_hours) || 0, Number(r.ot_hours) || 0),
      });
    }
    capped = capped.filter((r) => byDate.has(r.entry_date)).map((r) => byDate.get(r.entry_date)!);
    capped = Array.from(new Map(capped.map((r) => [r.entry_date, r])).values());
    const payload = Array.from(byDate.values()).map((r) => ({
      unit_id: unitId,
      candidate_id,
      designation_id,
      shift_hours: lineParts.shift,
      is_reliever: lineParts.reliever,
      entry_date: r.entry_date,
      code: r.code,
      ot_hours: r.ot_hours,
      // Extra Duty created only by the Payroll Days limit; turned back into
      // Present automatically if the contract limit is later relaxed.
      ed_from_cap: capConvertedDates.has(r.entry_date),
    }));

    return { payload, capped, convertedDays, movedDays, cap, written: line?.written };
  };

  /**
   * Write prepared lines in ONE upsert (one statement, so the database
   * attendance rules run once over the final state of every touched guard),
   * then verify each line exactly as the single-line save did. Returns the
   * saved rows (full entry columns) for patching the sheet cache.
   */
  const saveEntryWrites = async (writes: PreparedEntryWrite[]): Promise<{ count: number; saved: EntryRow[] }> => {
    const live = writes.filter((w) => w.payload.length > 0);
    if (!live.length) return { count: 0, saved: [] };
    const payload = live.flatMap((w) => w.payload);
    // Several sites can be saved from this browser at once: a write may only ever carry its own site and period.
    if (payload.some((r) => r.unit_id !== unitId || r.entry_date < periodStart || r.entry_date > periodEnd))
      throw new Error("Attendance was not saved: these days belong to another site or period.");
    // Postgres refuses an upsert that touches the same cell twice; lines never
    // overlap, but if they ever did, keep the per-line statements.
    const keys = new Set(payload.map(attendanceEntryLineKey));
    if (keys.size !== payload.length && live.length > 1) {
      let count = 0;
      const saved: EntryRow[] = [];
      for (const w of live) {
        const r = await saveEntryWrites([w]);
        count += r.count;
        saved.push(...r.saved);
      }
      return { count, saved };
    }
    // A dropped connection ("Failed to fetch") means the write never reached the
    // database, so it is retried instead of being reported as a save failure.
    const savedRows = await withNetworkRetry(async () => {
      const { data, error } = await supabase
        .from("attendance_entries")
        .upsert(payload as never, {
          onConflict: "unit_id,candidate_id,designation_id,shift_hours,is_reliever,entry_date",
        })
        .select(ATTENDANCE_ENTRY_COLUMNS);
      if (error) throw error;
      return (data ?? []) as unknown as EntryRow[];
    });
    const exactByKey = new Map(savedRows.map((row) => [attendanceEntryLineKey(row), row]));
    // The database may settle a line's duty length (0 = default → the contract's
    // hours) and the attendance rules may move a guard's line to reliever, so a
    // saved row is also found by person + role + date.
    const looseKey = (r: { candidate_id: string; designation_id: string | null; entry_date: string }) =>
      `${r.candidate_id}|${r.designation_id ?? ""}|${r.entry_date}`;
    const looseByKey = new Map<string, EntryRow>();
    for (const row of savedRows) {
      const k = looseKey(row as never);
      looseByKey.set(k, looseByKey.has(k) ? (null as never) : row);
    }
    const savedByKey = {
      get: (key: string, line?: Parameters<typeof looseKey>[0]) =>
        exactByKey.get(key) ?? (line ? looseByKey.get(looseKey(line)) ?? undefined : undefined),
    };
    // Imports collect exactly which line cells were written (with the saved
    // row ids), so replacement removes only stale lines on the dates the file
    // covered — never a just-written row the attendance rules re-classified.
    for (const w of live) {
      w.written?.push(
        ...w.payload.map((r) => ({
          id: (savedByKey.get(attendanceEntryLineKey(r), r as never) as { id?: string } | undefined)?.id,
          candidate_id: r.candidate_id,
          designation_id: r.designation_id,
          shift_hours: r.shift_hours,
          is_reliever: r.is_reliever,
          entry_date: r.entry_date,
        })),
      );
    }
    let mismatched = 0;
    for (const w of live) {
      const lineOf = w.payload[0]!;
      for (const row of w.capped) {
        const line = { ...lineOf, entry_date: row.entry_date };
        const saved = savedByKey.get(attendanceEntryLineKey(line), line as never);
        if (!saved) {
          mismatched += 1;
          continue;
        }
        if (saved.code === row.code && Number(saved.ot_hours ?? 0) === row.ot_hours) continue;
        // The attendance rules may turn a Present day into Extra Duty (reliever rule,
        // payroll-days limit): same duties, different split — that is a saved cell.
        const duties = (code: string | null | undefined, ot: unknown) =>
          (code === "P" || code === "PH" ? 1 : code === "HD" ? 0.5 : 0) + (Number(ot) || 0);
        const reshaped =
          (saved.code ?? "") !== row.code &&
          Math.abs(duties(saved.code, saved.ot_hours) - duties(row.code, row.ot_hours)) < 1e-6 &&
          duties(row.code, row.ot_hours) > 0;
        if (!reshaped) mismatched += 1;
      }
    }
    if (mismatched > 0) {
      throw new Error(
        `Attendance was not saved for ${mismatched} selected cell${mismatched === 1 ? "" : "s"}`,
      );
    }
    for (const w of live) {
      if (w.convertedDays > 0) {
        toast.info(
          `Payroll days limit (${w.cap}) reached — ${w.convertedDays} day${w.convertedDays === 1 ? "" : "s"} recorded as Extra Duty` +
            (w.movedDays > 0 ? ` (${w.movedDays} moved to the next free date)` : ""),
        );
      }
    }
    return { count: live.reduce((s, w) => s + w.capped.length, 0), saved: savedRows };
  };

  const upsertEntries = async (
    candidate_id: string,
    designation_id: string | null,
    rows: Array<{ entry_date: string; code: string; ot_hours: number }>,
    line?: { variant?: string; reliever?: boolean; written?: ImportedCell[] },
  ) => {
    const write = prepareEntryWrite(candidate_id, designation_id, rows, line);
    if (!write) return 0;
    return (await saveEntryWrites([write])).count;
  };

  const rowsForAttendanceRole = (
    rows: Array<{ entry_date: string; code: string; ot_hours: number }>,
    isReliever: boolean,
  ) => {
    if (!isReliever) return rows;
    return rows.map((row) => {
      const meta = codeMap.get(row.code);
      const dutyDays = meta?.counts_as_present
        ? meta.day_value == null || Number.isNaN(Number(meta.day_value))
          ? 1
          : Number(meta.day_value)
        : 0;
      return {
        ...row,
        code: dutyDays > 0 ? "" : row.code,
        ot_hours: (Number(row.ot_hours) || 0) + dutyDays,
      };
    });
  };


  return { prepareEntryWrite, saveEntryWrites, upsertEntries, rowsForAttendanceRole };
}
