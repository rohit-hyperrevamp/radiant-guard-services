import { excelDateToIso } from "@/lib/excel-day";
import type { QueryClient } from "@tanstack/react-query";
import { attendanceCardQueryKey, replaceAttendanceCard } from "@/components/AttendanceCardSection";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import {
  createEntryWriter,
  lineVariant,
  rowKey,
  type AttendanceCode,
  type EntryRow,
  type SheetCellRow,
  type SheetContractRole,
  type SheetNotifier,
  type UnitLine,
} from "@/lib/attendance-entry-writes";
import { mergeAttendanceHourRows } from "@/lib/attendance-excel-rows";
import { chunkByRowBudget, crossLaneDuplicates, runInLanes, sharedTokenLanes } from "@/lib/attendance-import-batch";
import { nameMismatchQueryKey, saveNameChecks, type NameCheck } from "@/lib/attendance-name-check";
import {
  addCoveredDates,
  ensureAttendanceUnitMapping,
  forcePrimaryAttendanceMapping,
  importMayChangePostings,
  looksLikeRelieverText,
  removeEntriesReplacedByImport,
  resolveSheetPersonForUnit,
  type ImportedCell,
} from "@/lib/attendance-sheet-people";
import type { UploadIO, UploadIssue, UploadTask } from "@/lib/attendance-uploads";
import { UploadStopped, type MissingSheetPerson } from "@/lib/attendance-uploads";
import { roundDutyDays } from "@/lib/duty-days";
import { errorText } from "@/lib/form-copy";
import { networkErrorMessage, withNetworkRetry } from "@/lib/net-retry";
import { istDateOf } from "@/lib/self-attendance";
import { extractAttendanceViaApi, extractMigrationSheetViaApi } from "@/lib/sheet-ocr-api";
import type { MigrationSheetDay } from "@/lib/sheet-ocr-types";
import { shiftHoursFor, type ShiftHoursMap } from "@/lib/shift-hours";
import { mapPool } from "@/lib/supabase-batch";

/**
 * Filling a muster from a photo, PDF or Excel file (moved out of the attendance page, 25-Dec, so
 * several sites can be read at once while the person works elsewhere).
 *
 * RULE: nothing here may read what page is open. Site, period, roster, codes and contract roles come
 * only from the `AttendanceImportContext` captured when Read was pressed.
 */

/** The reader gave no employee row at all (a second photo may still work). */
class NothingRead extends Error {}

export type ImportMusterRow = {
  key: string;
  candidateId: string;
  designationId: string | null;
  designationName: string;
  emp: { id: string; full_name: string; employee_code: string };
  isPrimary: boolean;
  reliever?: boolean;
  vacant?: boolean;
};

export type SheetRights = { canMark: boolean; canApprove: boolean };

/** Who may change a sheet in this state — the page and a background upload use the same rule. */
export function attendanceSheetEditable(sheet: { status: string; amendment: string }, rights: SheetRights): boolean {
  return (
    (rights.canMark && (sheet.status === "draft" || sheet.status === "rejected")) ||
    (sheet.status === "submitted" && rights.canApprove) ||
    (rights.canMark && sheet.amendment === "open") ||
    (sheet.amendment === "submitted" && rights.canApprove)
  );
}

export type AttendanceImportContext = Readonly<{
  queryClient: QueryClient;
  unitId: string;
  unit: Readonly<{ id: string; code: string | null; name?: string | null; customer_name?: string | null }>;
  periodStart: string;
  periodEnd: string;
  periodCells: ReadonlyArray<{ date: string }>;
  codes: ReadonlyArray<AttendanceCode>;
  contractId: string | null;
  contractDesignations: ReadonlyArray<SheetContractRole>;
  shiftMap: ShiftHoursMap | undefined;
  musterRows: ReadonlyArray<ImportMusterRow>;
  rosterEmployees: ReadonlyArray<{ id: string; lines?: UnitLine[] }> | undefined;
  entryMap: ReadonlyMap<string, EntryRow>;
  maxPDaysByDesignation: ReadonlyMap<string, number>;
  unitMaxPDays: number | null;
  unitPhDayValue: number | null;
  /** Is a weekly off paid for this designation and duty length on this day? Same rule as the sheet's total. */
  woPaidOn: (designationId: string | null, shift: number, date: string) => boolean;
  rights: SheetRights;
  /** False: people not in the records are listed for "Create employee" instead of being added silently. */
  createMissing?: boolean;
}>;

/** One waiting person per name, ID and role on the sheet. */
const missingId = (name: string, code: string | null, designationId: string | null) =>
  `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}|${code ?? ""}|${designationId ?? ""}`;
/** The same person listed twice (two photos of one row, a second line) waits once, with all their marks. */
function mergeMissing(list: MissingSheetPerson[]): MissingSheetPerson[] {
  const by = new Map<string, MissingSheetPerson>();
  for (const p of list) {
    const had = by.get(p.id);
    if (!had) by.set(p.id, { ...p, rows: [...p.rows] });
    else had.rows = [...new Map([...had.rows, ...p.rows].map((r) => [r.entry_date, r])).values()];
  }
  return [...by.values()];
}
const notInRecords = (n: number) => `${n} ${n === 1 ? "person" : "people"} on the sheet ${n === 1 ? "is" : "are"} not in our records yet`;

/** What the reader wrote for a person; its own day count ("visible_days=30") is not something to check. */
export const readerNote = (notes: string | null | undefined): string =>
  (notes ?? "").replace(/\bvisible_days\s*=\s*\d+\b/gi, "").split("|").map((x) => x.replace(/^[\s,;.]+|[\s,;]+$/g, "")).filter(Boolean).join(" | ");

/** One page of the sheet to read. */
export type SheetPage = { name: string; dataUrl: string; /** Untouched photo, read when the cleaned one gives nothing. */ fallback?: string };
export type UploadSource =
  | { kind: "image"; pages: SheetPage[]; cardFiles: () => Promise<File[]> }
  | { kind: "excel"; file: File; cardFiles: () => Promise<File[]> };

type SheetCheck = { order: string[]; total: number; counted: boolean };

/** What the reading code tells its task; the task turns it into steps and reports. */
type ImportHooks = {
  toast: SheetNotifier;
  reading: (label?: string) => Promise<void>;
  saving: () => Promise<void>;
  report: (source: string, issues: UploadIssue[]) => void;
  unclear: (keys: Iterable<string>) => void;
  missing: (people: MissingSheetPerson[]) => void;
  editedMeanwhile: (candidateId: string, date: string) => boolean;
  keptEdit: (candidateId: string, date: string) => void;
  warn: (issue: UploadIssue) => void;
};

type OcrRowSummary = {
  candidate_id: string;
  p_days: number | null;
  ot_days: number | null;
  t_days: number | null;
  confident: boolean;
};

function roundHalf(value: number) {
  return Math.round(value * 2) / 2;
}

function nearlyEqual(a: number | null, b: number | null, epsilon = 0.01) {
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= epsilon;
}

function isSummaryClose(actual: OcrRowSummary, expected: OcrRowSummary) {
  const pOk = expected.p_days == null || nearlyEqual(actual.p_days, roundHalf(expected.p_days), 1);
  // Printed muster rolls commonly total Extra Duty in hours (8, 16, 32),
  // while attendance_entries stores Extra Duty as days (1, 2, 4). Accept
  // either representation so a correct row is never rejected on units alone.
  const otOk =
    expected.ot_days == null ||
    nearlyEqual(actual.ot_days, roundHalf(expected.ot_days), 1) ||
    nearlyEqual(actual.ot_days, roundHalf(expected.ot_days / 8), 0.25);
  const tOk =
    expected.t_days == null || nearlyEqual(actual.t_days, roundHalf(expected.t_days), 1.5);
  return { pOk, otOk, tOk, ok: pOk && otOk && tOk };
}

const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

/** Refuse a context whose parts belong to different sites or periods. */
export function assertImportContext(ctx: AttendanceImportContext) {
  const last = ctx.periodCells[ctx.periodCells.length - 1]?.date;
  if (!ctx.unitId || ctx.unit.id !== ctx.unitId || ctx.periodCells[0]?.date !== ctx.periodStart || last !== ctx.periodEnd)
    throw new Error("The sheet was still loading. Open the site again and retry the upload.");
}

/** The sheet may have been submitted, approved or closed since Read was pressed: ask the database. */
async function assertSheetStillOpen(ctx: AttendanceImportContext) {
  const sheet = await withNetworkRetry(async () => {
    const { data, error } = await supabase
      .from("attendance_sheets" as never)
      .select("status, amendment_status")
      .eq("unit_id", ctx.unitId)
      .eq("period_start", ctx.periodStart)
      .eq("period_end", ctx.periodEnd)
      .maybeSingle();
    if (error) throw error;
    return data as unknown as { status?: string | null; amendment_status?: string | null } | null;
  });
  if (!attendanceSheetEditable({ status: sheet?.status ?? "draft", amendment: sheet?.amendment_status ?? "none" }, ctx.rights))
    throw new Error("This attendance sheet is locked now (submitted or approved), so nothing more was saved.");
}

const nameList = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join(", ")} and ${names.length - 8} more` : names.join(", "));
const nameMismatchIssue = (list: NameCheck[]) => ({
  title: `${list.length} name${list.length === 1 ? "" : "s"} on the sheet don't match the employee ID`,
  detail: `Saved to the employee who owns the ID and marked "!" on the row — check each one: ${nameList(
    list.map((c) => `${c.sheetCode ?? "no ID"} "${c.sheetName ?? ""}" → ${c.systemCode ?? ""} ${c.systemName ?? ""}`.trim()),
  )}.`,
});

function createImporter(ctx: AttendanceImportContext, io: ImportHooks, check: SheetCheck) {
  const {
    queryClient, unitId, unit, periodStart, periodEnd, periodCells, codes, contractId, contractDesignations,
    shiftMap, musterRows, entryMap, unitPhDayValue, woPaidOn,
  } = ctx;
  const { toast } = io;
  const todayStr = localToday();
  const codeMap = new Map(codes.map((c) => [c.code, c]));
  const entriesQK = ["attendance-entries-v4", unitId, periodStart, periodEnd];
  // Importing a past month must never move a guard's current postings/home unit.
  const importChangesPostings = importMayChangePostings(periodEnd, istDateOf());

  const writer = createEntryWriter({
    unitId, periodStart, periodEnd, todayStr, periodCells, codeMap, contractDesignations, entryMap, toast,
    maxPDaysByDesignation: ctx.maxPDaysByDesignation,
    unitMaxPDays: ctx.unitMaxPDays,
    rosterEmployees: ctx.rosterEmployees,
    isTaken: io.editedMeanwhile,
  });
  const { saveEntryWrites, rowsForAttendanceRole } = writer;
  // One record of what this upload wrote, shared by every page and by the second pass over unmatched names:
  // a later page must never take an earlier page's line of the same person and day for an old one and delete it.
  const written: ImportedCell[] = [];
  const coveredDates = new Map<string, Set<string>>();
  // A cell the person changed by hand after pressing Read stays as they left it (and is reported).
  const prepareEntryWrite: typeof writer.prepareEntryWrite = (candidateId, designationId, rows, line) => {
    const open = rows.filter((r) => {
      if (!io.editedMeanwhile(candidateId, r.entry_date)) return true;
      io.keptEdit(candidateId, r.entry_date);
      return false;
    });
    return rows.length && !open.length ? null : writer.prepareEntryWrite(candidateId, designationId, open, line);
  };
  const upsertEntries = async (candidateId: string, designationId: string | null, rows: SheetCellRow[], line?: Parameters<typeof prepareEntryWrite>[3]) => {
    const write = prepareEntryWrite(candidateId, designationId, rows, line);
    return write ? (await saveEntryWrites([write])).count : 0;
  };
  const removeReplacedEntries = (opts: Parameters<typeof removeEntriesReplacedByImport>[0]) =>
    removeEntriesReplacedByImport({
      ...opts,
      coveredDates: new Map(
        Array.from(opts.coveredDates, ([id, dates]) => [id, new Set(Array.from(dates).filter((d) => !io.editedMeanwhile(id, d)))] as const),
      ),
    });
  const recordNameChecks = async (checks: NameCheck[]): Promise<NameCheck[]> => {
    if (!checks.length) return [];
    try {
      const bad = await saveNameChecks({ unitId, periodStart, periodEnd, checks });
      await queryClient.invalidateQueries({ queryKey: nameMismatchQueryKey(unitId, periodStart, periodEnd) });
      return bad;
    } catch (e) {
      const text = `Name check could not be saved: ${errorText(e, "try again")}`;
      toast.warning(text);
      io.warn({ title: "Name check not saved", detail: `${text}. Compare the names with the sheet yourself.` });
      return [];
    }
  };

  /**
   * Reads a sheet WITHOUT needing anyone mapped to the unit first. Names,
   * employee IDs and designations are read straight off the sheet, each person
   * is matched (or created) and mapped to this unit, then attendance is saved.
   */
  const importSheetPeopleWithoutRoster = async (
    sheetImage: string,
    onlyNames?: string[],
  ): Promise<{ missing: number; cells: number; created: number; mapped: number; people: number; unmatched: string[]; flagged: number; nameMismatches: NameCheck[] }> => {
    const canonicalCode = new Map<string, string>();
    for (const c of codes) canonicalCode.set(c.code.toUpperCase(), c.code);
    const validDates = new Set(periodCells.map((c) => c.date));
    const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const wanted = (onlyNames ?? []).map(normalize).filter(Boolean);

    await io.reading(onlyNames ? "Reading people who are not on the roster" : undefined);
    const result = await extractMigrationSheetViaApi({
      imageDataUrl: sheetImage,
      dates: periodCells.map((c) => c.date),
      codes: codes.map((c) => ({ code: c.code, label: c.label })),
      designations: contractDesignations.map((d) => ({
        id: d.designationId,
        name: d.designationName,
        shift_hours: shiftHoursFor(shiftMap, unitId, d.designationId, null),
      })),
    });

    await io.saving();
    const { data: authUser } = await supabase.auth.getUser();
    const createdBy = authUser.user?.id ?? null;
    let cells = 0;
    let created = 0;
    let mapped = 0;
    let people = 0;
    const unmatched: string[] = [];
    const unclearKeys = new Set<string>();

    type SheetItem = {
      emp: (typeof result.employees)[number];
      rows: Array<{ entry_date: string; code: string; ot_hours: number }>;
      designationId: string | null;
      reasons: string[];
      missing?: { name: string; code: string | null };
      resolved?: Awaited<ReturnType<typeof resolveSheetPersonForUnit>>;
      done?: boolean;
    };
    const items: SheetItem[] = [];
    for (const emp of result.employees) {
      if (wanted.length) {
        // Exact (case/space-insensitive) name or code only — never substrings.
        const n = normalize(emp.name || "");
        const c = normalize(emp.employee_code || "");
        const hit = wanted.some(
          (t) => (n && t === n) || (c && (t === c || t === n + c || t === c + n)),
        );
        if (!hit) continue;
      }
      const rows = (emp.days ?? [])
        .filter(
          (d: MigrationSheetDay) =>
            validDates.has(d.entry_date) &&
            d.entry_date <= todayStr &&
            // An extra-duty-only day (blank mark, OT under it) is kept as a blank code with OT.
            (canonicalCode.has(String(d.code).toUpperCase()) || (!d.code && Number(d.ot_hours) > 0)),
        )
        .map((d: MigrationSheetDay) => ({
          entry_date: d.entry_date,
          code: d.code ? canonicalCode.get(String(d.code).toUpperCase())! : "",
          ot_hours: Number(d.ot_hours) || 0,
        }));
      if (!rows.length) continue;

      const designationId =
        emp.designation_id ??
        (contractDesignations.length === 1 ? contractDesignations[0].designationId : null);
      items.push({ emp, rows, designationId, reasons: [] });
    }

    const resolveItem = (it: SheetItem) =>
      resolveSheetPersonForUnit({
        unitId,
        contractId: contractId,
        ref: {
          codeTokens: [it.emp.employee_code, it.emp.mobile].filter(Boolean) as string[],
          nameTokens: [it.emp.name].filter(Boolean) as string[],
          designationId: it.designationId,
          designationName: it.emp.designation_name ?? null,
          isReliever: looksLikeRelieverText(it.emp.name, it.emp.designation_name),
        },
        joiningDate: periodStart,
        createdBy,
        allowPostingChanges: importChangesPostings,
        onUnmatched: (reason) => it.reasons.push(reason),
        createMissing: ctx.createMissing,
        onMissing: (person) => { it.missing = person; },
      });
    const rowsFor = (it: SheetItem) => {
      const resolved = it.resolved!;
      return rowsForAttendanceRole(it.rows, resolved.isReliever);
    };
    // The single-person path: write, and on a stale reliever link post the
    // guard here and retry (the sheet is authoritative).
    const writeItem = async (it: SheetItem) => {
      const resolved = it.resolved!;
      const writeRows = async () =>
        upsertEntries(resolved.candidateId, resolved.designationId, rowsFor(it), {
          reliever: resolved.isReliever,
          written,
        });
      try {
        await writeRows();
      } catch (writeError) {
        // A stale reliever link at this site makes the database reject normal
        // attendance. The sheet is authoritative: post the guard here and retry.
        const msg = networkErrorMessage(writeError, "");
        if (!resolved.isReliever && importChangesPostings && /extra duty/i.test(msg)) {
          await forcePrimaryAttendanceMapping(
            resolved.candidateId,
            unitId,
            resolved.designationId,
          );
          await writeRows();
        } else throw writeError;
      }
      it.done = true;
    };

    // Resolve people 4 at a time. Rows sharing a code/phone/name (the same
    // person listed twice) stay in one lane and keep the original
    // resolve-then-write order; everyone else is resolved first and written
    // in large upserts below.
    const lanes = sharedTokenLanes(items.map((it) => [it.emp.employee_code, it.emp.mobile, it.emp.name]));
    await runInLanes(lanes, 4, async (i) => {
      const it = items[i]!;
      it.resolved = await resolveItem(it);
      if (it.resolved && (lanes.find((l) => l.includes(i))?.length ?? 1) > 1) await writeItem(it);
    });
    // Two lanes that still reached the same employee are written one by one,
    // in sheet order.
    const dupes = new Set(Array.from(crossLaneDuplicates(lanes, (i) => items[i]!.resolved?.candidateId).values()).flat());
    for (const i of Array.from(dupes).sort((a, b) => a - b)) {
      const it = items[i]!;
      if (it.resolved && !it.done) await writeItem(it);
    }
    const batch = items.filter((it) => it.resolved && !it.done);
    const prepared = batch
      .map((it) => {
        const resolved = it.resolved!;
        const write = prepareEntryWrite(resolved.candidateId, resolved.designationId, rowsFor(it), {
          reliever: resolved.isReliever,
          written,
        });
        return { it, write };
      });
    for (const p of prepared) if (!p.write) p.it.done = true;
    for (const chunk of chunkByRowBudget(prepared.filter((p) => p.write), (p) => p.write!.payload.length, 500)) {
      try {
        await saveEntryWrites(chunk.map((p) => p.write!));
        for (const p of chunk) p.it.done = true;
      } catch {
        // A rejected chunk changed nothing (one statement): fall back to the
        // per-person path, which keeps the stale-reliever-link retry.
        for (const p of chunk) await writeItem(p.it);
      }
    }

    // Counters and messages in sheet order, exactly as the one-by-one loop.
    for (const it of items) {
      unmatched.push(...it.reasons);
      const resolved = it.resolved;
      if (it.missing) continue;
      if (!resolved) {
        if (it.emp.name && !unmatched.some((u) => u.startsWith(it.emp.name))) unmatched.push(it.emp.name);
        continue;
      }
      if (resolved.created) created += 1;
      else if (resolved.mapped) mapped += 1;
      people += 1;
      // Off cells the printed total contradicts stay blank and red for a person to check.
      for (const date of it.emp.unclear_dates ?? []) {
        if (!validDates.has(date) || date > todayStr) continue;
        for (const rel of [false, true])
          unclearKeys.add(`${rowKey(resolved.candidateId, resolved.designationId, lineVariant(0, rel))}|${date}`);
      }
      // Sheet-authoritative only for the dates read for this person; stale
      // lines on those dates are removed after every write has succeeded.
      addCoveredDates(coveredDates, resolved.candidateId, it.rows.map((r) => r.entry_date));
      cells += it.rows.length;
    }

    const missing = mergeMissing(items.filter((it) => it.missing).map((it) => ({
      id: missingId(it.missing!.name, it.missing!.code, it.designationId),
      name: it.missing!.name,
      code: it.missing!.code,
      designationId: it.designationId,
      reliever: looksLikeRelieverText(it.emp.name, it.emp.designation_name),
      rows: it.rows,
    })));
    io.missing(missing);

    await removeReplacedEntries({ unitId, periodStart, periodEnd, written, coveredDates });
    // The sheet's ID decided who each row is; flag rows whose written name (or ID)
    // is not that employee's, so a person checks them.
    const nameMismatches = await recordNameChecks(
      items
        .filter((it) => it.resolved && it.resolved.matchedBy !== "created")
        .map((it) => ({
          candidateId: it.resolved!.candidateId,
          sheetName: it.emp.name || null,
          sheetCode: it.emp.employee_code || null,
          systemName: it.resolved!.name,
          systemCode: it.resolved!.employeeCode,
        })),
    );
    await queryClient.invalidateQueries({ queryKey: entriesQK });
    await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });
    if (unclearKeys.size) io.unclear(unclearKeys);
    const flagged = new Set(Array.from(unclearKeys, (k) => k.split("|").slice(0, 2).join("|") + "|" + k.split("|").pop())).size;
    return { missing: missing.length, cells, created, mapped, people, unmatched, flagged, nameMismatches };
  };

  const processAttendanceImage = async (sheetImage: string): Promise<string> => {
      // Build the set of allowed (candidate × designation) pairs. The roster
      // sent to OCR includes EVERY designation on this unit's active contract
      // for each candidate, not just the row blocks currently on the muster —
      // so OCR can place a guard's OT under "Office Assistant" even if the FO
      // never manually added that row block yet. New pairs picked up from the
      // sheet are auto-created on apply. Out-of-contract designations are
      // blocked with a warning toast.
      const pairByKey = new Map<string, ImportMusterRow>();
      const candidatePairs = new Map<string, Array<ImportMusterRow>>();
      for (const mr of musterRows) {
        pairByKey.set(`${mr.candidateId}|${mr.designationId ?? ""}`, mr);
        const list = candidatePairs.get(mr.candidateId) ?? [];
        list.push(mr);
        candidatePairs.set(mr.candidateId, list);
      }
      // Synthetic pairs for contract designations not already on the muster.
      // These are "virtual" musterRow stand-ins used purely for OCR resolution
      // + upsert; the real row block appears after entries are saved and
      // musterRows re-derives.
      // Vacant (unmapped) slots carry no candidate id — they must never be sent
      // to the reader, otherwise the payload fails uuid validation.
      const namedRows = musterRows.filter((m) => !m.vacant && Boolean(m.candidateId));
      const candidatesById = new Map(namedRows.map((m) => [m.candidateId, m]));
      const employeesPayload: Array<{
        id: string;
        name: string;
        employee_code: string | null;
        designation: string | null;
        designation_id: string;
        shift_hours: number;
      }> = [];
      const seenPair = new Set<string>();
      for (const mr of namedRows) {
        const k = `${mr.candidateId}|${mr.designationId ?? ""}`;
        if (seenPair.has(k)) continue;
        seenPair.add(k);
        employeesPayload.push({
          id: mr.candidateId,
          name: mr.emp.full_name,
          employee_code: mr.emp.employee_code ?? null,
          designation: mr.designationName ?? null,
          designation_id: mr.designationId ?? "",
          shift_hours: shiftHoursFor(shiftMap, unitId, mr.designationId ?? null, mr.candidateId),
        });
      }
      if (!employeesPayload.length) {
        // Nobody mapped yet — read the people straight off the sheet, map /
        // create them, then save their attendance.
        const auto = await importSheetPeopleWithoutRoster(sheetImage);
        if (!auto.people && auto.missing) {
          io.report("photo", auto.unmatched.length ? [{ title: `${auto.unmatched.length} row${auto.unmatched.length === 1 ? "" : "s"} not saved`, detail: `These rows matched no single employee: ${nameList(auto.unmatched)}.` }] : []);
          return `${notInRecords(auto.missing)}. Nothing was marked yet`;
        }
        if (!auto.people) {
          throw new Error("No employee rows were detected on that sheet");
        }
        const autoSummary = `${auto.cells} cell${auto.cells === 1 ? "" : "s"} auto-filled for ${auto.people} ${auto.people === 1 ? "person" : "people"}${auto.mapped ? ` · mapped ${auto.mapped} to this unit` : ""}${auto.created ? ` · created ${auto.created} new employee${auto.created === 1 ? "" : "s"}` : ""}${auto.flagged ? ` · ${auto.flagged} flagged for review (the sheet's P total says more days were worked)` : ""}${auto.nameMismatches.length ? ` · ${auto.nameMismatches.length} name${auto.nameMismatches.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}${auto.missing ? ` · ${notInRecords(auto.missing)}` : ""}`;
        io.report("photo", [
          ...(auto.nameMismatches.length ? [nameMismatchIssue(auto.nameMismatches)] : []),
          ...(auto.created ? [{ title: `${auto.created} new employee${auto.created === 1 ? "" : "s"} created`, detail: "People on the sheet who were not in the system were added. Confirm the names and IDs." }] : []),
          ...(auto.unmatched.length ? [{ title: `${auto.unmatched.length} row${auto.unmatched.length === 1 ? "" : "s"} not saved`, detail: `These rows matched no single employee and were left unchanged: ${nameList(auto.unmatched)}.` }] : []),
          { title: "Nobody on the sheet matched this site's roster", detail: "Check that this sheet belongs to this client and site before submitting." },
        ]);
        logActivity({
          module: "Attendance",
          action: "Upload attendance image (OCR, auto-mapped)",
          details: { ...auto, unit_id: unitId },
        }).catch(() => {});
        return autoSummary;
      }
      // Speed guard: on contracts with many designations the candidate ×
      // designation cross-product makes the prompt enormous and the read very
      // slow. Beyond a handful of designations we send only the real muster
      // pairs; the reader still falls back to each person's primary row.
      const synthDesignations = contractDesignations.length <= 8 ? contractDesignations : [];
      for (const [candidateId, anyMr] of candidatesById) {
        for (const d of synthDesignations) {
          const k = `${candidateId}|${d.designationId}`;
          if (seenPair.has(k)) continue;
          seenPair.add(k);
          employeesPayload.push({
            id: candidateId,
            name: anyMr.emp.full_name,
            employee_code: anyMr.emp.employee_code ?? null,
            designation: d.designationName,
            designation_id: d.designationId,
            shift_hours: shiftHoursFor(shiftMap, unitId, d.designationId, candidateId),
          });
          // Virtual musterRow for resolution / upsert (mirrors structure of real rows).
          pairByKey.set(k, {
            ...anyMr,
            key: `${candidateId}|${d.designationId}`,
            designationId: d.designationId,
            designationName: d.designationName,
            isPrimary: false,
          });
        }
      }

      await io.reading();
      const result = await extractAttendanceViaApi({
        imageDataUrl: sheetImage,
        dates: periodCells.map((c) => c.date),
        employees: employeesPayload,
        codes: codes.map((c) => ({ code: c.code, label: c.label })),
      });

      const validDates = new Set(periodCells.map((c) => c.date));
      const pairKey = (cid: string, did: string | null) => `${cid}|${did ?? ""}`;
      const blockedDesigNames = new Set<string>();
      const resolvePairKey = (cid: string, did: string | null): string | null => {
        const direct = pairKey(cid, did);
        if (pairByKey.has(direct)) return direct;
        // OCR returned a designation that isn't a resource on this client's
        // contract — block per "Block with a warning" rule.
        if (did) {
          // Try to label it for the warning.
          const dname =
            contractDesignations.find((d) => d.designationId === did)?.designationName ?? did;
          blockedDesigNames.add(dname);
          return null;
        }
        // OCR couldn't place a designation at all — fall back to primary.
        const list = candidatePairs.get(cid);
        if (!list || list.length === 0) return null;
        const primary = list.find((m) => m.isPrimary) ?? list[0];
        return primary.key;
      };
      const byPair = new Map<string, typeof result.rows>();
      const uncertainNext = new Set<string>();
      const totalsMismatchPairs = new Set<string>();
      let confidentCount = 0;
      let uncertainCount = 0;

      for (const r of result.rows) {
        if (!validDates.has(r.entry_date)) continue;
        if (r.entry_date > todayStr) continue;
        const pk = resolvePairKey(r.candidate_id, r.designation_id);
        if (!pk) continue;
        const mr = pairByKey.get(pk)!;
        const cellKey = `${mr.key}|${r.entry_date}`;
        // A blank cell with OT under it is an extra-duty-only day (kept blank, OT applied).
        if (r.confident && (r.code || Number(r.ot_hours) > 0)) {
          const list = byPair.get(pk) ?? [];
          list.push(r);
          byPair.set(pk, list);
          confidentCount += 1;
        } else {
          uncertainNext.add(cellKey);
          uncertainCount += 1;
        }
      }

      if (blockedDesigNames.size) {
        toast.warning(
          `Skipped rows for ${Array.from(blockedDesigNames).join(", ")} — not on this unit's active contract. Add the designation to the contract first, then re-import.`,
          { duration: 8000 },
        );
      }

      const computeImportedSummary = (
        rows: Array<{ entry_date: string; code: string; ot_hours: number }>,
        line: ImportMusterRow,
      ): OcrRowSummary => {
        let pDays = 0;
        let otherPaidDays = 0;
        let phCount = 0;
        let otHours = 0;
        for (const row of rows) {
          otHours += Number(row.ot_hours) || 0;
          const meta = codeMap.get(row.code);
          if (!meta) continue;
          if (row.code === "PH") {
            phCount +=
              unitPhDayValue != null
                ? unitPhDayValue
                : meta.day_value == null || Number.isNaN(Number(meta.day_value))
                  ? 1
                  : Number(meta.day_value);
            continue;
          }
          if (row.code === "WO" || row.code === "W") {
            if (woPaidOn(line.designationId, line.designationId ? shiftHoursFor(shiftMap, unitId, line.designationId, line.candidateId) : 0, row.entry_date)) pDays += 1;
            continue;
          }
          const dayValue =
            meta.day_value == null || Number.isNaN(Number(meta.day_value))
              ? 1
              : Number(meta.day_value);
          if (meta.counts_as_present) pDays += dayValue;
          else if (meta.is_paid) otherPaidDays += dayValue;
        }
        const otDays = roundHalf(otHours);
        // Paid days = P + PH (as configured) + ED only. Other paid codes never add days.
        const tDays = roundHalf(pDays + phCount + otDays);

        return {
          candidate_id: "",
          p_days: roundHalf(pDays),
          ot_days: otDays,
          t_days: tDays,
          confident: true,
        };
      };

      const summaryByPair = new Map(
        (result.row_summaries ?? []).map((summary) => {
          const pk =
            resolvePairKey(summary.candidate_id, summary.designation_id) ??
            pairKey(summary.candidate_id, summary.designation_id);
          return [pk, summary as OcrRowSummary];
        }),
      );

      for (const [pk, rows] of Array.from(byPair.entries())) {
        const expected = summaryByPair.get(pk);
        if (!expected?.confident) continue;
        const actual = computeImportedSummary(rows, pairByKey.get(pk)!);
        const totalsCheck = isSummaryClose(actual, expected);
        if (!totalsCheck.ok) {
          totalsMismatchPairs.add(pk);
        }
      }

      if (byPair.size === 0) {
        // Nobody on the sheet matched this unit's roster (different guards, or
        // the reader could not tie rows to mapped people). Resolve the people
        // from the sheet itself — match or create them, map them to this unit,
        // then save their attendance. Never ask the user to map first.
        const auto = await importSheetPeopleWithoutRoster(
          sheetImage,
          result.unmatched_names.length ? result.unmatched_names : undefined,
        );
        if (!auto.people && auto.missing) {
          io.report("photo", auto.unmatched.length ? [{ title: `${auto.unmatched.length} row${auto.unmatched.length === 1 ? "" : "s"} not saved`, detail: `These rows matched no single employee: ${nameList(auto.unmatched)}.` }] : []);
          return `${notInRecords(auto.missing)}. Nothing was marked yet`;
        }
        if (!auto.people) {
          throw new NothingRead(
            "No employee rows could be read from that sheet. Retake the photo in better light and try again.",
          );
        }
        const autoSummary = `${auto.cells} cell${auto.cells === 1 ? "" : "s"} auto-filled for ${auto.people} ${auto.people === 1 ? "person" : "people"}${auto.mapped ? ` · mapped ${auto.mapped} to this unit` : ""}${auto.created ? ` · created ${auto.created} new employee${auto.created === 1 ? "" : "s"}` : ""}${auto.flagged ? ` · ${auto.flagged} flagged for review (the sheet's P total says more days were worked)` : ""}${auto.nameMismatches.length ? ` · ${auto.nameMismatches.length} name${auto.nameMismatches.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}${auto.missing ? ` · ${notInRecords(auto.missing)}` : ""}`;
        await queryClient.invalidateQueries({ queryKey: entriesQK });
        await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });
        io.report("photo", [
          ...(auto.nameMismatches.length ? [nameMismatchIssue(auto.nameMismatches)] : []),
          ...(auto.created ? [{ title: `${auto.created} new employee${auto.created === 1 ? "" : "s"} created`, detail: "People on the sheet who were not in the system were added. Confirm the names and IDs." }] : []),
          ...(auto.unmatched.length ? [{ title: `${auto.unmatched.length} row${auto.unmatched.length === 1 ? "" : "s"} not saved`, detail: `These rows matched no single employee and were left unchanged: ${nameList(auto.unmatched)}.` }] : []),
          { title: "Nobody on the sheet matched this site's roster", detail: "Check that this sheet belongs to this client and site before submitting." },
        ]);
        logActivity({
          module: "Attendance",
          action: "Upload attendance image (OCR, auto-mapped)",
          details: { ...auto, unit_id: unitId },
        }).catch(() => {});
        return autoSummary;
      }

      await io.saving();
      const sheetPairKeys = new Set<string>([...byPair.keys()]);
      const mappingByPair = new Map<
        string,
        Awaited<ReturnType<typeof ensureAttendanceUnitMapping>>
      >();

      // Sheet-authoritative for the dates read confidently for each person:
      // write first, then remove other lines on exactly those dates (phantom
      // designations). Unread / uncertain dates keep their saved marks.
      const candidatesInSheet = new Set<string>();
      for (const pk of sheetPairKeys) {
        const mr = pairByKey.get(pk);
        if (mr) candidatesInSheet.add(mr.candidateId);
      }
      if (candidatesInSheet.size) {
        // Normalize every person found on the uploaded muster before writing.
        // Existing reliever links accept only Extra Duty at DB level and would
        // otherwise silently clear all normal attendance codes.
        await Promise.all(
          Array.from(sheetPairKeys).map(async (pk) => {
            const mr = pairByKey.get(pk);
            if (!mr) return;
            // Reliever status is whatever the muster line already says — a
            // normal deployed line stays mapped to this unit as primary.
            const mapping = await ensureAttendanceUnitMapping(
              mr.candidateId,
              unitId,
              mr.designationId,
              mr.reliever === true,
              importChangesPostings,
            );
            mappingByPair.set(pk, mapping);
          }),
        );
      }

      confidentCount = Array.from(byPair.values()).reduce((sum, rows) => sum + rows.length, 0);
      uncertainCount = uncertainNext.size;

      await Promise.all(
        Array.from(byPair.entries()).map(async ([pk, rows]) => {
          const mr = pairByKey.get(pk)!;
          addCoveredDates(coveredDates, mr.candidateId, rows.map((r) => r.entry_date));
          await upsertEntries(
            mr.candidateId,
            mr.designationId,
            rowsForAttendanceRole(
              rows.map((r) => ({ entry_date: r.entry_date, code: r.code, ot_hours: r.ot_hours })),
              mappingByPair.get(pk)?.isReliever ?? false,
            ),
            { reliever: mappingByPair.get(pk)?.isReliever ?? false, written },
          );
        }),
      );
      await removeReplacedEntries({
        unitId,
        periodStart,
        periodEnd,
        written,
        coveredDates,
      });
      await queryClient.invalidateQueries({ queryKey: entriesQK });
      await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });

      io.unclear(uncertainNext);

      // Rows the reader could not match to anyone on the muster are resolved
      // from the sheet itself: match / create the person, map them to this unit
      // and save their attendance — never ask the user to map first.
      // Name check: the sheet's ID decided each row — flag rows whose written
      // name or ID is not that employee's.
      const musterNameMismatches = await recordNameChecks(
        (result.sheet_names ?? [])
          .filter((n) => candidatesById.has(n.candidate_id))
          .map((n) => {
            const m = candidatesById.get(n.candidate_id)!;
            return {
              candidateId: n.candidate_id,
              sheetName: n.name,
              sheetCode: n.code,
              systemName: m.emp.full_name ?? null,
              systemCode: m.emp.employee_code ?? null,
            };
          }),
      );
      let auto: { missing: number; cells: number; created: number; mapped: number; people: number; unmatched: string[]; flagged: number; nameMismatches: NameCheck[] } = {
        missing: 0,
        nameMismatches: [],
        flagged: 0,
        cells: 0,
        created: 0,
        mapped: 0,
        people: 0,
        unmatched: [],
      };
      if (result.unmatched_names.length) {
        auto = await importSheetPeopleWithoutRoster(sheetImage, result.unmatched_names);
      }
      const stillUnmatched = Math.max(0, result.unmatched_names.length - auto.people - auto.missing);
      const nameMismatchAll = [...musterNameMismatches, ...auto.nameMismatches];
      const summary = `${confidentCount + auto.cells} cell${confidentCount + auto.cells === 1 ? "" : "s"} auto-filled · ${uncertainCount + auto.flagged} flagged for review${nameMismatchAll.length ? ` · ${nameMismatchAll.length} name${nameMismatchAll.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}${totalsMismatchPairs.size ? ` · ${totalsMismatchPairs.size} row${totalsMismatchPairs.size === 1 ? "" : "s"} marked for totals review` : ""}${auto.mapped ? ` · mapped ${auto.mapped} employee${auto.mapped === 1 ? "" : "s"} to this unit` : ""}${auto.created ? ` · created ${auto.created} new employee${auto.created === 1 ? "" : "s"}` : ""}${auto.missing ? ` · ${notInRecords(auto.missing)}` : ""}${stillUnmatched ? ` · ${stillUnmatched} unmatched row${stillUnmatched === 1 ? "" : "s"}` : ""}`;
      {
        const chk = check;
        for (const n of result.sheet_names ?? []) {
          const code = candidatesById.get(n.candidate_id)?.emp.employee_code ?? n.code ?? null;
          if (code && !chk.order.includes(code)) chk.order.push(code);
        }
        for (const r of result.row_summaries ?? []) {
          const t = r.t_days ?? (r.p_days != null ? r.p_days + (r.ot_days ?? 0) : null);
          if (t != null && Number.isFinite(t)) {
            chk.total += t;
            chk.counted = true;
          }
        }
      }
      {
        const issues: { title: string; detail: string }[] = [];
        if (uncertainCount) issues.push({ title: `${uncertainCount} unclear cell${uncertainCount === 1 ? "" : "s"}`, detail: "These cells could not be read with confidence. They are highlighted on the muster — check each one against the sheet." });
        if (totalsMismatchPairs.size) {
          const names = Array.from(totalsMismatchPairs).map((pk) => pairByKey.get(pk)?.emp.full_name ?? "Unknown");
          issues.push({ title: `Totals don't match for ${totalsMismatchPairs.size} row${totalsMismatchPairs.size === 1 ? "" : "s"}`, detail: `The day totals written on the sheet differ from the marks read: ${nameList(names)}.` });
        }
        if (nameMismatchAll.length) issues.push(nameMismatchIssue(nameMismatchAll));
        if (stillUnmatched) issues.push({ title: `${stillUnmatched} name${stillUnmatched === 1 ? "" : "s"} not matched`, detail: `Could not tie these sheet rows to an employee: ${nameList(result.unmatched_names)}.` });
        if (auto.unmatched.length) issues.push({ title: `${auto.unmatched.length} row${auto.unmatched.length === 1 ? "" : "s"} not saved`, detail: `These rows matched no single employee and were left unchanged: ${nameList(auto.unmatched)}.` });
        if (auto.created) issues.push({ title: `${auto.created} new employee${auto.created === 1 ? "" : "s"} created`, detail: "People on the sheet who were not in the system were added. Confirm they really work at this site." });
        if (blockedDesigNames.size) issues.push({ title: "Designations not on contract", detail: `Rows skipped for ${Array.from(blockedDesigNames).join(", ")}.` });
        const note = readerNote(result.notes);
        if (note) issues.push({ title: "Reader note", detail: note });
        io.report("photo", issues);
      }
      logActivity({
        module: "Attendance",
        action: "Upload attendance image (OCR)",
        details: { confidentCount, uncertainCount, unit_id: unitId },
      }).catch(() => {});
      return summary;
  };

  const processAttendanceExcel = async (uploadFile: File): Promise<string> => {
      await io.reading();
      const buf = await uploadFile.arrayBuffer();
      const XLSX = await import("xlsx");
      const wb = XLSX.read(buf, { cellDates: true });
      // Workbooks often carry old months as extra tabs; use the tab with the most attendance marks.
      const tabCodes = new Set(codes.map((c: any) => String(c.code).trim().toUpperCase()));
      tabCodes.add("P"); tabCodes.add("A"); tabCodes.add("WO");
      let aoa: any[][] = [];
      let bestScore = -1;
      for (const name of wb.SheetNames) {
        const m: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null });
        let score = 0;
        for (const row of m) for (const v of row ?? []) {
          if (typeof v === "string" && tabCodes.has(v.trim().toUpperCase())) score++;
        }
        if (score > bestScore) { bestScore = score; aoa = m; }
      }

      const validDateSet = new Set(periodCells.map((c) => c.date));
      const dayToDate = new Map<number, string>();
      for (const c of periodCells) dayToDate.set(Number(c.date.slice(8, 10)), c.date);

      const toIsoDate = (v: any): string | null => {
        if (v == null) return null;
        if (v instanceof Date) {
          const iso = excelDateToIso(v);
          return validDateSet.has(iso) ? iso : null;
        }
        const s = String(v).trim();
        if (!s) return null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return validDateSet.has(s) ? s : null;
        const m1 = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
        if (m1) {
          const dd = Number(m1[1]);
          const mm = Number(m1[2]);
          let yy = Number(m1[3]);
          if (yy < 100) yy += 2000;
          const iso = `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
          return validDateSet.has(iso) ? iso : null;
        }
        if (/^\d{1,2}$/.test(s)) return dayToDate.get(Number(s)) ?? null;
        return null;
      };

      let headerRowIdx = -1;
      let headerDates: Array<{ col: number; date: string }> = [];
      for (let r = 0; r < Math.min(aoa.length, 25); r++) {
        const row = aoa[r] || [];
        const hits: Array<{ col: number; date: string }> = [];
        for (let c = 0; c < row.length; c++) {
          const iso = toIsoDate(row[c]);
          if (iso) hits.push({ col: c, date: iso });
        }
        if (hits.length > headerDates.length) {
          headerDates = hits;
          headerRowIdx = r;
        }
      }
      if (headerRowIdx < 0 || headerDates.length === 0) {
        throw new Error(
          "Could not find date columns. Header row must contain dates or day numbers from this period.",
        );
      }

      const primaryByCandidate = new Map<string, ImportMusterRow>();
      for (const mr of musterRows) {
        if (mr.isPrimary && !primaryByCandidate.has(mr.candidateId)) {
          primaryByCandidate.set(mr.candidateId, mr);
        }
      }
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      // Exact (case/space/punctuation-insensitive) matching only. Two people with
      // the same name or code are ambiguous — never collapse them or take the first.
      type MusterRow = ImportMusterRow;
      const byName = new Map<string, MusterRow[]>();
      const byCode = new Map<string, MusterRow[]>();
      const addTo = (m: Map<string, MusterRow[]>, k: string, mr: MusterRow) => {
        if (!k) return;
        m.set(k, [...(m.get(k) ?? []), mr]);
      };
      for (const mr of primaryByCandidate.values()) {
        addTo(byName, norm(mr.emp.full_name), mr);
        if (mr.emp.employee_code) addTo(byCode, norm(String(mr.emp.employee_code)), mr);
      }
      /** The one muster row for a cell value, "ambiguous" for several, undefined for none. */
      const matchCell = (n: string): MusterRow | "ambiguous" | undefined => {
        const hits = byCode.get(n) ?? byName.get(n);
        if (!hits?.length) return undefined;
        return hits.length === 1 ? hits[0] : "ambiguous";
      };

      // Locate the Designation column on the header row so we can route each
      // row to a (candidate, designation) pair instead of always the primary.
      const headerRow = aoa[headerRowIdx] || [];
      let designationCol = -1;
      for (let c = 0; c < headerRow.length; c++) {
        const h = norm(String(headerRow[c] ?? ""));
        if (!h) continue;
        if (
          h.includes("designation") ||
          h.includes("department") ||
          h === "desig" ||
          h === "desg" ||
          h === "post" ||
          h === "rank"
        ) {
          designationCol = c;
          break;
        }
      }
      // Employee-name column (header "Name", "Employee Name", "Name of Workman"…),
      // used to cross-check the ID on each row.
      let nameCol = -1;
      for (let c = 0; c < headerRow.length; c++) {
        const h = norm(String(headerRow[c] ?? ""));
        if (h.includes("name") && !h.includes("father") && !h.includes("unit") && !h.includes("branch") && !h.includes("site") && !h.includes("client")) {
          nameCol = c;
          break;
        }
      }
      const contractDesigByNorm = new Map(
        contractDesignations.map((d) => [norm(d.designationName), d]),
      );
      // Letter-sorted key catches single-letter transpositions/typos like
      // "OPREATOR" vs "OPERATOR" (same letters, different order) without
      // doing broad fuzzy matching across unrelated designations.
      const sortLetters = (s: string) => s.split("").sort().join("");
      const contractDesigBySorted = new Map<string, (typeof contractDesignations)[number]>();
      for (const d of contractDesignations) {
        const key = sortLetters(norm(d.designationName));
        if (!contractDesigBySorted.has(key)) contractDesigBySorted.set(key, d);
      }
      // Muster abbreviations: initials ("SG" = Security Guard, "SS" = Security
      // Supervisor) and per-word abbreviations ("CMPTR OPR" = Computer Operator).
      const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const isSubseq = (short: string, long: string) => {
        let i = 0;
        for (const ch of long) if (ch === short[i]) i++;
        return i === short.length && short[0] === long[0];
      };
      const abbrevDesigMatch = (raw: string) => {
        const w = words(raw);
        if (!w.length) return undefined;
        const hits = contractDesignations.filter((d) => {
          const dw = words(d.designationName);
          if (w.length === 1 && w[0].length <= 4 && dw.length > 1) {
            return dw.map((x) => x[0]).join("") === w[0];
          }
          return w.length === dw.length && w.every((x, i) => isSubseq(x, dw[i]));
        });
        return hits.length === 1 ? hits[0] : undefined;
      };
      const fuzzyDesigMatch = (n: string, raw?: string) => {
        const exact = contractDesigByNorm.get(n);
        if (exact) return exact;
        return contractDesigBySorted.get(sortLetters(n)) ?? (raw ? abbrevDesigMatch(raw) : undefined);
      };

      const codeSet = new Map<string, string>();
      for (const c of codes) codeSet.set(c.code.toUpperCase(), c.code);

      const byPair = new Map<
        string,
        {
          mr: ImportMusterRow;
          rows: Array<{ entry_date: string; code: string; ot_hours: number }>;
        }
      >();
      const unmatchedNames: string[] = [];
      // Cells in an employee row that could not be read. Any of these stops the
      // import before anything is written, and they are listed for the user.
      const parseFailures: string[] = [];
      const designationsNotOnContract = new Set<string>();
      const candidatesInSheet = new Set<string>();
      let secondaryDesigRowCount = 0;
      let filled = 0;
      // Rows whose person is not yet on this unit's muster. They are resolved
      // (matched by employee code / name, created when missing, then mapped to
      // this unit) after the sheet is read — uploading never asks the user to
      // map a resource first.
      const pendingPeople: Array<{
        label: string;
        tokens: string[];
        sheetName: string | null;
        designationId: string | null;
        designationName: string | null;
        isReliever: boolean;
        rows: Array<{ entry_date: string; code: string; ot_hours: number }>;
      }> = [];

      const parseSheetRowCells = (row: Array<unknown>, unparsed: string[] = []) => {
        const out: Array<{ entry_date: string; code: string; ot_hours: number }> = [];
        for (const h of headerDates) {
          if (h.date > todayStr) continue;
          const raw = row[h.col];
          if (raw == null || String(raw).trim() === "") continue;
          // Accept "P", "D ,1", "P ,0.5", "ED ,1", "W ,1" etc.
          const cell = String(raw).trim().toUpperCase();
          // Common "nothing here" placeholders are treated as blank, as before —
          // only genuinely unreadable values stop the import.
          if (/^(?:[-–—.]+|N\/?A|NIL)$/.test(cell)) continue;
          const m = cell.match(/^([A-Z]+|(?=,))(?:\s*,?\s*(\d+(?:\.\d+)?))?$/);
          if (!m) {
            unparsed.push(`${h.date.slice(8, 10)}: "${String(raw).trim()}"`);
            continue;
          }
          // FPL muster shorthand: "D" / "ED" mean Duty / Extra-Duty — both are a
          // PRESENT day, with the trailing number being OT days for that date.
          // Re-map to canonical "P" so payroll counts them as present.
          let codeKey = m[1];
          if (codeKey === "D" || codeKey === "ED") codeKey = "P";
          const canonical = codeKey ? codeSet.get(codeKey) : "";
          if (canonical == null) {
            unparsed.push(`${h.date.slice(8, 10)}: "${String(raw).trim()}"`);
            continue;
          }
          const ot = m[2] ? Number(m[2]) : 0;
          // "P 8" is clock hours or a duty length, never eight extra duties: a person decides.
          if (ot > 2) {
            unparsed.push(`${h.date.slice(8, 10)}: "${String(raw).trim()}" (more than 2 extra duties in one day)`);
            continue;
          }
          out.push({
            entry_date: h.date,
            code: canonical,
            ot_hours: Number.isFinite(ot) ? ot : 0,
          });
        }
        return out;
      };

      aoa = mergeAttendanceHourRows(aoa, headerRowIdx, headerDates, (row) => {
        const mr = row.slice(0, 4).map((v) => norm(String(v ?? "")))
          .map((key) => matchCell(key))
          .find((match): match is MusterRow => match != null && match !== "ambiguous");
        const designation = designationCol >= 0
          ? fuzzyDesigMatch(norm(String(row[designationCol] ?? "")), String(row[designationCol] ?? ""))
          : undefined;
        return shiftHoursFor(shiftMap, unitId, designation?.designationId ?? mr?.designationId ?? null, mr?.candidateId ?? null);
      });

      const excelNameChecks: NameCheck[] = [];
      for (let r = headerRowIdx + 1; r < aoa.length; r++) {
        const row = aoa[r] || [];
        if (!row.some((v) => v != null && String(v).trim() !== "")) continue;

        let mr: MusterRow | undefined;
        let ambiguous = false;
        let labelCell = "";
        let sheetCode: string | null = null;
        let sheetName: string | null = nameCol >= 0 ? String(row[nameCol] ?? "").trim() || null : null;
        // The employee ID decides who the row is; the name is used only when no ID matches.
        for (let c = 0; c < Math.min(row.length, 6); c++) {
          const s = String(row[c] ?? "").trim();
          if (!s) continue;
          if (!labelCell) labelCell = s;
          if (!sheetCode && /\d{3,}/.test(s)) sheetCode = s;
          if (!sheetName && /[a-z]{3,}/i.test(s) && !/\d/.test(s)) sheetName = s;
          const hits = byCode.get(norm(s));
          if (!hits?.length || mr || ambiguous) continue;
          if (hits.length > 1) ambiguous = true;
          else mr = hits[0];
        }
        if (!mr && !ambiguous) {
          for (let c = 0; c < Math.min(row.length, 6); c++) {
            const n = norm(String(row[c] ?? "").trim());
            if (!n) continue;
            const hit = matchCell(n);
            if (hit === "ambiguous") {
              ambiguous = true;
              break;
            }
            if (hit) {
              mr = hit;
              break;
            }
          }
        }
        if (ambiguous) {
          // Several people on this muster share that name / ID: never guess.
          unmatchedNames.push(`${labelCell} (matches more than one employee)`);
          continue;
        }
        if (mr) {
          // A written name that is not this ID's employee is saved to the ID's
          // employee and flagged "!" on the row for a person to check.
          excelNameChecks.push({
            candidateId: mr.candidateId,
            sheetName,
            sheetCode,
            systemName: mr.emp.full_name ?? null,
            systemCode: mr.emp.employee_code ?? null,
          });
        }
        if (!mr) {
          // Not on the muster yet — keep the row and resolve the person below.
          const pendingUnparsed: string[] = [];
          const sheetRows = parseSheetRowCells(row, pendingUnparsed);
          if (sheetRows.length && pendingUnparsed.length) {
            parseFailures.push(`${labelCell || `Row ${r + 1}`}: ${pendingUnparsed.join(", ")}`);
          }
          const tokens = row
            .slice(0, 6)
            .map((v) => (v == null ? "" : String(v).trim()))
            .filter((s) => s.length > 0 && s.length <= 80);
          let pendingDesigId: string | null = null;
          let pendingDesigName: string | null = null;
          if (designationCol >= 0) {
            const desigCell = norm(String(row[designationCol] ?? ""));
            const match = desigCell ? fuzzyDesigMatch(desigCell, String(row[designationCol] ?? "")) : null;
            if (match) {
              pendingDesigId = match.designationId;
              pendingDesigName = match.designationName;
            } else if (desigCell) {
              designationsNotOnContract.add(String(row[designationCol]).trim());
            }
          }
          if (!pendingDesigId && contractDesignations.length === 1) {
            pendingDesigId = contractDesignations[0].designationId;
            pendingDesigName = contractDesignations[0].designationName;
          }
          if (sheetRows.length && tokens.length) {
            pendingPeople.push({
              label: labelCell,
              tokens,
              // The sheet's own name column, when it has one (never the designation written beside it).
              sheetName: nameCol >= 0 ? String(row[nameCol] ?? "").trim() || null : null,
              designationId: pendingDesigId,
              designationName: pendingDesigName,
              // Only an explicit reliever marking on the sheet row makes this
              // person a reliever; everyone else is mapped to this unit.
              isReliever: looksLikeRelieverText(
                ...tokens,
                designationCol >= 0 ? String(row[designationCol] ?? "") : null,
              ),
              rows: sheetRows,
            });
          } else if (labelCell) {
            unmatchedNames.push(labelCell);
          }
          continue;
        }
        candidatesInSheet.add(mr.candidateId);

        // Designation routing: if the sheet has a designation column and the
        // value matches a contract resource on this unit, save under that
        // designation. The auto-create row block already kicks in when
        // musterRows re-derives from the new entries.
        let targetDesignationId: string | null = mr.designationId;
        let targetDesignationName: string = mr.designationName;
        let isSecondary = false;
        if (designationCol >= 0) {
          const desigCell = norm(String(row[designationCol] ?? ""));
          if (desigCell) {
            const match = fuzzyDesigMatch(desigCell, String(row[designationCol] ?? ""));
            if (match) {
              if (match.designationId !== mr.designationId) {
                targetDesignationId = match.designationId;
                targetDesignationName = match.designationName;
                isSecondary = true;
              }
            } else {
              designationsNotOnContract.add(String(row[designationCol]).trim());
            }
          }
        }

        const rowUnparsed: string[] = [];
        const rows = parseSheetRowCells(row, rowUnparsed);
        if (rowUnparsed.length) {
          parseFailures.push(`${mr.emp.full_name}: ${rowUnparsed.join(", ")}`);
        }
        if (rows.length) {
          const key = `${mr.candidateId}|${targetDesignationId ?? ""}`;
          const bucket = byPair.get(key);
          // Synthetic mr clone so upsert uses the routed designation, not the primary.
          const routedMr = isSecondary
            ? {
                ...mr,
                key,
                designationId: targetDesignationId,
                designationName: targetDesignationName,
                isPrimary: false,
              }
            : mr;
          if (bucket) {
            bucket.rows.push(...rows);
          } else {
            byPair.set(key, { mr: routedMr, rows });
          }
          if (isSecondary) secondaryDesigRowCount += 1;
          filled += rows.length;
        }
      }

      // Auto-resolve everyone on the sheet who is not on the muster yet: match
      // by employee code (or an unambiguous name), create the employee when
      // there is no record, and map them to this unit.
      const autoPairs: Array<{
        candidateId: string;
        designationId: string | null;
        isReliever: boolean;
        rows: Array<{ entry_date: string; code: string; ot_hours: number }>;
      }> = [];
      const missingPeople: MissingSheetPerson[] = [];
      let autoCreated = 0;
      let autoMapped = 0;
      if (parseFailures.length) {
        io.report("file", [
          {
            title: `${parseFailures.length} row${parseFailures.length === 1 ? "" : "s"} with unreadable cells`,
            detail: `Nothing was imported. Fix these cells (day: value) and upload again — ${parseFailures.slice(0, 20).join("; ")}${parseFailures.length > 20 ? `; and ${parseFailures.length - 20} more` : ""}.`,
          },
        ]);
        throw new Error(
          `${parseFailures.length} row${parseFailures.length === 1 ? " has" : "s have"} cells that could not be read. Existing attendance was not changed.`,
        );
      }
      await io.saving();
      if (pendingPeople.length) {
        const { data: authUser } = await supabase.auth.getUser();
        const createdBy = authUser.user?.id ?? null;
        // Resolve 4 at a time; rows sharing a code/name (the same person listed
        // twice) stay in one lane, in sheet order. Results are applied below in
        // sheet order exactly as the one-by-one loop did.
        const outcomes: Array<{ reasons: string[]; missing?: { name: string; code: string | null }; resolved?: Awaited<ReturnType<typeof resolveSheetPersonForUnit>>; failed?: boolean }> =
          pendingPeople.map(() => ({ reasons: [] }));
        await runInLanes(sharedTokenLanes(pendingPeople.map((p) => p.tokens)), 4, async (i) => {
          const person = pendingPeople[i]!;
          const out = outcomes[i]!;
          try {
            out.resolved = await resolveSheetPersonForUnit({
              unitId,
              contractId: contractId,
              ref: {
                codeTokens: person.tokens,
                nameTokens: person.tokens,
                designationId: person.designationId,
                designationName: person.designationName,
                isReliever: person.isReliever,
              },
              joiningDate: periodStart,
              createdBy,
              allowPostingChanges: importChangesPostings,
              onUnmatched: (reason) => out.reasons.push(reason),
              createMissing: ctx.createMissing,
              onMissing: (found) => { out.missing = found; },
            });
          } catch {
            out.failed = true;
          }
        });
        for (const [i, person] of pendingPeople.entries()) {
          const out = outcomes[i]!;
          unmatchedNames.push(...out.reasons);
          try {
            if (out.failed) throw new Error("unresolved");
            const resolved = out.resolved ?? null;
            if (out.missing) {
              const name = person.sheetName ?? out.missing.name;
              missingPeople.push({
                id: missingId(name, out.missing.code, person.designationId),
                name, code: out.missing.code, designationId: person.designationId, reliever: person.isReliever, rows: person.rows,
              });
              continue;
            }
            if (!resolved) {
              if (person.label && !unmatchedNames.some((u) => u.startsWith(person.label))) {
                unmatchedNames.push(person.label);
              }
              continue;
            }
            if (resolved.created) autoCreated += 1;
            else if (resolved.mapped) autoMapped += 1;
            candidatesInSheet.add(resolved.candidateId);
            if (resolved.matchedBy !== "created")
              excelNameChecks.push({
                candidateId: resolved.candidateId,
                sheetName: person.sheetName ?? person.tokens.find((t) => /[a-z]{3,}/i.test(t) && !/\d/.test(t)) ?? null,
                sheetCode: person.tokens.find((t) => /\d{3,}/.test(t)) ?? null,
                systemName: resolved.name,
                systemCode: resolved.employeeCode,
              });
            const existing = autoPairs.find(
              (p) =>
                p.candidateId === resolved.candidateId &&
                (p.designationId ?? "") === (resolved.designationId ?? ""),
            );
            if (existing) existing.rows.push(...person.rows);
            else
              autoPairs.push({
                candidateId: resolved.candidateId,
                designationId: resolved.designationId,
                isReliever: resolved.isReliever,
                rows: person.rows,
              });
            filled += person.rows.length;
          } catch {
            if (person.label) unmatchedNames.push(person.label);
          }
        }
      }

      const missing = mergeMissing(missingPeople);
      io.missing(missing);
      if (missing.length && byPair.size === 0 && autoPairs.length === 0) {
        io.report("file", unmatchedNames.length ? [{ title: `${unmatchedNames.length} name${unmatchedNames.length === 1 ? "" : "s"} not matched`, detail: `Could not tie these rows to an employee: ${nameList(unmatchedNames)}.` }] : []);
        return `${notInRecords(missing.length)}. Nothing was marked yet`;
      }
      if (filled === 0 || (byPair.size === 0 && autoPairs.length === 0)) {
        throw new Error("No valid employee attendance rows were read. Existing attendance was not replaced.");
      }

      // Sheet-authoritative only for the date columns this file contains, for
      // each person in it. Write everything first; only then remove the other
      // saved lines on those dates, so a failed write never loses attendance and
      // days missing from a partial file are left alone.
      const fileDates = headerDates.map((h) => h.date).filter((d) => d <= todayStr);
      const xlsxCovered = new Map<string, Set<string>>();
      for (const cid of candidatesInSheet) addCoveredDates(xlsxCovered, cid, fileDates);
      const xlsxWritten: ImportedCell[] = [];

      // Write units in the original order: muster pairs (mapping, then rows),
      // then auto-resolved pairs. A person with several units keeps that exact
      // one-by-one order; everyone else is mapped 4 at a time and saved in
      // upserts of ~500 rows (a rejected chunk falls back to one-by-one).
      type XlsxUnit = {
        candidateId: string;
        designationId: string | null;
        rows: Array<{ entry_date: string; code: string; ot_hours: number }>;
        /** Muster pair: the posting is ensured first (its reliever flag decides the rows). */
        mapping?: { designationId: string | null; reliever: boolean };
        isReliever?: boolean;
      };
      const units: XlsxUnit[] = [
        ...Array.from(byPair.values()).map(({ mr, rows }) => ({
          candidateId: mr.candidateId,
          designationId: mr.designationId,
          rows,
          mapping: { designationId: mr.designationId, reliever: mr.reliever === true },
        })),
        ...autoPairs.map((pair) => ({
          candidateId: pair.candidateId,
          designationId: pair.designationId,
          rows: pair.rows,
          isReliever: pair.isReliever,
        })),
      ];
      const ensureUnit = async (u: XlsxUnit) => {
        if (!u.mapping) return;
        const mapping = await ensureAttendanceUnitMapping(
          u.candidateId,
          unitId,
          u.mapping.designationId,
          u.mapping.reliever,
          importChangesPostings,
        );
        u.isReliever = mapping.isReliever;
      };
      const unitArgs = (u: XlsxUnit) =>
        [u.candidateId, u.designationId, rowsForAttendanceRole(u.rows, u.isReliever === true), { reliever: u.isReliever === true, written: xlsxWritten }] as const;
      const unitsPerCandidate = new Map<string, number>();
      for (const u of units) unitsPerCandidate.set(u.candidateId, (unitsPerCandidate.get(u.candidateId) ?? 0) + 1);
      for (const u of units) {
        if ((unitsPerCandidate.get(u.candidateId) ?? 0) < 2) continue;
        await ensureUnit(u);
        await upsertEntries(...unitArgs(u));
      }
      const single = units.filter((u) => (unitsPerCandidate.get(u.candidateId) ?? 0) < 2);
      await mapPool(single, 4, ensureUnit);
      const preparedUnits = single
        .map((u) => ({ u, write: prepareEntryWrite(...unitArgs(u)) }))
        .filter((p) => p.write);
      for (const chunk of chunkByRowBudget(preparedUnits, (p) => p.write!.payload.length, 500)) {
        try {
          await saveEntryWrites(chunk.map((p) => p.write!));
        } catch {
          for (const p of chunk) await upsertEntries(...unitArgs(p.u));
        }
      }
      const clearedStale = await removeReplacedEntries({
        unitId,
        periodStart,
        periodEnd,
        written: xlsxWritten,
        coveredDates: xlsxCovered,
      });
      await queryClient.invalidateQueries({ queryKey: entriesQK });
      // Mapping and designation changes must appear on the muster immediately.
      await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });

      if (designationsNotOnContract.size) {
        toast.warning(
          `Skipped designation routing for ${Array.from(designationsNotOnContract).slice(0, 6).join(", ")} — not on this unit's active contract. Saved under each person's primary designation. Add to contract and re-import to split.`,
          { duration: 8000 },
        );
      }

      const excelNameMismatches = await recordNameChecks(excelNameChecks);
      const summary = `${filled} cell${filled === 1 ? "" : "s"} imported from ${uploadFile.name}${excelNameMismatches.length ? ` · ${excelNameMismatches.length} name${excelNameMismatches.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}${autoMapped ? ` · mapped ${autoMapped} employee${autoMapped === 1 ? "" : "s"} to this unit` : ""}${autoCreated ? ` · created ${autoCreated} new employee${autoCreated === 1 ? "" : "s"}` : ""}${clearedStale ? ` · cleared ${clearedStale} stale entr${clearedStale === 1 ? "y" : "ies"}` : ""}${secondaryDesigRowCount ? ` · ${secondaryDesigRowCount} row${secondaryDesigRowCount === 1 ? "" : "s"} on secondary designation` : ""}${missing.length ? ` · ${notInRecords(missing.length)}` : ""}${unmatchedNames.length ? ` · ${unmatchedNames.length} unmatched row${unmatchedNames.length === 1 ? "" : "s"}` : ""}${designationsNotOnContract.size ? ` · ${designationsNotOnContract.size} designation${designationsNotOnContract.size === 1 ? "" : "s"} not on contract` : ""}`;
      {
        const issues: { title: string; detail: string }[] = [];
        // Client / site check: codes printed in the sheet's header rows must
        // belong to this site.
        const norm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");
        const own = new Set([unit?.code, (unit as { customer_code?: string } | null)?.customer_code].filter(Boolean).map((v) => norm(String(v))));
        const found = new Set<string>();
        for (const row of aoa.slice(0, 10)) for (const v of row ?? []) {
          if (typeof v !== "string") continue;
          for (const m of v.matchAll(/\b(?:CLI|UN|CON)[-\s]?[A-Z]*[-\s]?\d+\b/gi)) found.add(m[0]);
        }
        const foreign = Array.from(found).filter((c) => !own.has(norm(c)));
        if (found.size && foreign.length === found.size) issues.push({ title: "Client / site ID mismatch", detail: `The sheet mentions ${foreign.join(", ")}, but this page is ${unit?.code ?? "another site"}${unit?.customer_name ? ` (${unit.customer_name})` : ""}. Make sure you uploaded the right file.` });
        if (excelNameMismatches.length) issues.push(nameMismatchIssue(excelNameMismatches));
        if (unmatchedNames.length) issues.push({ title: `${unmatchedNames.length} name${unmatchedNames.length === 1 ? "" : "s"} not matched`, detail: `Could not tie these rows to an employee: ${nameList(unmatchedNames)}.` });
        if (autoCreated) issues.push({ title: `${autoCreated} new employee${autoCreated === 1 ? "" : "s"} created`, detail: "People in the file who were not in the system were added. Confirm they really work at this site." });
        if (designationsNotOnContract.size) issues.push({ title: "Designations not on contract", detail: `${Array.from(designationsNotOnContract).join(", ")} were saved under each person's primary designation.` });
        if (clearedStale) issues.push({ title: `${clearedStale} earlier entr${clearedStale === 1 ? "y" : "ies"} cleared`, detail: "Marks saved on dates in this file that the file leaves blank (or under another line) were removed. Dates not in the file were left as they were." });
        if (filled === 0) issues.push({ title: "No attendance imported", detail: "No marks were read from the file. Check the file format and month." });
        io.report("file", issues);
      }
      logActivity({
        module: "Attendance",
        action: "Upload attendance Excel",
        details: {
          filled,
          clearedStale,
          candidates: Array.from(candidatesInSheet),
          unmatched: unmatchedNames.length,
          secondaryDesigRowCount,
          notOnContract: Array.from(designationsNotOnContract),
          unit_id: unitId,
          file: uploadFile.name,
        },
      }).catch(() => {});
      return summary;
  };

  return { readPage: processAttendanceImage, importExcel: processAttendanceExcel };
}

/** Keep the files behind an upload as the period's attendance card (replacing the old card). */
export async function saveSheetAsCard(
  target: Pick<AttendanceImportContext, "queryClient" | "unitId" | "periodStart" | "periodEnd">,
  files: File[],
  check?: SheetCheck,
) {
  const { unitId, periodStart, periodEnd } = target;
  await replaceAttendanceCard({
    checkSummary: check?.order.length
      ? { order: check.order, people: check.order.length, sheet_total: check.counted ? roundDutyDays(check.total) : null }
      : null,
    unitId,
    periodStart,
    periodEnd,
    files,
    label: `Scanned ${new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}`,
  });
  await target.queryClient.invalidateQueries({ queryKey: attendanceCardQueryKey(unitId, periodStart, periodEnd) });
}

/**
 * One upload: read every page into the muster, then keep the file as the attendance card. `run` can be
 * called again after a failure — pages already saved are not read (or paid for) twice, and hand edits
 * made in between stay protected.
 */
export function createAttendanceUploadTask(captured: AttendanceImportContext, source: UploadSource): UploadTask {
  assertImportContext(captured);
  const ctx: AttendanceImportContext = Object.freeze({ ...captured });
  const count = source.kind === "image" ? source.pages.length : 1;
  const total = source.kind === "image" ? count * 2 + 1 : 3;
  const reportSource = source.kind === "image" ? "photo" : "file";
  const summaries: string[] = [];
  const issuesByPage: UploadIssue[][] = [];
  const kept = new Set<string>();
  const check: SheetCheck = { order: [], total: 0, counted: false };
  let page = 0;
  let cardPages = 0;
  let cardIssue: UploadIssue | null = null;

  const allIssues = (): UploadIssue[] => {
    const issues = issuesByPage.flatMap((list, i) => (list ?? []).map((it) => (count > 1 ? { ...it, title: `Page ${i + 1}: ${it.title}` } : it)));
    if (kept.size) {
      const names = new Map(ctx.musterRows.map((m) => [m.candidateId, m.emp.full_name]));
      const people = Array.from(new Set(Array.from(kept, (k) => names.get(k.split("|")[0]!) ?? "Unknown")));
      issues.push({
        title: `${kept.size} cell${kept.size === 1 ? "" : "s"} you changed while the sheet was being read ${kept.size === 1 ? "was" : "were"} kept`,
        detail: `Your marks were not replaced by the sheet. Check these people against it: ${nameList(people)}.`,
      });
    }
    if (cardIssue) issues.push(cardIssue);
    return issues;
  };

  const run = async (io: UploadIO): Promise<string> => {
    const hooksFor = (i: number): ImportHooks => {
      const of = count > 1 ? ` page ${i + 1} of ${count}` : source.kind === "image" ? " the sheet" : " the file";
      let done = i * 2;
      const extra: UploadIssue[] = [];
      let last: UploadIssue[] = [];
      const publish = () => {
        issuesByPage[i] = [...last, ...extra];
        io.report(reportSource, allIssues());
      };
      return {
        toast: io.notify,
        reading: async (label) => {
          io.releaseSaveTurn();
          io.step({ label: label ? `${label}${count > 1 ? ` (page ${i + 1} of ${count})` : ""}` : `Reading${of}`, done, total });
        },
        saving: async () => {
          await io.takeSaveTurn();
          await assertSheetStillOpen(ctx);
          done = i * 2 + 1;
          io.step({ label: count > 1 ? `Saving${of}` : "Saving attendance", done, total, saving: true });
        },
        report: (_source, issues) => { last = issues; publish(); },
        warn: (issue) => { extra.push(issue); if (last.length) publish(); },
        unclear: io.unclear,
        missing: io.missing,
        editedMeanwhile: io.editedMeanwhile,
        keptEdit: (candidateId, date) => kept.add(`${candidateId}|${date}`),
      };
    };

    let failure: unknown = null;
    try {
      // A queued upload may start minutes later: never pay for a read the sheet can no longer take.
      await assertSheetStillOpen(ctx);
      if (!ctx.codes.length) throw new Error("No attendance codes configured");
      for (; page < count; page += 1) {
        const importer = createImporter(ctx, hooksFor(page), check);
        if (source.kind === "excel") {
          summaries[page] = await importer.importExcel(source.file);
          continue;
        }
        const p = source.pages[page]!;
        let summary: string;
        try {
          summary = await importer.readPage(p.dataUrl);
        } catch (e) {
          // Only "no rows could be read" is worth a second look; an account or quota error would repeat.
          if (!p.fallback || !(e instanceof NothingRead)) throw e;
          summary = "0 cells";
        }
        if (p.fallback && /^0 cells\b/.test(summary)) {
          io.notify.info("Nothing read from the cleaned scan — reading the original photo");
          summary = await importer.readPage(p.fallback);
        }
        summaries[page] = count > 1 ? `${p.name}: ${summary}` : summary;
      }
    } catch (e) {
      // A failed page is terminal: continuing would repeat an account or quota error for every remaining photo.
      failure = e;
    } finally {
      io.releaseSaveTurn();
    }

    if (page > cardPages && !(failure instanceof UploadStopped)) {
      io.step({ label: "Attaching the attendance card", done: failure ? Math.min(page * 2, total - 1) : total - 1, total });
      try {
        await io.assertSameUser();
        const files = await source.cardFiles();
        if (files.length) await saveSheetAsCard(ctx, files, check);
        cardPages = page;
        cardIssue = null;
      } catch (e) {
        const text = `The scanned sheet could not be saved as the attendance card: ${errorText(e, "try again")}`;
        io.notify.warning(text);
        cardIssue = { title: "Attendance card not attached", detail: `${text}. The attendance itself is saved — attach the file again with "Attach as card only".` };
      }
    }
    if (kept.size || cardIssue) io.report(reportSource, allIssues());

    if (failure) {
      if (failure instanceof UploadStopped) throw failure;
      // Database errors arrive as plain objects — show their real message.
      const message = networkErrorMessage(failure, source.kind === "excel" ? "Excel import failed" : "Could not read this sheet. Please try again.");
      throw new Error(count > 1 ? `Page ${page + 1} of ${count}: ${message}${page > 0 ? ` (${page === 1 ? "page 1 is" : `pages 1–${page} are`} saved)` : ""}` : message);
    }
    return `${summaries.join(" — ")}${kept.size ? ` · kept ${kept.size} cell${kept.size === 1 ? "" : "s"} you changed meanwhile` : ""}`;
  };

  return { run };
}
