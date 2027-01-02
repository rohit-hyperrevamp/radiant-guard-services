import { BlankMusterDialog } from "@/components/attendance/BlankMusterDialog";
import { useOldMonths, ymOf } from "@/lib/old-months";
import { OldMonthGate } from "@/components/old-months/OldMonthGate";
import { fetchExpectedPeople, isGreySunday, MUSTER_LEGEND, MUSTER_LINES_NOTE, MUSTER_NOTES, sheetTakesNames, suggestedLine, WEEKDAYS, type ExpectedPerson } from "@/lib/muster-prefill";
import { roleQuantity } from "@/lib/role-quantity";
import { undoPlan, undoStillFits, type UndoStep } from "@/lib/attendance-undo";
import { searchCandidates } from "@/lib/employee-search";
import { useSettled } from "@/lib/use-register-rows";
import { formatDate } from "@/lib/format";
import { WhyHint } from "@/components/WhyHint";
import { whyBeforeJoining, whyNotOnContract } from "@/lib/why";
import { dateRangeLabel } from "@/lib/date-range-label";
import { payrollPeriodForMonth, runningPeriod, shiftPayrollAnchor } from "@/lib/payroll-period";
import { PERIOD_STATUS_QK } from "@/lib/period-status";
import { pageElementHtml, printDocument } from "@/lib/print-document";
import { PeriodStepBar } from "@/components/PeriodStepBar";
import { codesWithPhValue, topUpBaseFor, topUpWithRoles, type TopUpCode, type TopUpEntry, type TopUpRole } from "@/lib/weekly-off-top-up";
import { isDutyHours, normShift } from "@/lib/shift-resources";
import { computeAttendanceTotals, type AttendanceCodeLike, type AttendanceEntryLike } from "@/lib/payroll-calc";
import { TempIdNotice } from "@/components/TempIdNotice";
import { useUnitDesignations } from "@/lib/unit-designations";
import { roundDutyDays } from "@/lib/duty-days";
import {
  clearNameMismatch,
  fetchNameMismatches,
  nameMismatchQueryKey,
  saveNameChecks,
  type NameCheck,
} from "@/lib/attendance-name-check";
import { UnitDesignationSelect } from "@/components/UnitDesignationSelect";
import { EmployeeSitesPopover } from "@/components/EmployeeSitesPopover";
import { GuardDutyChip, useGuardDutySheets } from "@/components/attendance/GuardDutyChip";
import { markAsPaid, markWithNewOt, otKeptWithNewCode } from "@/lib/employee-duty-sheet";
import { nameCheckMessage, namesFromSheetRows, toCheck } from "@/lib/attendance-name-scan";
import { MoveAttendanceBox } from "@/components/MoveAttendanceBox";
import { NameMismatchFlag } from "@/components/NameMismatchFlag";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ActiveClientBoundary } from "@/components/ActiveClientBoundary";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { usePeriodInvoiceLock } from "@/lib/final-invoice";
import { usePublicHolidays, useClientHolidays, holidayMapForDates } from "@/lib/public-holidays";
import {
  CalendarDays,
  ChevronLeft,
  Download,
  CheckCircle2,
  XCircle,
  Send,
  RotateCcw,
  Plus,
  X,
  Upload,
  ScanLine,
  Loader2,
  FileSpreadsheet,
  Image as ImageIcon,
  Trash2,
  ChevronDown,
  Search,
  History as HistoryIcon,
  GitCompare,
  Camera,
  Clock3,
  Pencil,
  Mic,
  Square,
  Lock,
  Info,
  CircleAlert,
} from "lucide-react";
import { confirmAction, useConfirm } from "@/components/ConfirmProvider";
import { ReopenRequest } from "@/components/ReopenRequest";
import { OFF_CONTRACT_EVENT, toast } from "@/lib/attendance-toast";
import { fetchWeeklyOffRules, weeklyOffPaidOn } from "@/lib/weekly-off-paid";
import { createEntryWriter, entryRowKey, lineVariant, NULL_DESIG, parseVariant, punchesWithoutMark, rowKey, type AttendanceCode, type EntryRow, type PreparedEntryWrite, type UnitLine } from "@/lib/attendance-entry-writes";
import { attendanceSheetEditable, createAttendanceUploadTask, saveSheetAsCard, type AttendanceImportContext } from "@/lib/attendance-import";
import { attendanceUploads, sheetKeyOf, useAttendanceUploads, useSheetUploadResult, type MissingSheetPerson } from "@/lib/attendance-uploads";
import { UploadProgress } from "@/components/attendance/AttendanceUploadTray";
import { resolveContractDesignation } from "@/lib/designation-match";
import { AlertDialog, AlertDialogAction, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { errorText } from "@/lib/form-copy";
import { AddPersonDialog, type SheetPlace } from "@/components/employees/AddPersonDialog";
import { MissingSheetPeople } from "@/components/attendance/MissingSheetPeople";
import { fetchCreateFromAttendance, sheetStartDate } from "@/lib/person-check";
import { ensureAttendanceUnitMapping } from "@/lib/attendance-sheet-people";

/** Keyboard shortcuts in the "Mark attendance" pop-up. */
/** Short words on the phone buttons where the full label is cut and the choice decides pay. */
const PHONE_CODE_LABEL: Record<string, string> = { WO: "Off, paid", W: "Off, no pay", LWP: "Leave, no pay", "PH_1.5": "Holiday × 1.5" };

const MARK_KEYS: Record<string, string> = { p: "P", a: "A", w: "WO", h: "HD", l: "L" };
import { istDateOf, MAX_OPEN_SHIFT_HOURS } from "@/lib/self-attendance";
import { parseDurationWords } from "@/lib/voice-duration";

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
import { z } from "zod";
import { requestExport } from "@/lib/csv-export";
import { fetchPeriodContract } from "@/lib/period-contract";
import { supabase } from "@/integrations/supabase/client";
import { getReference } from "@/lib/reference-data";
import { logActivity } from "@/lib/activity-log";
import { networkErrorMessage } from "@/lib/net-retry";
import { notifyApprovers, notifyUser } from "@/lib/notifications";
import { extractAttendanceViaApi } from "@/lib/sheet-ocr-api";
import { scanDocument, qualityTone, type ScanQuality, type ScanResult } from "@/lib/document-scan";
import { DocumentScanCamera } from "@/components/DocumentScanCamera";
import { SCAN_JOBS_QK } from "@/lib/attendance-scan-jobs";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  classifyAttendanceEmployee,
  isFieldOfficerDesignationName,
  attendanceSheetShowsPerson,
  isNonBillableRoleKey,
  matchesAttendanceScope,
  type AttendanceScopeAssignment,
  type AttendanceUnitContext,
} from "@/lib/attendance";
import {
  fetchAttendanceEntriesForPeriod,
  fetchCandidateEntriesForPeriod,
  patchAttendanceEntryRows,
  replaceCandidateEntryRows,
} from "@/lib/attendance-fetch";
import { dropDaysAfterLeaving, isCurrentEmployee, leavingDay, SHEET_STATUSES } from "@/lib/attendance-roster-eligibility";
import {
  fetchAttendanceVersions,
  startAttendanceAmendment,
  setAmendmentStatus,
  diffAttendance,
  fetchLiveSnapshot,
  type AmendmentStatus,
  type AttendanceSnapshotEntry,
} from "@/lib/attendance-versions";

import {
  attendanceCodeForShift,
  fetchShiftHoursMap,
  overtimeDaysForShift,
  shiftHoursFor,
} from "@/lib/shift-hours";
import { resolvePayrollDayCount, type PayrollDayBaseLike } from "@/lib/payroll-days";

import { cn } from "@/lib/utils";
import { PhoneSheet, type DaySave } from "@/components/attendance/PhoneSheet";
import { everydayFirst } from "@/lib/phone-sheet";
import { MonthPreview } from "@/components/attendance/MonthPreview";
import { OtSheet } from "@/components/attendance/OtSheet";
import { PhoneSheetHead, type SheetPeriod } from "@/components/attendance/PhoneSheetHead";
import { otDuties, otHours, type OtUnit } from "@/lib/attendance-ot";
import { RoleScoreboard, RoleScoreChips } from "@/components/attendance/RoleScoreboard";
import { useMobileApp, usePhoneWidth } from "@/components/mobile/mobile-app";
import { useCurrentPermissions } from "@/lib/rbac";
import { CorrectionButton, CorrectionHistory } from "@/components/AttendanceCorrection";
import { useCorrectionState } from "@/lib/attendance-correction-api";
import {
  AttendanceCardSection,
  loadAttendanceProofFiles,
} from "@/components/AttendanceCardSection";
import { useCurrentUserRole } from "@/lib/use-current-user-role";

const searchSchema = z.object({
  month: z.coerce.number().min(0).max(11).optional().catch(undefined),
  year: z.coerce.number().min(2000).max(2100).optional().catch(undefined),
  start: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  end: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  /** 1 = open "Scan attendance" on arrival (phone quick action). */
  scan: z.coerce.number().optional().catch(undefined),
  /** 1 = open the period today falls in (daily marking), not the one named after this calendar month. */
  today: z.coerce.number().optional().catch(undefined),
});

/** One person found by the sheet's Add employee search. */
type MapCandidate = {
  id: string;
  full_name: string | null;
  employee_code: string | null;
  candidate_code: string | null;
  mobile: string | null;
  designation_id: string | null;
  preferred_joining_date: string | null;
  role_key: string | null;
  non_billable: boolean | null;
};

export const Route = createFileRoute("/admin/attendance/$unitId")({
  validateSearch: (s) => searchSchema.parse(s),
  head: () => ({
    meta: [
      { title: "Mark Attendance | Radiant Guard Services" },
      {
        name: "description",
        content: "Mark and review employee attendance for a selected unit and payroll period.",
      },
      { property: "og:title", content: "Mark Attendance | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Mark and review employee attendance for a selected unit and payroll period.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ActiveAttendancePage,
});

function ActiveAttendancePage() {
  const { unitId } = Route.useParams();
  const { start, end, month, year } = Route.useSearch();
  // A new page for every sheet: nothing picked, read or marked on one site or period may carry over to the next.
  // Months before December 2026 open here too, on the same sheet, filled from the old records.
  const ym = year !== undefined && month !== undefined ? ymOf(year, month) : end ? end.slice(0, 7) : null;
  return (
    <OldMonthGate client={unitId} ym={ym} what="attendance">
      <ActiveClientBoundary unitId={unitId}><MusterRollPage key={[unitId, start, end, month, year].join("|")} /></ActiveClientBoundary>
    </OldMonthGate>
  );
}

const NO_PEOPLE: ExpectedPerson[] = [];
const SERVICE_PROVIDER = {
  name: "Radiant Guard Services Pvt. Ltd.",
  address: "Office No. 818, 8th Floor, Clover Hills Plaza, NIBM Road, Pune. 411048",
};

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const ATTENDANCE_EMPLOYEE_STATUSES = ["active", "approved"] as const;
const NO_ENTRIES: EntryRow[] = [];
const NO_WO_RULES: Awaited<ReturnType<typeof fetchWeeklyOffRules>> = [];
const NO_CELLS: ReadonlySet<string> = new Set();

function daysInMonth(year: number, monthIdx0: number) {
  return new Date(year, monthIdx0 + 1, 0).getDate();
}

/** The last day of the period that is not in the future, else its first day. */
function latestDay(cells: Array<{ date: string }>, today: string) {
  return [...cells].reverse().find((cell) => cell.date <= today)?.date ?? cells[0]?.date ?? today;
}
function ymd(year: number, monthIdx0: number, day: number) {
  const m = String(monthIdx0 + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

async function downscaleImage(file: File, maxDim: number, quality: number): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(async () => {
    // Safari/HEIC fallback via <img>
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      return img as unknown as ImageBitmap;
    } finally {
      URL.revokeObjectURL(url);
    }
  });
  const w = (bitmap as ImageBitmap).width ?? (bitmap as unknown as HTMLImageElement).naturalWidth;
  const h = (bitmap as ImageBitmap).height ?? (bitmap as unknown as HTMLImageElement).naturalHeight;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const tw = Math.round(w * scale);
  const th = Math.round(h * scale);
  const canvas = document.createElement("canvas");
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unsupported");
  ctx.drawImage(bitmap as CanvasImageSource, 0, 0, tw, th);
  return canvas.toDataURL("image/jpeg", quality);
}

/** One photo of the muster, with its cleaned scan and quality verdict. */
type UploadPage = {
  name: string;
  /** Cleaned, perspective-corrected image. */
  dataUrl: string;
  /** Untouched photo, used when the person prefers the original. */
  originalDataUrl: string;
  cropped: boolean;
  quality: ScanQuality | null;
};

/**
 * Attendance register period = the contract's payroll window.
 * Standard windows (1 → 30/31) render the plain calendar month. Spanning
 * windows such as "26 to 25" render from day 26 of the previous month through
 * day 25 of the viewed month, so the register the client signs off matches the
 * payroll cut-off exactly. Dates are always taken from the real calendar, so
 * 30/31-day months and leap-year February stay exact.
 */
/**
 * Someone whose main client is elsewhere is saved here as a reliever posting even when added as Regular. Until the first
 * mark the sheet shows that ONE line the way it was added, not a regular and a reliever line side by side.
 */
function addedAsRegular(lines: UnitLine[], extraRows: ReadonlySet<string>, candidateId: string, l: UnitLine): boolean {
  if (!l.is_reliever) return false;
  const regularPosted = lines.some((x) => !x.is_reliever && x.designation_id === l.designation_id && (x.shift_hours ?? 0) === (l.shift_hours ?? 0));
  return !regularPosted && extraRows.has(rowKey(candidateId, l.designation_id ?? null, lineVariant(l.shift_hours, false)));
}

function buildPeriodCells(
  year: number,
  monthIdx: number,
  win?: { window_start_day: number; window_end_day: number } | null,
): Array<{ date: string; dayNum: number; monthIdx: number; year: number }> {
  const startDay = Math.max(1, Number(win?.window_start_day) || 1);
  const endDayRaw = Number(win?.window_end_day) || 0;
  const cells: Array<{ date: string; dayNum: number; monthIdx: number; year: number }> = [];

  // Same-month window (1 → 30/31): the full calendar month.
  if (startDay <= 1 || endDayRaw <= 0 || endDayRaw >= startDay) {
    const last = daysInMonth(year, monthIdx);
    for (let day = 1; day <= last; day += 1) {
      cells.push({ date: ymd(year, monthIdx, day), dayNum: day, monthIdx, year });
    }
    return cells;
  }

  // Spanning window (e.g. 26 → 25): previous month day `startDay` … this month day `endDay`.
  const prevMonthIdx = monthIdx === 0 ? 11 : monthIdx - 1;
  const prevYear = monthIdx === 0 ? year - 1 : year;
  const prevLast = daysInMonth(prevYear, prevMonthIdx);
  // Same first day as payrollPeriodForMonth: "29 to 28" starts on 1 March after a 28-day February.
  for (let day = Math.max(Math.min(startDay, prevLast), Math.min(endDayRaw, prevLast) + 1); day <= prevLast; day += 1) {
    cells.push({
      date: ymd(prevYear, prevMonthIdx, day),
      dayNum: day,
      monthIdx: prevMonthIdx,
      year: prevYear,
    });
  }
  const endDay = Math.min(endDayRaw, daysInMonth(year, monthIdx));
  for (let day = 1; day <= endDay; day += 1) {
    cells.push({ date: ymd(year, monthIdx, day), dayNum: day, monthIdx, year });
  }
  return cells;
}

function buildExactPeriodCells(start: string, end: string) {
  const cells: Array<{ date: string; dayNum: number; monthIdx: number; year: number }> = [];
  const cursor = new Date(`${start}T12:00:00`);
  const last = new Date(`${end}T12:00:00`);
  while (cursor <= last && cells.length < 62) {
    cells.push({
      date: ymd(cursor.getFullYear(), cursor.getMonth(), cursor.getDate()),
      dayNum: cursor.getDate(),
      monthIdx: cursor.getMonth(),
      year: cursor.getFullYear(),
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return cells;
}

function MusterRollPage() {
  const verifyReportRef = useRef<{ issues: unknown[] } | null>(null);
  const { unitId } = Route.useParams();
  const search = Route.useSearch();
  const now = new Date();
  const todayStr = ymd(now.getFullYear(), now.getMonth(), now.getDate());
  // A deep link with only start/end (from registers, payroll, invoices) names the
  // month by its period end, like the registers do — never today's month.
  const linkedEnd = /^\d{4}-\d{2}-\d{2}$/.test(String(search.end ?? "")) ? String(search.end) : null;
  const [year, setYear] = useState(search.year ?? (linkedEnd ? Number(linkedEnd.slice(0, 4)) : now.getFullYear()));
  const [monthIdx, setMonthIdx] = useState(search.month ?? (linkedEnd ? Number(linkedEnd.slice(5, 7)) - 1 : now.getMonth()));
  const [musterQuery, setMusterQuery] = useState("");

  type AttendanceUnitRow = {
    id: string;
    code: string | null;
    name: string | null;
    location: string | null;
    epf_cap_enabled: boolean | null;
    branch_id: string | null;
    customer_id: string | null;
    billing_state: string | null;
    ph_enabled: boolean | null;
    ph_multiplier: number | null;
    reporting_officers: unknown;
    shipping_address1: string | null;
    shipping_address2: string | null;
    shipping_city: string | null;
    shipping_district: string | null;
    shipping_state: string | null;
    shipping_pincode: string | null;
    billing_address1: string | null;
    billing_address2: string | null;
    billing_city: string | null;
    billing_district: string | null;
    billing_pincode: string | null;
  };

  const { data: unit } = useQuery({
    queryKey: ["attendance-unit", unitId],
    queryFn: async () => {
      const { data: raw, error } = await supabase
        .from("units")
        .select(
          "id, code, name, location, is_billable, epf_cap_enabled, branch_id, customer_id, billing_state, ph_enabled, ph_multiplier, ph_day_value, ph_excluded_candidate_ids, ph_excluded_days, reporting_officers, shipping_address1, shipping_address2, shipping_city, shipping_district, shipping_state, shipping_pincode, billing_address1, billing_address2, billing_city, billing_district, billing_pincode, customers(name, is_own_company)" as never,
        )
        .eq("id", unitId)
        .maybeSingle();
      if (error) throw error;
      // Customer name is embedded in the same read (was a second, sequential request).
      const withCustomer = (raw ?? null) as (AttendanceUnitRow & { customers?: { name?: string | null; is_own_company?: boolean | null } | null }) | null;
      if (!withCustomer) return null;
      const { customers, ...data } = withCustomer;
      return { ...(data as AttendanceUnitRow), customer_name: customers?.name ?? "", is_own_company: customers?.is_own_company === true };
    },
  });

  const publicHolidays = usePublicHolidays();
  const clientHolidays = useClientHolidays();
  const phQc = useQueryClient();
  const phToggle = useMutation({
    mutationFn: async (next: boolean) => {
      const { error } = await supabase
        .from("units")
        .update({ ph_enabled: next } as never)
        .eq("id", unitId);
      if (error) throw error;
      return next;
    },
    onSuccess: async (next) => {
      await logActivity({
        module: "Attendance",
        action: "update",
        entityType: "unit",
        entityId: unitId,
        entityLabel: (unit as { code?: string } | null)?.code ?? unitId,
        before: { ph_enabled: !next },
        after: { ph_enabled: next },
      });
      await phQc.invalidateQueries({ queryKey: ["attendance-unit", unitId] });
      toast.success(`PH turned ${next ? "on" : "off"} for this client`);
    },
    onError: (e) => toast.error(errorText(e, "Could not change PH setting")),
  });
  const phEnabled = Boolean(
    (unit as { ph_enabled?: boolean | null } | null | undefined)?.ph_enabled,
  );
  // Employees excluded from this unit's public-holiday credit (e.g. Head Guard).
  const phExcluded = useMemo(
    () =>
      new Set(
        ((unit as { ph_excluded_candidate_ids?: string[] | null } | null | undefined)?.ph_excluded_candidate_ids ?? []).map(String),
      ),
    [unit],
  );
  const [phEmpOpen, setPhEmpOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  // Single holiday dates the user switched PH off for, as "candidateId|YYYY-MM-DD".
  const phDayOff = useMemo(
    () => new Set(((unit as { ph_excluded_days?: string[] | null } | null | undefined)?.ph_excluded_days ?? []).map(String)),
    [unit],
  );
  // Read again just before writing, so a colleague's change for someone else is not lost.
  const savedPhList = async (column: "ph_excluded_days" | "ph_excluded_candidate_ids"): Promise<string[]> => {
    const { data, error } = await supabase.from("units").select(column as never).eq("id", unitId).single();
    if (error) throw error;
    return ((data as unknown as Record<string, string[] | null>)[column] ?? []).map(String);
  };
  const phDayToggle = useMutation({
    mutationFn: async ({ candidateId, date, off }: { candidateId: string; date: string; off: boolean }) => {
      const key = `${candidateId}|${date}`;
      const next = new Set(await savedPhList("ph_excluded_days"));
      if (off) next.add(key);
      else next.delete(key);
      const { error } = await supabase
        .from("units")
        .update({ ph_excluded_days: Array.from(next) } as never)
        .eq("id", unitId);
      if (error) throw error;
      return { candidateId, date, off };
    },
    onSuccess: async ({ candidateId, date, off }) => {
      await logActivity({
        module: "Attendance",
        action: "update",
        entityType: "unit",
        entityId: unitId,
        entityLabel: (unit as { code?: string } | null)?.code ?? unitId,
        before: { ph_employee: candidateId, date, ph: off ? "on" : "off" },
        after: { ph_employee: candidateId, date, ph: off ? "off" : "on" },
      });
      await phQc.invalidateQueries({ queryKey: ["attendance-unit", unitId] });
      toast.success(off ? `PH removed for ${date}` : `PH added back for ${date}`);
    },
    onError: (e) => toast.error(errorText(e, "Could not change PH for this date")),
  });
  const phEmpToggle = useMutation({
    mutationFn: async ({ candidateId, exclude }: { candidateId: string; exclude: boolean }) => {
      const next = new Set(await savedPhList("ph_excluded_candidate_ids"));
      if (exclude) next.add(candidateId);
      else next.delete(candidateId);
      const { error } = await supabase
        .from("units")
        .update({ ph_excluded_candidate_ids: Array.from(next) } as never)
        .eq("id", unitId);
      if (error) throw error;
      return { candidateId, exclude };
    },
    onSuccess: async ({ candidateId, exclude }) => {
      await logActivity({
        module: "Attendance",
        action: "update",
        entityType: "unit",
        entityId: unitId,
        entityLabel: (unit as { code?: string } | null)?.code ?? unitId,
        before: { ph_for_employee: candidateId, ph: exclude ? "on" : "off" },
        after: { ph_for_employee: candidateId, ph: exclude ? "off" : "on" },
      });
      await phQc.invalidateQueries({ queryKey: ["attendance-unit", unitId] });
      toast.success(exclude ? "PH removed for this employee" : "PH restored for this employee");
    },
    onError: (e) => toast.error(errorText(e, "Could not change PH for this employee")),
  });
  const phMultiplier =
    Number((unit as { ph_multiplier?: number | null } | null | undefined)?.ph_multiplier ?? 1) || 1;
  // Per-unit duty value of one PH-marked day. NULL = use the PH code's day_value.
  const unitPhDayValueRaw = (unit as { ph_day_value?: number | string | null } | null | undefined)
    ?.ph_day_value;
  // PH switched off for this client → a PH mark counts 0 days.
  const unitPhDayValue = !phEnabled
    ? 0
    : unitPhDayValueRaw == null || Number.isNaN(Number(unitPhDayValueRaw))
      ? null
      : Number(unitPhDayValueRaw);

  // Roster reads start with the page (they need only unitId); the site row
  // (unit-scope context, billable filter) is applied once it arrives.
  const {
    data: rosterRaw,
    isLoading: rosterRawLoading,
    error: rosterError,
  } = useQuery({
    queryKey: ["attendance-roster-v5", unitId],
    queryFn: async () => {
      const rosterSelect =
        "id, employee_code, full_name, designation_id, preferred_joining_date, offboarded_at, date_of_birth, is_enabled, status, role_key, non_billable";

      // Independent reads run together; the designation names come from the
      // shared reference cache. The site row is the `unit` query this one
      // waits for (it was read a second time here).
      const designationsP = getReference<{ id: string; name: string | null }>("designations");
      designationsP.catch(() => {});
      const [
        { data: prim, error: primError },
        { data: links, error: linksError },
        { data: scopeAssignments, error: scopeAssignmentsError },
      ] = await Promise.all([
        supabase
          .from("candidates")
          .select(rosterSelect)
          .eq("unit_id", unitId)
          .in("status", [...SHEET_STATUSES]),
        supabase
          .from("candidate_units")
          .select("id, candidate_id, is_reliever, is_primary, designation_id, shift_hours" as "candidate_id, is_reliever, designation_id")
          .eq("unit_id", unitId),
        supabase
          .from("employee_scope_assignments")
          .select("candidate_id, scope_type, scope_id")
          .eq("scope_type", "unit")
          .eq("scope_id", unitId),
      ]);
      if (primError) throw primError;
      if (linksError) throw linksError;
      if (scopeAssignmentsError) throw scopeAssignmentsError;
      // Everyone scoped to THIS unit; whether scopes apply is decided once the
      // site row is known (no site row = no unit context = no scopes, as before).
      const unitScopeIds = new Set<string>();
      for (const assignment of (scopeAssignments ?? []) as AttendanceScopeAssignment[]) {
        if (assignment.scope_type === "unit" && assignment.scope_id === unitId) unitScopeIds.add(assignment.candidate_id);
      }
      // Superset of the secondary people (links ∪ unit scopes); narrowed to the
      // exact original set when the roster is built.
      const secondaryIds = Array.from(
        new Set([...(links ?? []).map((l) => l.candidate_id), ...unitScopeIds]),
      );
      let extra: typeof prim = [];
      if (secondaryIds.length) {
        const { data, error } = await supabase
          .from("candidates")
          .select(rosterSelect)
          .in("id", secondaryIds)
          .in("status", [...SHEET_STATUSES]);
        if (error) throw error;
        extra = data ?? [];
      }
      const designations = await designationsP;
      return { prim: prim ?? [], extra: extra ?? [], links: links ?? [], unitScopeIds, designations };
    },
    enabled: Boolean(unitId),
  });
  type RosterRaw = NonNullable<typeof rosterRaw>;

  const rosterMapped = useMemo(() => {
    if (!rosterRaw || unit === undefined) return undefined;
    const { prim, links, designations } = rosterRaw as RosterRaw;
    const context: AttendanceUnitContext | null = unit
      ? {
          id: (unit as { id: string }).id,
          branch_id: (unit as { branch_id: string | null }).branch_id,
          customer_id: (unit as { customer_id: string | null }).customer_id,
          billing_state: (unit as { billing_state: string | null }).billing_state,
        }
      : null;
    // Only people explicitly scoped to THIS unit. Branch / customer / state
    // scopes on field officers are oversight markers — they must not pull
    // unrelated people into another unit's muster roll.
    const scopeIds = context && context.id === unitId ? rosterRaw.unitScopeIds : new Set<string>();
    const secondarySet = new Set<string>([...links.map((l) => l.candidate_id), ...scopeIds]);
    const extra = rosterRaw.extra.filter((c) => secondarySet.has(c.id));
    const all = [...(prim ?? []), ...(extra ?? [])];
    const dedup = Array.from(new Map(all.map((c) => [c.id, c])).values());
    // A guard can be deployed at several units at once — there is no "home unit".
    // Anyone assigned to this unit (own unit_id, a regular candidate_units link, or
    // a unit scope) is a regular deployed line. Only people HR added ad-hoc from the
    // muster search carry is_reliever = true on the link: those are (R) lines and are
    // tracked as overtime only.
    const relieverLinks = new Set(
      ((links ?? []) as Array<{ candidate_id: string; is_reliever?: boolean | null }>)
        .filter((l) => l.is_reliever === true)
        .map((l) => l.candidate_id),
    );
    const assignedIds = new Set<string>([
      ...(prim ?? []).map((c) => c.id),
      ...((links ?? []) as Array<{ candidate_id: string; is_reliever?: boolean | null }>)
        .filter((l) => l.is_reliever !== true)
        .map((l) => l.candidate_id),
      ...scopeIds,
    ]);
    const homeMapped = new Set(Array.from(assignedIds).filter((id) => !relieverLinks.has(id)));

    // The designation a person fills AT THIS UNIT comes from the unit mapping
    // (contracted role slot), not from their master record. "Security guard" is
    // a role; the designation drives salary and the payroll-day cap.
    const linesByCandidate = new Map<string, UnitLine[]>();
    for (const l of (links ?? []) as Array<UnitLine & { candidate_id: string }>) {
      const arr = linesByCandidate.get(l.candidate_id) ?? [];
      arr.push({
        id: l.id,
        designation_id: l.designation_id ?? null,
        shift_hours: l.shift_hours ?? null,
        is_reliever: l.is_reliever === true,
        is_primary: l.is_primary === true,
      });
      linesByCandidate.set(l.candidate_id, arr);
    }
    const unitDesigByCandidate = new Map<string, string>();
    for (const l of (links ?? []) as Array<{
      candidate_id: string;
      designation_id?: string | null;
    }>) {
      if (l.designation_id) unitDesigByCandidate.set(l.candidate_id, l.designation_id);
    }

    const desigIds = Array.from(
      new Set([
        ...dedup.map((c) => c.designation_id).filter(Boolean),
        ...unitDesigByCandidate.values(),
      ]),
    ) as string[];
    const wantDesig = new Set(desigIds);
    const desigs = designations.filter((d) => wantDesig.has(d.id));
    const dMap = new Map(desigs.map((d) => [d.id, d.name]));

    const mappedEmployees = dedup
      .map((c) => {
        const isNonBillable =
          isNonBillableRoleKey(c.role_key) ||
          (c as { non_billable?: boolean }).non_billable === true;
        const effectiveDesignationId =
          unitDesigByCandidate.get(c.id) ?? (c.designation_id as string | null);
        const designationName =
          (effectiveDesignationId && dMap.get(effectiveDesignationId)) || "";
        return {
          id: c.id,
          employee_code: c.employee_code || "",
          full_name: c.full_name || "",
          designation_id: effectiveDesignationId,
          designation: designationName,
          employee_type: classifyAttendanceEmployee(c.role_key, designationName),
          doj: c.preferred_joining_date || "",
          left_on: leavingDay(c) ?? "",
          has_left: !isCurrentEmployee(c),
          // A secondary billable posting at this unit (unit mapping with a
          // billable designation) puts non-billable staff on this muster too.
          is_non_billable:
            isNonBillable &&
            !(
              unitDesigByCandidate.has(c.id) &&
              !/field[\s-]*officer/i.test(dMap.get(unitDesigByCandidate.get(c.id)!) || "")
            ),
          is_home_mapped: homeMapped.has(c.id),
          is_reliever: relieverLinks.has(c.id) && !homeMapped.has(c.id),
          role_key: (c.role_key || "").toLowerCase(),
          lines: linesByCandidate.get(c.id) ?? [],
        };
      })

      .sort((a, b) =>
        (a.employee_code || a.full_name).localeCompare(b.employee_code || b.full_name),
      );

    return mappedEmployees;
  }, [rosterRaw, unit, unitId]);
  // Muster rolls are billable-only for client units. Non-billable staff
  // (field officers, branch managers, HR, etc.) only appear on the
  // Radiant home-unit muster (UN-RGS-PUNE), where their payroll lives —
  // unless they have attendance saved on a billable line here (see `employees`):
  // payroll and the invoice bill those lines, so the sheet must show them too.
  const unitIsNonBillable = (unit as { is_billable?: boolean | null } | null)?.is_billable === false;
  const rosterEmployees = useMemo(
    () => rosterMapped?.filter((c) => !c.has_left && (!c.is_non_billable || unitIsNonBillable)),
    [rosterMapped, unitIsNonBillable],
  );
  const isLoading = rosterRawLoading || (rosterRaw !== undefined && unit === undefined);

  // Contract effective for the viewed month: payroll window + designations
  // available on this unit. Prefer the latest contract that overlaps the
  // register period; an older still-active record must not override a renewal.
  const { data: contractInfo, isLoading: contractInfoLoading } = useQuery({
    queryKey: ["attendance-contract", unitId, year, monthIdx, search.start ?? "", search.end ?? ""],
    queryFn: async () => {
      const viewedMonthStart = search.start ?? ymd(year, monthIdx, 1);
      const viewedMonthEnd = search.end ?? ymd(year, monthIdx, daysInMonth(year, monthIdx));
      const { data: contracts, error } = await supabase
        .from("client_contracts")
        // The contract's lines come embedded in the same read (was a second,
        // sequential request), in the same sort order.
        .select("id, payroll_window_id, start_date, end_date, status, record_type, contract_resources(id, designation_id, quantity, sort_order, payroll_day_base_id, billing_day_base_id)" as "id, payroll_window_id, start_date, end_date, status, record_type")
        .eq("unit_id", unitId)
        .eq("record_type", "client")
        // An expired contract still rules the months it covered (same choice as payroll and the invoice).
        .in("status", ["active", "expired"])
        .lte("start_date", viewedMonthEnd)
        .or(`end_date.is.null,end_date.gte.${viewedMonthStart}`)
        .order("start_date", { ascending: false })
        .order("status", { ascending: true })
        .order("created_at", { ascending: false })
        .order("sort_order" as "start_date", { ascending: true, referencedTable: "contract_resources" })
        .limit(1);
      if (error) throw error;
      const winId = contracts?.[0]?.payroll_window_id;
      const startDate = contracts?.[0]?.start_date ?? null;
      const contractId = contracts?.[0]?.id ?? null;

      type Win = {
        id: string;
        label: string | null;
        window_start_day: number;
        window_end_day: number;
      };
      // Payroll windows, day bases and designation names are master tables:
      // served from the shared reference cache, in parallel with the
      // contract lines below (they used to be three more sequential reads).
      const winP = winId
        ? getReference<Record<string, unknown>>("payrollWindows").then((rows) => {
            const w = rows.find((r) => r.id === winId);
            return w ? ({ id: w.id, label: w.label, window_start_day: w.window_start_day, window_end_day: w.window_end_day } as Win) : null;
          })
        : Promise.resolve(null);
      winP.catch(() => {});

      let resources: Array<{
        designationId: string;
        designationName: string;
        quantity: number;
        payrollDayBase: (PayrollDayBaseLike & { weeklyOffTopUp?: boolean }) | null;
        /** Billing days choice (invoice) — only to explain on the sheet what the invoice does. */
        billingDayBase?: { method: string; fixedDays: number | null; weeklyOffTopUp: boolean } | null;
      }> = [];
      if (contractId) {
        const r = (contracts?.[0] as { contract_resources?: Array<Record<string, unknown>> | null } | undefined)?.contract_resources;
        const rows = (r ?? []).filter((x) => x.designation_id) as Array<{
          id?: string;
          designation_id: string;
          quantity: number | null;
          payroll_day_base_id: string | null;
          billing_day_base_id?: string | null;
        }>;
        // Payroll days follow the rate in force for this period (a dated rate may carry its own days
        // choice, e.g. L&T from 21-Nov-2026), same as payroll and the invoice.
        const resIds = rows.map((x) => x.id).filter(Boolean) as string[];
        if (resIds.length) {
          const { data: revs, error: revsErr } = await supabase
            .from("contract_rate_revisions" as never)
            .select("resource_id, effective_from, effective_to, payroll_day_base_id, billing_day_base_id")
            .in("resource_id", resIds)
            .in("status", ["approved", "expired"])
            .lte("effective_from", viewedMonthEnd);
          if (revsErr) throw revsErr;
          const inForce = new Map<string, { effective_from: string; payroll_day_base_id: string | null; billing_day_base_id?: string | null }>();
          for (const v of (revs ?? []) as Array<{ resource_id: string; effective_from: string; effective_to: string | null; payroll_day_base_id: string | null; billing_day_base_id?: string | null }>) {
            if (v.effective_to && v.effective_to < viewedMonthEnd) continue;
            const cur = inForce.get(v.resource_id);
            if (!cur || v.effective_from > cur.effective_from) inForce.set(v.resource_id, v);
          }
          for (const x of rows) {
            const v = x.id ? inForce.get(x.id) : undefined;
            if (v?.payroll_day_base_id) x.payroll_day_base_id = v.payroll_day_base_id;
            if (v?.billing_day_base_id) x.billing_day_base_id = v.billing_day_base_id;
          }
        }
        const qtyById = new Map<string, number>();
        const pdbIdByDesig = new Map<string, string>();
        const bdbIdByDesig = new Map<string, string>();
        const orderedIds: string[] = [];
        for (const row of rows) {
          if (!qtyById.has(row.designation_id)) orderedIds.push(row.designation_id);
          qtyById.set(
            row.designation_id,
            (qtyById.get(row.designation_id) ?? 0) + roleQuantity(row.quantity),
          );
          if (row.payroll_day_base_id && !pdbIdByDesig.has(row.designation_id)) {
            pdbIdByDesig.set(row.designation_id, String(row.payroll_day_base_id));
          }
          if (row.billing_day_base_id && !bdbIdByDesig.has(row.designation_id)) bdbIdByDesig.set(row.designation_id, String(row.billing_day_base_id));
        }
        const pdbById = new Map<string, PayrollDayBaseLike & { weeklyOffTopUp?: boolean }>();
        const pdbIds = Array.from(new Set(pdbIdByDesig.values()));
        if (pdbIds.length) {
          const wantPdb = new Set(pdbIds);
          const bases = (await getReference<Record<string, unknown>>("payrollDayBases")).filter((b) => wantPdb.has(String(b.id)));
          for (const b of bases) {
            pdbById.set(String(b.id), {
              method: String(b.method) as PayrollDayBaseLike["method"] | "fixed_annual_average",
              fixedDays: b.fixed_days == null ? null : Number(b.fixed_days),
              capsPresent: b.caps_present !== false,
              weeklyOffTopUp: b.weekly_off_top_up === true,
              weeklyOffDay: b.weekly_off_day == null ? null : Number(b.weekly_off_day),
              includedWeekdays: Array.isArray(b.included_weekdays)
                ? (b.included_weekdays as unknown[])
                    .map((n) => Number(n))
                    .filter((n) => n >= 0 && n <= 6)
                : null,
            });
          }
        }
        // Billing days choices (a money reference: people without it simply get no invoice note).
        const bdbById = new Map<string, { method: string; fixedDays: number | null; weeklyOffTopUp: boolean }>();
        if (bdbIdByDesig.size) {
          const want = new Set(bdbIdByDesig.values());
          const bases = await getReference<Record<string, unknown>>("billingDayBases").catch(() => [] as Record<string, unknown>[]);
          for (const b of bases) if (want.has(String(b.id))) bdbById.set(String(b.id), { method: String(b.method ?? ""), fixedDays: b.fixed_days == null ? null : Number(b.fixed_days), weeklyOffTopUp: b.weekly_off_top_up === true });
        }
        if (orderedIds.length) {
          const wantDesig = new Set(orderedIds);
          const ds = (await getReference<{ id: string; name: string | null }>("designations")).filter((d) => wantDesig.has(d.id));
          const nameById = new Map(ds.map((d) => [d.id, d.name]));
          resources = orderedIds.map((id) => ({
            designationId: id,
            designationName: nameById.get(id) ?? "—",
            quantity: qtyById.get(id) ?? 1,
            payrollDayBase: pdbById.get(pdbIdByDesig.get(id) ?? "") ?? null,
            billingDayBase: bdbById.get(bdbIdByDesig.get(id) ?? "") ?? null,
          }));
        }
      }
      const win = await winP;
      return { window: win, startDate, contractId, resources };
    },
    enabled: Boolean(unitId),
    // Payroll Days limit must always reflect the latest contract edit.
    staleTime: 0,
    refetchOnMount: "always",
  });
  const payrollWindow = contractInfo?.window ?? null;
  const contractStartDate = contractInfo?.startDate ?? null;
  const contractDesignations = contractInfo?.resources ?? [];

  // A 21-to-20 site is already in its next period from the 21st, while the calendar month still names the
  // finished one. Both stay one tap apart, and picking a month always moves the dates too.
  const navigate = Route.useNavigate();
  const sheetWindow = { windowStartDay: Number(payrollWindow?.window_start_day) || 1, windowEndDay: Number(payrollWindow?.window_end_day) || 31 };
  const running = runningPeriod(sheetWindow, now);
  const showPeriod = (y: number, m: number, dates?: { start: string; end: string }) => {
    setYear(y);
    setMonthIdx(m);
    void navigate({ search: (prev) => ({ ...prev, today: undefined, year: y, month: m, start: dates?.start, end: dates?.end }), replace: true });
  };
  const { data: oldMonths = [] } = useOldMonths(unitId);
  const isOldOne = (y: number, m: number) => oldMonths.some((o) => o.y === y && o.m === m + 1);
  const pickMonth = (y: number, m: number) => {
    const late = y > running.year || (y === running.year && m > running.monthIdx);
    if (late || (y === running.year && m === running.monthIdx)) showPeriod(running.year, running.monthIdx, running);
    else showPeriod(y, m);
  };
  const phone = usePhoneWidth();
  // A phone opens on today's days unless the link names a period.
  const openToday = Boolean(search.today) || (phone && !search.start && search.month === undefined);
  useEffect(() => {
    if (openToday && contractInfo) showPeriod(running.year, running.monthIdx, running);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openToday, contractInfo]);

  const periodCells = useMemo(
    () =>
      search.start && search.end
        ? buildExactPeriodCells(search.start, search.end)
        : buildPeriodCells(year, monthIdx, payrollWindow ?? null),
    [year, monthIdx, payrollWindow, search.start, search.end],
  );
  const dayCount = periodCells.length;
  const periodStart = periodCells[0]?.date ?? ymd(year, monthIdx, 1);
  const periodEnd =
    periodCells[periodCells.length - 1]?.date ?? ymd(year, monthIdx, daysInMonth(year, monthIdx));
  // The dates are only right once the contract's payroll window is read. Everything kept per period waits for that,
  // otherwise the calendar month was read first and the real period (21 to 20) all over again.
  const periodKnown = Boolean(search.start && search.end) || !contractInfoLoading;
  const periodUnitId = periodKnown ? unitId : "";

  // Contract switch: count Weekly Off (WO) as paid Present days in this period.
  const { data: woAsPresent = false } = useQuery({
    queryKey: ["attendance-wo-as-present", unitId, periodStart, periodEnd],
    enabled: Boolean(periodUnitId),
    queryFn: async () => {
      // Same contract as the payroll engine and the invoice (an expired contract still rules its own months).
      const contract = await fetchPeriodContract<{ wo_as_present?: boolean }>(unitId, periodStart, periodEnd, "wo_as_present");
      return Boolean(contract?.wo_as_present);
    },
  });

  // Role switch "Weekly off is paid" (Salary side): the sheet counts what payroll pays.
  const { data: woRules = NO_WO_RULES } = useQuery({
    queryKey: ["attendance-wo-role-rules", contractInfo?.contractId, periodStart, periodEnd],
    enabled: Boolean(periodUnitId && contractInfo?.contractId),
    staleTime: 0,
    queryFn: () => fetchWeeklyOffRules(contractInfo!.contractId!, periodStart, periodEnd, "salary"),
  });

  // ---- Period roster -----------------------------------------------------
  // People appear once they have attendance for these dates, are added by hand, or — while the sheet is
  // still being filled — because this was their main client last month (`expectedPeople`, a suggestion
  // that is never saved). Plain unit mappings never pre-fill a month.
  const entriesQK = ["attendance-entries-v4", unitId, periodStart, periodEnd];
  const sheetKey = sheetKeyOf({ unitId, periodStart, periodEnd });
  const { data: savedEntries = NO_ENTRIES, isSuccess: entriesLoaded, dataUpdatedAt: entriesReadAt } = useQuery({
    queryKey: entriesQK,
    queryFn: async () => {
      return fetchAttendanceEntriesForPeriod({
        unitId,
        start: periodStart,
        end: periodEnd,
      }) as Promise<EntryRow[]>;
    },
    enabled: Boolean(periodUnitId),
    // Contract Payroll Days edits re-shape stored attendance; never show a
    // cached copy from before the edit.
    refetchOnMount: "always",
  });
  // Days saved after someone's leaving date never count (payroll and invoice
  // drop them the same way); the red strip lists them.
  const entries = useMemo(
    () => dropDaysAfterLeaving(savedEntries, (rosterRaw ? [...rosterRaw.prim, ...rosterRaw.extra] : [])),
    [savedEntries, rosterRaw],
  );
  // Sheet rows whose written name / ID is not the employee the ID belongs to ("!" on the row).
  const nameMismatchQK = nameMismatchQueryKey(unitId, periodStart, periodEnd);
  const { data: nameMismatchRows = [] } = useQuery({
    queryKey: nameMismatchQK,
    queryFn: () => fetchNameMismatches(unitId, periodStart, periodEnd),
    enabled: Boolean(periodUnitId),
  });
  const nameMismatchByCandidate = useMemo(
    () => new Map(nameMismatchRows.map((r) => [r.candidate_id, r])),
    [nameMismatchRows],
  );
  const recordNameChecks = async (checks: NameCheck[]): Promise<NameCheck[]> => {
    if (!checks.length) return [];
    try {
      const bad = await saveNameChecks({ unitId, periodStart, periodEnd, checks });
      await queryClient.invalidateQueries({ queryKey: nameMismatchQK });
      return bad;
    } catch (e) {
      toast.warning(`Name check could not be saved: ${errorText(e, "try again")}`);
      return [];
    }
  };
  // Owner 23-Dec: a scanned row saved to the wrong person moves, every day of it, to the right one.
  const movePersonAttendance = async (fromId: string, toId: string) => {
    try {
      if (attendanceUploads.activeFor(sheetKey)) throw new Error("A sheet is being read into this attendance. Wait for it to finish.");
      const { data, error } = await supabase.rpc("attendance_move_person" as never, {
        _unit_id: unitId,
        _period_start: periodStart,
        _period_end: periodEnd,
        _from: fromId,
        _to: toId,
      } as never);
      if (error) throw error;
      setManualRosterIds((prev) => {
        const next = new Set(prev).add(toId);
        next.delete(fromId);
        return next;
      });
      setExtraRows((prev) => new Set(Array.from(prev).filter((k) => !k.startsWith(fromId))));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: entriesQK }),
        queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] }),
        queryClient.invalidateQueries({ queryKey: nameMismatchQK }),
      ]);
      const moved = (queryClient.getQueryData(entriesQK) ?? []) as Array<{ candidate_id: string; is_reliever?: boolean | null }>;
      const asOt = moved.some((e) => e.candidate_id === toId && e.is_reliever);
      toast.success(
        `Moved ${Number(data) || 0} day${Number(data) === 1 ? "" : "s"} to the chosen employee${asOt ? " — counted as OT here, because they are a reliever at this site" : ""}`,
      );
      logActivity({
        module: "Attendance",
        action: "update",
        entityType: "muster_line",
        entityId: toId,
        entityLabel: `Changed employee: ${Number(data) || 0} days moved for ${periodStart} → ${periodEnd} @ ${unit?.name ?? unitId}`,
      });
    } catch (e) {
      toast.error(errorText(e, "Could not move the attendance").replace(/^MOVE_CLASH:\s*/, ""));
      throw e;
    }
  };
  /**
   * Compare the attached sheet's names with the people saved here (owner 24-Dec). Reads only —
   * attendance never changes. Runs by itself when a sheet is attached without a scan.
   */
  const checkNamesWithCard = async () => {
    const people = Array.from(
      new Map([
        // Disabled / unmapped people with days saved here are on the sheet too, though not on the muster.
        ...hiddenPeople.map((p) => [p.id, { candidateId: p.id, name: p.full_name, code: p.employee_code, designationId: null as string | null, designationName: null as string | null }] as const),
        ...musterRows
          .filter((m) => !m.vacant && Boolean(m.candidateId))
          .map((m) => [m.candidateId, { candidateId: m.candidateId, name: m.emp.full_name ?? null, code: m.emp.employee_code ?? null, designationId: m.designationId ?? null, designationName: m.designationName ?? null }] as const),
      ]).values(),
    );
    if (!people.length) {
      toast.info("Nobody is saved on this sheet yet, so there are no names to compare");
      return;
    }
    const byId = new Map(
      people.map((m) => [
        m.candidateId,
        { id: m.candidateId, name: m.name, code: m.code },
      ]),
    );
    const progress = toast.loading("Comparing names with the attendance sheet…");
    try {
      const files = await loadAttendanceProofFiles(unitId, periodStart, periodEnd);
      const checks: NameCheck[] = [];
      const images: File[] = [];
      for (const f of files) {
        const file = new File([f.bytes], f.name, { type: f.mime });
        if (/pdf/i.test(f.mime) || /\.pdf$/i.test(f.name)) {
          const { pdfToImageFiles } = await import("@/lib/pdf-pages");
          images.push(...(await pdfToImageFiles(file)));
        } else if (/^image\//i.test(f.mime) || /\.(png|jpe?g|jfif|webp)$/i.test(f.name)) images.push(file);
        else {
          const XLSX = await import("xlsx");
          const wb = XLSX.read(f.bytes);
          for (const tab of wb.SheetNames)
            checks.push(
              ...namesFromSheetRows(
                XLSX.utils.sheet_to_json(wb.Sheets[tab], { header: 1, raw: true, defval: null }),
                Array.from(byId.values()),
              ),
            );
        }
      }
      for (const image of images) {
        const result = await extractAttendanceViaApi({
          imageDataUrl: await downscaleImage(image, 2200, 0.92),
          dates: periodCells.map((c) => c.date),
          codes: codes.map((c) => ({ code: c.code, label: c.label })),
          employees: people.map((m) => ({
            id: m.candidateId,
            name: m.name ?? "",
            employee_code: m.code,
            designation: m.designationName,
            designation_id: m.designationId ?? "",
            shift_hours: shiftHoursFor(shiftMap, unitId, m.designationId ?? null, m.candidateId),
          })),
        });
        for (const n of result.sheet_names ?? []) {
          const person = byId.get(n.candidate_id);
          if (person) checks.push(toCheck(person, n.name, n.code));
        }
      }
      if (!checks.length) throw new Error("No names could be read from the attached sheet");
      const bad = await recordNameChecks(checks);
      (bad.length ? toast.warning : toast.success)(nameCheckMessage(checks, people.length), {
        id: progress,
        duration: 8000,
      });
    } catch (e) {
      toast.error(errorText(e, "Could not compare the names. Please try again."), { id: progress });
    }
  };
  const clearNameFlag = async (id: string) => {
    try {
      await clearNameMismatch(id);
      await queryClient.invalidateQueries({ queryKey: nameMismatchQK });
      toast.success("Marked as the same person");
    } catch (e) {
      toast.error(errorText(e, "Could not clear the mark"));
    }
  };
  const { canAction } = useCurrentPermissions();
  const canApprove = canAction("attendance", "approve", "approve");
  const canMark = canAction("attendance", "mark", "edit");
  const canUpload = canAction("attendance", "upload", "edit");
  const canSubmit = canAction("attendance", "submit", "edit");
  const canReopen = canAction("attendance", "reopen", "approve");
  const canAmend = canAction("attendance", "amend", "approve");

  type SheetStatus = "draft" | "submitted" | "approved" | "rejected";
  type SheetRow = {
    id: string;
    status: SheetStatus;
    rejection_reason: string;
    review_proof_url: string | null;
    submitted_by: string | null;
    current_version: number | null;
    amendment_status: AmendmentStatus | null;
  };
  const sheetQK = ["attendance-sheet", unitId, periodStart, periodEnd];
  const { data: sheet, isSuccess: sheetLoaded } = useQuery({
    queryKey: sheetQK,
    queryFn: async (): Promise<SheetRow | null> => {
      const { data, error } = await supabase
        .from("attendance_sheets" as never)
        .select(
          "id, status, rejection_reason, review_proof_url, submitted_by, current_version, amendment_status",
        )
        .eq("unit_id", unitId)
        .eq("period_start", periodStart)
        .eq("period_end", periodEnd)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as SheetRow | null;
    },
    enabled: Boolean(periodUnitId && periodStart && periodEnd),
  });
  const status: SheetStatus = sheet?.status ?? "draft";
  const currentVersion = Math.max(1, Number(sheet?.current_version) || 1);
  const amendment: AmendmentStatus = (sheet?.amendment_status ?? "none") as AmendmentStatus;

  // FO/admin edit when draft or rejected. Approver may also edit inline while
  // the sheet is submitted (HR can fix in place instead of bouncing back).
  // An open amendment (v2+) is editable again even though the sheet is approved.
  const editable = attendanceSheetEditable({ status, amendment }, { canMark, canApprove });

  // People added to this period by hand (slot mapping / add line item) before
  // any attendance exists for them. Cleared when the period or unit changes.
  const [manualRosterIds, setManualRosterState] = useState<Set<string>>(() => new Set<string>());
  // Added but not marked yet: kept on this device, so a refresh does not lose the name before the first mark.
  const addedKey = `radiant.muster.added.${unitId}.${periodStart}`;
  const setManualRosterIds = (change: (prev: Set<string>) => Set<string>) =>
    setManualRosterState((prev) => {
      const next = change(prev);
      try {
        localStorage.setItem(addedKey, JSON.stringify([...next]));
      } catch {
        // private window: the name stays until the page closes
      }
      return next;
    });
  useEffect(() => {
    try {
      setManualRosterState(new Set(JSON.parse(localStorage.getItem(addedKey) ?? "[]") as string[]));
    } catch {
      setManualRosterState(new Set());
    }
  }, [unitId, periodStart, periodEnd, addedKey]);
  const takesNames = Boolean(contractInfo?.contractId) && entriesLoaded && sheetLoaded && sheetTakesNames({ editable, status, periodEnd, today: todayStr, marks: entries.length });
  const { data: expectedPeople = NO_PEOPLE } = useQuery({
    queryKey: ["attendance-expected-people", unitId, periodStart, periodEnd],
    enabled: Boolean(periodUnitId) && takesNames,
    queryFn: () => fetchExpectedPeople(unitId, periodStart, periodEnd),
  });
  const removedKey = `radiant.muster.removed.${unitId}.${periodStart}`;
  const [removedNames, setRemovedNames] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    try {
      setRemovedNames(new Set(JSON.parse(localStorage.getItem(removedKey) ?? "[]") as string[]));
    } catch {
      setRemovedNames(new Set());
    }
  }, [removedKey]);
  const keepRemoved = (next: ReadonlySet<string>) => {
    setRemovedNames(next);
    try {
      localStorage.setItem(removedKey, JSON.stringify([...next]));
    } catch {
      // private window: the choice lasts until the page closes
    }
  };
  const expectedById = useMemo(() => new Map(takesNames ? expectedPeople.map((x) => [x.candidate_id, x]) : []), [expectedPeople, takesNames]);
  const markedIds = useMemo(() => new Set((entries as EntryRow[]).map((e) => e.candidate_id)), [entries]);
  /** Listed from last month, nothing marked yet. */
  const suggestedIds = useMemo(
    () => new Set([...expectedById.values()].filter((x) => x.listed && !markedIds.has(x.candidate_id) && !manualRosterIds.has(x.candidate_id) && !removedNames.has(x.candidate_id)).map((x) => x.candidate_id)),
    [expectedById, markedIds, manualRosterIds, removedNames],
  );
  const periodRosterIds = useMemo(() => new Set([...markedIds, ...(editable ? manualRosterIds : []), ...suggestedIds]), [markedIds, manualRosterIds, suggestedIds, editable]);
  /** Nobody has marked this person yet (listed or just added): open days stay blank, not a red A. */
  const notStarted = (candidateId: string) => takesNames && !markedIds.has(candidateId);
  /** Light grey WO: every Sunday of the calendar without a mark. */
  const greyOff = (row: { key: string; emp: { doj?: string | null } }, date: string) => takesNames && isGreySunday(date, row.emp.doj, (d) => entryMap.get(`${row.key}|${d}`)?.code);
  // Back-office people (Field Officer, HR, managers…) with attendance saved on a
  // billable designation at this site. Payroll and the invoice count those lines
  // (only Field-Officer-designation lines are left off there), so the sheet shows
  // them too — flagged red — instead of hiding duties that still get billed.
  const backOfficeBilledIds = useMemo(() => {
    const ids = new Set<string>();
    if (unitIsNonBillable || !rosterMapped) return ids;
    const desigName = new Map(((rosterRaw?.designations ?? []) as Array<{ id: string; name: string | null }>).map((d) => [d.id, d.name ?? ""]));
    const byCandidate = new Map<string, EntryRow[]>();
    for (const e of entries as EntryRow[]) {
      const arr = byCandidate.get(e.candidate_id) ?? [];
      arr.push(e);
      byCandidate.set(e.candidate_id, arr);
    }
    for (const c of rosterMapped) {
      if (!c.is_non_billable) continue;
      if (attendanceSheetShowsPerson({ isNonBillable: true, unitIsNonBillable, entries: byCandidate.get(c.id) ?? [], designationName: (id) => desigName.get(id) })) ids.add(c.id);
    }
    return ids;
  }, [entries, rosterMapped, rosterRaw, unitIsNonBillable]);
  const employees = useMemo(
    () =>
      (rosterMapped ?? []).filter(
        (e) => periodRosterIds.has(e.id) && (!e.is_non_billable || unitIsNonBillable || backOfficeBilledIds.has(e.id)),
      ),
    [rosterMapped, periodRosterIds, unitIsNonBillable, backOfficeBilledIds],
  );
  // Phones mark on the sheet itself (PhoneSheet); Preview shows it full screen.
  const [previewOpen, setPreviewOpen] = useState(false);
  const [phoneFocus, setPhoneFocus] = useState<{ row: string | null; date: string } | null>(null);
  const [daySave, setDaySave] = useState<DaySave>(null);
  const [mobileDate, setMobileDate] = useState(() => {
    const requested =
      search.start && search.end && todayStr >= search.start && todayStr <= search.end
        ? todayStr
        : "";
    // A link without dates still opens on a real day: the first drawing happens before the effect below.
    return requested || latestDay(periodCells, todayStr);
  });
  useEffect(() => {
    if (periodCells.some((cell) => cell.date === mobileDate && cell.date <= todayStr)) return;
    setMobileDate(latestDay(periodCells, todayStr));
  }, [mobileDate, periodCells, todayStr]);
  const holidayByDate = useMemo(
    () =>
      holidayMapForDates(
        periodCells.map((c) => c.date),
        publicHolidays,
        clientHolidays,
        unitId,
      ),
    [periodCells, publicHolidays, clientHolidays, unitId],
  );

  // Max "P" days allowed per designation for this period, driven by the
  // contract resource's Payroll Days entry (26 fixed, actual days, actual
  // minus weekly off, custom weekdays...). This is deliberately independent
  // of the unit's EPF-cap setting: EPF contribution capping must never alter
  // the contractual attendance basis.
  const maxPDaysByDesignation = useMemo(() => {
    const dates = periodCells.map((c) => c.date);
    const m = new Map<string, number>();
    for (const d of contractDesignations) {
      // "Actual Days in Month" already means every visible calendar date in
      // this register is eligible for Present. The fixed annual average (30.41)
      // is used for invoicing and should not cap attendance either.
      if (
        d.payrollDayBase?.method === "actual_days" ||
        d.payrollDayBase?.method === "fixed_annual_average" ||
        d.payrollDayBase?.capsPresent === false
      )
        continue;
      const cap = resolvePayrollDayCount(d.payrollDayBase, dates);
      if (cap != null && cap > 0) m.set(d.designationId, cap);
    }
    return m;
  }, [contractDesignations, periodCells]);

  // Unit-level fallback cap. Reliever / extra-designation lines are often on a
  // designation that is not on the contract (e.g. "Admin Executive" on a unit
  // contracted only for "Security Guard"). A capped unit must still limit those
  // lines, so fall back to the strictest payroll-day base on the contract.
  const unitMaxPDays = useMemo(() => {
    const values = Array.from(maxPDaysByDesignation.values());
    if (values.length === 0) return null;
    return Math.min(...values);
  }, [maxPDaysByDesignation]);

  const queryClient = useQueryClient();

  // Payroll-run state for this period — used to decide whether the
  // "Send for Payroll & Invoice" handoff has happened.
  type PayrollRunLite = {
    id: string;
    status: "draft" | "submitted" | "approved" | "rejected";
    payroll_status: string | null;
    invoice_status: string | null;
  };
  const payrollRunQK = ["attendance-payroll-run", unitId, periodStart, periodEnd];
  const { data: payrollRun, isFetched: payrollRunLoaded } = useQuery({
    queryKey: payrollRunQK,
    enabled: Boolean(periodUnitId && periodStart && periodEnd),
    queryFn: async (): Promise<PayrollRunLite | null> => {
      const { data, error } = await supabase
        .from("payroll_runs" as never)
        .select("id, status, payroll_status, invoice_status")
        .eq("unit_id", unitId)
        .eq("period_start", periodStart)
        .eq("period_end", periodEnd)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as PayrollRunLite | null;
    },
  });
  const sentToPayroll = ["submitted", "approved"].includes(payrollRun?.status ?? "");
  const payrollProcessed = payrollRun?.payroll_status === "processed";
  // Finalised invoice for this period: attendance cannot be reopened or amended until the invoice is reopened.
  const { data: invoiceLock } = usePeriodInvoiceLock(periodUnitId, periodStart, periodEnd);

  // Frozen versions of this muster roll (v1 = the sheet that payroll paid).
  const versionsQK = ["attendance-versions", unitId, periodStart, periodEnd];
  const { data: versions = [] } = useQuery({
    queryKey: versionsQK,
    enabled: Boolean(periodUnitId && periodStart && periodEnd),
    queryFn: () => fetchAttendanceVersions(unitId, periodStart, periodEnd),
  });

  const amendmentOpen = amendment === "open";
  // Only leadership opens or approves a revised copy of approved attendance; everyone else asks with a correction.
  const leadershipDecides = !!useCorrectionState(status === "approved" ? unitId : null, periodStart, periodEnd).data?.can_decide;
  const amendmentSubmitted = amendment === "submitted";
  const amendmentApproved = amendment === "approved";
  const amendmentActive = amendmentOpen || amendmentSubmitted || amendmentApproved;


  const [offContractMsg, setOffContractMsg] = useState<string | null>(null);
  const noPostMsg = /\bno post\b/i.test(offContractMsg ?? "");
  useEffect(() => {
    const on = (e: Event) => setOffContractMsg(String((e as CustomEvent).detail ?? ""));
    window.addEventListener(OFF_CONTRACT_EVENT, on);
    return () => window.removeEventListener(OFF_CONTRACT_EVENT, on);
  }, []);
  const [moveTarget, setMoveTarget] = useState<Record<string, string>>({});
  const [movingKey, setMovingKey] = useState<string | null>(null);

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectProof, setRejectProof] = useState<File | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);

  const offContractRef = useRef<{ name: string; designationName: string; days: number }[]>([]);
  const noPostRef = useRef<{ name: string; days: number }[]>([]);
  /** Attendance without a post cannot be billed: never submitted, never approved (owner 28-Dec; the database checks the same). */
  const refuseWithoutPost = (doing: "submitted" | "approved") => {
    const rows = noPostRef.current;
    if (rows.length) throw new Error(`NO_POST: This sheet can't be ${doing} yet. ${rows.length === 1 ? "1 person has" : `${rows.length} people have`} no post, so their days cannot be billed: ${rows.map((l) => `${l.name} (${l.days} day${l.days === 1 ? "" : "s"})`).join(", ")}.`);
  };
  const approvedHereRef = useRef<string | null>(null);
  const transitionSheet = useMutation({
    mutationFn: async (next: { status: SheetStatus; reason?: string; proofFile?: File | null }) => {
      if (next.status !== "draft" && attendanceUploads.activeFor(sheetKey)) throw new Error("A sheet is being read into this attendance. Wait for it to finish.");
      if (next.status === "submitted" || next.status === "approved") refuseWithoutPost(next.status);
      if ((next.status === "submitted" || next.status === "approved") && offContractRef.current.length) {
        throw new Error(
          `OFF_CONTRACT_ROLE: This sheet can't be ${next.status === "submitted" ? "submitted" : "approved"} - ${offContractRef.current.length} line(s) are on a designation this site's contract doesn't have (${offContractRef.current.map((l) => `${l.name}: ${l.designationName}, ${l.days} day(s)`).join("; ")}). First add the designation to the contract, or switch these people to a contract designation (red rows with the info icon).`,
        );
      }
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth?.user?.id ?? null;
      const ts = new Date().toISOString();
      const base: Record<string, unknown> = {
        unit_id: unitId,
        period_start: periodStart,
        period_end: periodEnd,
        status: next.status,
      };
      if (next.status === "submitted") {
        base.submitted_at = ts;
        base.submitted_by = uid;
      }
      if (next.status === "approved") {
        base.approved_at = ts;
        base.approved_by = uid;
      }
      if (next.status === "rejected") {
        base.rejected_at = ts;
        base.rejected_by = uid;
        base.rejection_reason = next.reason ?? "";
        // Upload the optional proof image and store its path.
        if (next.proofFile) {
          setUploadingProof(true);
          try {
            const ext = next.proofFile.name.split(".").pop() || "png";
            const path = `${unitId}/${periodStart}_${periodEnd}/${Date.now()}.${ext}`;
            const up = await supabase.storage
              .from("attendance-review-proofs")
              .upload(path, next.proofFile, { upsert: true });
            if (up.error) throw up.error;
            base.review_proof_url = path;
          } finally {
            setUploadingProof(false);
          }
        }
      }
      if (next.status === "draft" || next.status === "submitted") {
        // Resubmit after fix — clear prior rejection metadata.
        base.rejection_reason = "";
        base.review_proof_url = null;
      }
      if (sheet?.id) {
        const { error } = await supabase
          .from("attendance_sheets" as never)
          .update(base as never)
          .eq("id", sheet.id)
          .select("id")
          .single();
        if (error) throw error;
      } else {
        const { error } = await supabase.from("attendance_sheets" as never).insert(base as never);
        if (error) throw error;
      }
      void logActivity({
        module: "Attendance",
        action:
          next.status === "submitted"
            ? "submit"
            : next.status === "approved"
              ? "approve"
              : next.status === "rejected"
                ? "reject"
                : "reopen",
        entityType: "attendance_sheets",
        entityLabel: `${unitId} ${periodStart} → ${periodEnd}`,
        details: {
          unit_id: unitId,
          period_start: periodStart,
          period_end: periodEnd,
          status: next.status,
          reason: next.reason ?? "",
        },
      });
      // Fan out notifications.
      // The exact period: a 21–20 sheet named by its first month used to open the month before.
      const link = `/admin/attendance/${unitId}?start=${periodStart}&end=${periodEnd}`;
      const unitLabel = (
        (unit as { customer_name?: string; name?: string } | null | undefined)?.customer_name
          ? `${(unit as { customer_name?: string }).customer_name} — ${(unit as { name?: string }).name ?? ""}`
          : ((unit as { name?: string } | null | undefined)?.name ?? "unit")
      ).trim();
      const periodLabel = `${MONTH_NAMES[monthIdx]} ${year}`;
      if (next.status === "submitted") {
        // Look up the field officer's display name for a richer approver message.
        let actorName = "A field officer";
        if (uid) {
          const { data: rows } = await supabase.rpc(
            "get_user_display_name" as never,
            { _user_id: uid } as never,
          );
          const row = Array.isArray(rows)
            ? (rows[0] as { full_name?: string } | undefined)
            : undefined;
          if (row?.full_name) actorName = row.full_name;
        }
        void notifyApprovers({
          moduleKey: "attendance",
          unitId,
          type: "attendance_submitted",
          title: `Attendance approval needed — ${unitLabel}`,
          message: `${actorName} submitted attendance for ${unitLabel} (${periodLabel}). Tap to review.`,
          link,
          entityType: "attendance_sheets",
          entityId: sheet?.id ?? "",
        }).catch(() => undefined);
      } else if (next.status === "approved" || next.status === "rejected") {
        void notifyUser(sheet?.submitted_by ?? null, {
          type: next.status === "approved" ? "attendance_approved" : "attendance_rejected",
          title:
            next.status === "approved"
              ? `Attendance approved — ${unitLabel}`
              : `Attendance rejected — ${unitLabel}`,
          message:
            next.status === "approved"
              ? `Your attendance for ${unitLabel} (${periodLabel}) was approved.`
              : `Your attendance for ${unitLabel} (${periodLabel}) was rejected. Reason: ${next.reason ?? ""}`,
          link,
          entityType: "attendance_sheets",
          entityId: sheet?.id ?? "",
        }).catch(() => undefined);
      }
    },
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: sheetQK });
      queryClient.invalidateQueries({ queryKey: payrollRunQK });
      void queryClient.invalidateQueries({ queryKey: [PERIOD_STATUS_QK] });
      if (vars.status === "approved") approvedHereRef.current = `${unitId}:${periodStart}:${periodEnd}`;
      toast.success(
        vars.status === "submitted"
          ? "Submitted for approval"
          : vars.status === "approved"
            ? unitIsNonBillable ? "Attendance approved. Sent to payroll." : "Attendance approved. Sent to payroll and invoice."
            : vars.status === "rejected"
              ? "Attendance rejected"
              : "Reopened for editing",
      );
    },
    onError: (e: unknown) => toast.error(errorText(e, "Failed")),
  });

  // Handoff to Payroll & Invoice teams. Creates/updates payroll_runs
  // row for this period with status='submitted' so the payroll and
  // invoice pages surface it as pending, and fans out notifications
  // to both approver groups.
  const sendToPayroll = useMutation({
    // quiet = the page only catches up a sheet approved earlier: no notices, no message, nobody "sent" it now.
    mutationFn: async ({ quiet }: { quiet: boolean }) => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth?.user?.id ?? null;
      const ts = new Date().toISOString();
      const base: Record<string, unknown> = {
        unit_id: unitId,
        period_start: periodStart,
        period_end: periodEnd,
        status: "submitted",
        submitted_at: ts,
        submitted_by: uid,
        rejection_reason: null,
      };
      // Upsert on the (unit, period) unique key so a row that exists but is
      // not visible to this user's read scope does not cause a duplicate-key
      // failure on handoff.
      const { error } = await supabase
        .from("payroll_runs" as never)
        .upsert(base as never, { onConflict: "unit_id,period_start,period_end" } as never);
      if (error) {
        const pg = error as { message?: string; details?: string; hint?: string };
        throw new Error(pg.message || pg.details || pg.hint || "Failed to send to payroll");
      }
      if (quiet) return;

      void logActivity({
        module: "Attendance",
        action: "send_to_payroll",
        entityType: "attendance_sheets",
        entityLabel: `${unitId} ${periodStart} → ${periodEnd}`,
        details: { unit_id: unitId, period_start: periodStart, period_end: periodEnd },
      });
      const unitLabel = (
        (unit as { customer_name?: string; name?: string } | null | undefined)?.customer_name
          ? `${(unit as { customer_name?: string }).customer_name} — ${(unit as { name?: string }).name ?? ""}`
          : ((unit as { name?: string } | null | undefined)?.name ?? "unit")
      ).trim();
      const periodLabel = `${MONTH_NAMES[monthIdx]} ${year}`;
      let actorName = "An approver";
      if (uid) {
        const { data: rows } = await supabase.rpc(
          "get_user_display_name" as never,
          { _user_id: uid } as never,
        );
        const row = Array.isArray(rows)
          ? (rows[0] as { full_name?: string } | undefined)
          : undefined;
        if (row?.full_name) actorName = row.full_name;
      }
      const payrollLink = `/admin/payroll/${unitId}?start=${periodStart}&end=${periodEnd}`;
      const invoiceLink = `/admin/invoice/${unitId}?start=${periodStart}&end=${periodEnd}`;
      await Promise.all([
        notifyApprovers({
          moduleKey: "payroll",
          unitId,
          type: "payroll_pending",
          title: `Payroll ready to process — ${unitLabel}`,
          message: `${actorName} sent ${unitLabel} (${periodLabel}) for payroll. Tap to open.`,
          link: payrollLink,
          entityType: "payroll_runs",
          entityId: payrollRun?.id ?? "",
        }).catch(() => undefined),
        // Our own offices are never billed.
        unitIsNonBillable ? null : notifyApprovers({
          moduleKey: "invoice",
          unitId,
          type: "invoice_pending",
          title: `Invoice ready to generate — ${unitLabel}`,
          message: `${actorName} sent ${unitLabel} (${periodLabel}) for invoicing. Tap to open.`,
          link: invoiceLink,
          entityType: "payroll_runs",
          entityId: payrollRun?.id ?? "",
        }).catch(() => undefined),
      ]);
    },
    onSuccess: (_d, { quiet }) => {
      queryClient.invalidateQueries({ queryKey: payrollRunQK });
    },
    onError: (e: unknown, { quiet }) => {
      if (!quiet) toast.error(errorText(e, "Failed to send"));
    },
  });

  // ---- Post-payroll amendment ------------------------------------------
  // Payroll is already processed, so the sheet is never "reopened". The paid
  // muster roll is frozen as a version and a new editable version is started.
  const [amendOpen, setAmendOpen] = useState(false);
  const [amendReason, setAmendReason] = useState("");

  const invalidateAmendment = () => {
    queryClient.invalidateQueries({ queryKey: sheetQK });
    queryClient.invalidateQueries({ queryKey: versionsQK });
    queryClient.invalidateQueries({ queryKey: payrollRunQK });
    queryClient.invalidateQueries({
      predicate: (q) => String(q.queryKey[0] ?? "").startsWith("payroll"),
    });
  };

  const startAmendment = useMutation({
    mutationFn: async () => {
      const reason = amendReason.trim();
      if (reason.length < 5)
        throw new Error("Give a reason (at least 5 characters) for the amendment");
      return startAttendanceAmendment({
        unitId,
        periodStart,
        periodEnd,
        sheetId: sheet?.id ?? null,
        currentVersion,
        reason,
      });
    },
    onSuccess: (v) => {
      setAmendOpen(false);
      setAmendReason("");
      invalidateAmendment();
      toast.success(`Version ${v} opened — version ${v - 1} archived as the paid sheet`);
    },
    onError: (e: unknown) =>
      toast.error(errorText(e, "Could not start amendment")),
  });

  const moveAmendment = useMutation({
    mutationFn: async (next: AmendmentStatus) => {
      if (!sheet?.id) throw new Error("Attendance sheet not found");
      if (next === "submitted" || next === "approved") refuseWithoutPost(next);
      await setAmendmentStatus(sheet.id, next);
      return next;
    },
    onSuccess: (next) => {
      invalidateAmendment();
      toast.success(
        next === "submitted"
          ? `Version ${currentVersion} submitted for approval`
          : next === "approved"
            ? `Version ${currentVersion} approved — payroll can now post the difference`
            : "Amendment updated",
      );
    },
    onError: (e: unknown) =>
      toast.error(errorText(e, "Could not update amendment")),
  });

  // Live diff of the current (amended) sheet against the last frozen version.
  const previousVersion = useMemo(
    () =>
      versions.filter((v) => v.version < currentVersion).sort((a, b) => b.version - a.version)[0] ??
      null,
    [versions, currentVersion],
  );
  const { data: amendmentDiff = [] } = useQuery({
    // Prefixed with the entries key so every attendance save refreshes the diff.
    queryKey: [
      "attendance-entries-v4",
      unitId,
      periodStart,
      periodEnd,
      "amendment-diff",
      currentVersion,
    ],

    enabled: Boolean(amendmentActive && previousVersion),
    queryFn: async () => {
      const live = await fetchLiveSnapshot(unitId, periodStart, periodEnd);
      return diffAttendance((previousVersion?.snapshot ?? []) as AttendanceSnapshotEntry[], live);
    },
  });

  // Approval IS the handoff: once the sheet is approved, payroll & invoice are
  // notified automatically — no separate "send" click.
  const autoHandoffRef = useRef<string | null>(null);
  const handoffKey = `${unitId}:${periodStart}:${periodEnd}`;
  useEffect(() => {
    // Wait for the payroll run to load: before it does, sentToPayroll reads false and every visit
    // to an approved sheet re-sent it (and its notices) — racing a Reopen click (22-Dec).
    if (status !== "approved" || !canApprove || !payrollRunLoaded || sentToPayroll) return;
    if (sendToPayroll.isPending || transitionSheet.isPending) return;
    if (autoHandoffRef.current === handoffKey) return;
    autoHandoffRef.current = handoffKey;
    // Only a real approval on this page tells payroll & invoice people; just opening a sheet never does (25-Dec).
    sendToPayroll.mutate({ quiet: approvedHereRef.current !== handoffKey });
    approvedHereRef.current = null;
  }, [status, canApprove, payrollRunLoaded, sentToPayroll, handoffKey, sendToPayroll, transitionSheet.isPending]);

  const { data: codes = [] } = useQuery({
    queryKey: ["attendance-codes-enabled"],
    // Shared reference cache; same rows, columns and order as the direct read
    // (enabled only, sort_order ascending with blanks last).
    queryFn: async () => {
      const rows = await getReference<Record<string, unknown>>("attendanceCodes");
      const cols = ["id", "code", "label", "color", "counts_as_present", "is_paid", "is_leave", "day_value", "sort_order"];
      return rows
        .filter((r) => r.enabled === true)
        .map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])))
        .sort((a, b) => {
          if (a.sort_order == null || b.sort_order == null) return (a.sort_order == null ? 1 : 0) - (b.sort_order == null ? 1 : 0);
          return Number(a.sort_order) - Number(b.sort_order);
        }) as unknown as AttendanceCode[];
    },
  });

  const codeMap = useMemo(() => new Map(codes.map((c) => [c.code, c])), [codes]);

  // Multi-designation master: any additional designations a candidate carries
  const candidateIds = useMemo(() => (employees ?? []).map((e) => e.id), [employees]);
  const { data: candDesignations = [] } = useQuery({
    queryKey: ["attendance-candidate-designations", unitId, candidateIds.join(",")],
    queryFn: async () => {
      if (!candidateIds.length)
        return [] as Array<{ candidate_id: string; designation_id: string; is_primary: boolean }>;
      const { data, error } = await supabase
        .from("candidate_designations" as never)
        .select("candidate_id, designation_id, is_primary")
        .in("candidate_id", candidateIds);
      if (error) throw error;
      return (data ?? []) as Array<{
        candidate_id: string;
        designation_id: string;
        is_primary: boolean;
      }>;
    },
    enabled: candidateIds.length > 0,
  });


  // --- Self-attendance punches (guards + non-billable employees) ---
  // Employees mapped to this unit can record attendance through the self-punch
  // flow. Their Punch In / Punch Out rows are derived into muster entries using
  // the duty-duration rules: <4h = A, 4h–<8h = HD, >=8h = P.
  const selfPunchCandidateIds = useMemo(
    // Relievers never generate regular attendance from punches. Their unit
    // assignment is ED-only and is filled exclusively on the ED row.
    () => (employees ?? []).filter((e) => !e.is_reliever).map((e) => e.id),
    [employees],
  );
  const selfPunchQK = [
    "attendance-self-punches",
    unitId,
    periodStart,
    periodEnd,
    selfPunchCandidateIds.join(","),
  ];
  const { data: selfPunches = [] } = useQuery({
    queryKey: selfPunchQK,
    queryFn: async () => {
      if (!selfPunchCandidateIds.length)
        return [] as Array<{
          candidate_id: string;
          punch_date: string;
          check_in_at: string | null;
          check_out_at: string | null;
        }>;
      const { data, error } = await supabase
        .from("self_attendance_punches")
        .select("candidate_id, punch_date, check_in_at, check_out_at")
        // Only duties worked at this site: a relief duty elsewhere belongs to that site's sheet.
        .eq("unit_id", unitId)
        .in("candidate_id", selfPunchCandidateIds)
        .gte("punch_date", periodStart)
        .lte("punch_date", periodEnd);
      if (error) throw error;
      return data ?? [];
    },
    enabled: selfPunchCandidateIds.length > 0,
  });

  // Contractual shift hours (8h / 12h) per designation for this unit — the
  // foundation for attendance codes and overtime.
  const { data: shiftMap, isFetched: shiftsLoaded } = useQuery({
    queryKey: ["shift-hours-map", unitId],
    queryFn: () => fetchShiftHoursMap([unitId]),
    enabled: Boolean(unitId),
  });

  // Units whose contract offers the same post at more than one duty length
  // (8h / 9h / 12h … from Duty Types) need the length chosen per guard so
  // billing and payroll pick the right rate.
  const unitHasBothShifts = useMemo(() => {
    for (const [k, set] of shiftMap?.offered ?? []) {
      if (k.startsWith(`${unitId}|`) && set.size > 1) return true;
    }
    return false;
  }, [shiftMap, unitId]);
  const offeredShifts = (designationId: string | null | undefined): number[] => {
    if (!designationId) return [];
    return Array.from(shiftMap?.offered?.get(`${unitId}|${designationId}`) ?? []).sort((x, y) => x - y);
  };
  const desigHasBothShifts = (designationId: string | null | undefined) => offeredShifts(designationId).length > 1;

  const derivedSelfEntries = useMemo(() => {
    const desigByCand = new Map<string, string | null>(
      (employees ?? []).map((e) => [e.id, e.designation_id ?? null]),
    );
    // Punch-derived rows belong to the person's regular (non-reliever) line, with
    // the same shift as their posting — the line upsertEntries would write.
    const regularShiftOf = (candidateId: string, designationId: string | null) => {
      const emp = (employees ?? []).find((e) => e.id === candidateId);
      const lines = ((emp as { lines?: UnitLine[] } | undefined)?.lines ?? []) as UnitLine[];
      const regular = lines.filter((l) => !l.is_reliever);
      const match =
        regular.find((l) => (l.designation_id ?? null) === (designationId ?? null)) ?? regular[0];
      return Number(parseVariant(lineVariant(match?.shift_hours ?? 0, false)).shift);
    };
    const today = istDateOf();
    const rows: EntryRow[] = [];
    for (const p of punchesWithoutMark(selfPunches, entriesLoaded ? savedEntries : null, status === "approved" && amendment !== "open")) {
      if (!p.check_in_at) continue;
      // Wait for checkout before counting attendance.
      // If the punch date has already passed and the officer never checked out,
      // treat that day as Absent. For today with no checkout yet, skip entirely
      // so the cell stays blank until they check out.
      if (!p.check_out_at) {
        // An open punch from yesterday may still be a night shift in progress
        // (check-out allowed for MAX_OPEN_SHIFT_HOURS) — not Absent yet.
        const stillOpen =
          (Date.now() - new Date(p.check_in_at).getTime()) / 3_600_000 <= MAX_OPEN_SHIFT_HOURS;
        if (p.punch_date < today && !stillOpen) {
          const designationId = desigByCand.get(p.candidate_id) ?? null;
          rows.push({
            candidate_id: p.candidate_id,
            designation_id: designationId,
            shift_hours: regularShiftOf(p.candidate_id, designationId),
            is_reliever: false,
            entry_date: p.punch_date,
            code: "A",
            ot_hours: 0,
          });
        }
        continue;
      }
      const mins = (new Date(p.check_out_at).getTime() - new Date(p.check_in_at).getTime()) / 60000;
      const hours = Math.max(0, mins / 60);
      const designationId = desigByCand.get(p.candidate_id) ?? null;
      const shift = shiftHoursFor(shiftMap, unitId, designationId, p.candidate_id);
      const otDays = overtimeDaysForShift(hours, shift);
      const code = attendanceCodeForShift(hours, shift);
      rows.push({
        candidate_id: p.candidate_id,
        designation_id: designationId,
        shift_hours: regularShiftOf(p.candidate_id, designationId),
        is_reliever: false,
        entry_date: p.punch_date,
        code,
        ot_hours: otDays,
      });
    }
    return rows;
  }, [selfPunches, employees, shiftMap, unitId, savedEntries, entriesLoaded, status, amendment]);

  // Guards who also work at another site this period: 26-counter and same-day warning beside the name.
  const sheetPeople = useMemo(() => (unitIsNonBillable ? [] : savedEntries.map((e) => e.candidate_id)), [savedEntries, unitIsNonBillable]);
  const guardDutySheets = useGuardDutySheets(sheetPeople, periodStart, periodEnd, entriesReadAt);

  const savedEntryMap = useMemo(() => {
    const m = new Map<string, EntryRow>();
    // Self-punch derived rows only FILL BLANKS. A stored attendance_entries row
    // is a human decision (HR/FO marked the muster) and always wins — otherwise
    // a forgotten checkout would keep flipping a manually corrected P back to A.
    for (const e of derivedSelfEntries) m.set(`${entryRowKey(e)}|${e.entry_date}`, e);
    for (const e of entries) m.set(`${entryRowKey(e)}|${e.entry_date}`, e);
    return m;
  }, [entries, derivedSelfEntries]);
  // What the sheet shows, totals, prints and edits: each duty as the salary counts it (regular until the guard's
  // number is full over all his clients, then OT). Saved marks are not changed by this.
  const entryMap = useMemo(() => {
    if (!guardDutySheets.size) return savedEntryMap;
    const m = new Map(savedEntryMap);
    for (const [k, e] of savedEntryMap) m.set(k, markAsPaid(e, guardDutySheets.get(e.candidate_id), unitId));
    return m;
  }, [savedEntryMap, guardDutySheets, unitId]);

  // Persist derived self-punch entries into attendance_entries so payroll
  // picks them up. Only rows with NO stored entry on the same line (designation,
  // shift, reliever flag) are written; existing rows are never overwritten.
  // Never writes on a locked/approved/processed sheet or for users who cannot mark.
  const punchPersistErrorShown = useRef(false);
  const punchPersistAllowed =
    editable && canMark && status !== "approved" && !payrollProcessed;
  useEffect(() => {
    if (!unitId || !derivedSelfEntries.length || !punchPersistAllowed) return;
    const toPersist = derivedSelfEntries; // already only days with no saved mark (punchesWithoutMark)
    let cancelled = false;
    (async () => {
      try {
        const payload = toPersist.map((e) => ({
          unit_id: unitId,
          candidate_id: e.candidate_id,
          designation_id: e.designation_id,
          shift_hours: e.shift_hours ?? 0,
          is_reliever: false,
          entry_date: e.entry_date,
          code: e.code,
          ot_hours: e.ot_hours,
        }));
        const { error } = await supabase
          .from("attendance_entries")
          .upsert(payload as never, {
            onConflict: "unit_id,candidate_id,designation_id,shift_hours,is_reliever,entry_date",
            ignoreDuplicates: true,
          });
        if (error) throw error;
        if (!cancelled) queryClient.invalidateQueries({ queryKey: entriesQK });
      } catch (e) {
        // The derived view still displays; tell the user once that it was not saved.
        if (!cancelled && !punchPersistErrorShown.current) {
          punchPersistErrorShown.current = true;
          toast.error(`Check-in attendance could not be saved: ${networkErrorMessage(e, "Failed to save")}`);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitId, derivedSelfEntries, entries, punchPersistAllowed]);

  // Extra (candidate, designation) rows the user added locally — persisted as soon as an entry is saved.
  const [extraRows, setExtraRows] = useState<Set<string>>(new Set());

  // ---- Map an employee onto an unassigned (vacant) contracted slot ----
  const [mapSlot, setMapSlot] = useState<{
    designationId: string | null;
    designationName: string;
  } | null>(null);
  const [mapQuery, setMapQuery] = useState("");
  const [mapSaving, setMapSaving] = useState(false);
  // "regular" = automatic (the client with the most duties is the regular one); "reliever" = always OT here.
  const [mapAs, setMapAs] = useState<"regular" | "reliever">("regular");
  const [mapShift, setMapShift] = useState<number>(8);
  const [mapDesig, setMapDesig] = useState<string | null>(null);
  /** Set when the Add Employee box is editing an existing line. */
  const [editLine, setEditLine] = useState<{
    key: string;
    lineId: string | null;
    candidateId: string;
    fullName: string;
    designationId: string | null;
    variant: string;
  } | null>(null);
  /** The pencil box is choosing another employee for this row's attendance (owner 24-Dec). */
  const [changingPerson, setChangingPerson] = useState(false);
  useEffect(() => {
    if (!editLine) setChangingPerson(false);
  }, [editLine]);
  useEffect(() => {
    if (mapSlot && !editLine) setMapDesig(mapSlot.designationId ?? null);
  }, [mapSlot, editLine]);

  const currentRole = useCurrentUserRole();
  const restrictMapToOwnPeople = currentRole.isFieldOfficer;
  const managerCandidateId = currentRole.candidateId;
  const managerUserId = currentRole.userId;
  const mapScopeLoading = currentRole.isLoading;
  const mapScopeKey = restrictMapToOwnPeople
    ? `own:${managerCandidateId ?? managerUserId ?? "none"}`
    : "all";

  const mapSearch = mapQuery.trim();
  const mapTerm = useSettled(mapSearch, 250);
  // A field officer may only place people he owns: the ones he onboarded
  // (created_by / reports_to) or is recorded as reporting manager for.
  // Everyone else in the company must stay invisible to him here.
  const mapAllowedQ = useQuery({
    queryKey: ["attendance-map-allowed", managerCandidateId, managerUserId],
    enabled: Boolean(mapSlot) && !mapScopeLoading && restrictMapToOwnPeople,
    staleTime: 60_000,
    queryFn: async () => {
      const none = Promise.resolve({ data: [], error: null });
      const [byManager, byReports, byCreator] = await Promise.all([
        managerCandidateId
          ? supabase.from("candidate_reporting_managers").select("candidate_id").eq("manager_id", managerCandidateId)
          : none,
        managerCandidateId ? supabase.from("candidates").select("id").eq("reports_to", managerCandidateId) : none,
        managerUserId ? supabase.from("candidates").select("id").eq("created_by", managerUserId) : none,
      ]);
      const failed = byManager.error ?? byReports.error ?? byCreator.error;
      if (failed) throw failed;
      const ids = new Set<string>();
      for (const r of (byManager.data ?? []) as { candidate_id: string }[]) ids.add(r.candidate_id);
      for (const r of (byReports.data ?? []) as { id: string }[]) ids.add(r.id);
      for (const r of (byCreator.data ?? []) as { id: string }[]) ids.add(r.id);
      return Array.from(ids);
    },
  });
  const mapQ = useQuery({
    queryKey: ["attendance-map-lookup", unitId, mapTerm, mapScopeKey, mapAllowedQ.dataUpdatedAt],
    enabled:
      Boolean(mapSlot) && mapTerm.length >= 2 && !mapScopeLoading && (!restrictMapToOwnPeople || !!mapAllowedQ.data),
    queryFn: async () => {
      const allowedIds = restrictMapToOwnPeople ? (mapAllowedQ.data ?? []) : null;
      if (allowedIds?.length === 0) return [];
      const data = await searchCandidates<MapCandidate>({
        term: mapTerm,
        select:
          "id, full_name, employee_code, candidate_code, mobile, designation_id, preferred_joining_date, role_key, non_billable",
        limit: 30,
        extraFields: ["candidate_code"],
        apply: (q) => {
          const active = q.eq("is_enabled", true).in("status", [...ATTENDANCE_EMPLOYEE_STATUSES]);
          return allowedIds ? active.in("id", allowedIds) : active;
        },
      });
      // Back-office staff (field officers, managers, HR…) may cover a duty here
      // (e.g. a Field Officer standing in as Security Guard). They are added on
      // the contract role chosen above, and are then paid and billed exactly
      // like the guards on that role.
      const rows = data.map((r) => {
        const roleKey = (r.role_key || "").toLowerCase();
        const backOffice = isNonBillableRoleKey(roleKey) || r.non_billable === true;
        return { ...r, backOfficeRole: backOffice ? roleKey.replace(/_/g, " ") || "back-office" : "" };
      });
      const desigIds = Array.from(
        new Set(rows.map((r) => r.designation_id).filter(Boolean)),
      ) as string[];
      const { data: desigs } = await supabase
        .from("designations")
        .select("id, name")
        .in("id", desigIds.length ? desigIds : ["00000000-0000-0000-0000-000000000000"]);
      const dMap = new Map((desigs ?? []).map((d) => [d.id as string, d.name as string]));
      return rows.map((r) => ({
        id: r.id as string,
        full_name: (r.full_name as string) || "—",
        employee_code: (r.employee_code as string) || (r.candidate_code as string) || "—",
        designation_id: (r.designation_id as string | null) ?? null,
        designation: (r.designation_id && dMap.get(r.designation_id as string)) || "—",
        doj: (r.preferred_joining_date as string | null) || "",
        backOfficeRole: r.backOfficeRole,
      }));
    },
  });
  const mapResults = mapQ.data;
  const mapFailed = mapQ.isError || mapAllowedQ.isError;
  const mapSearching = mapTerm !== mapSearch || mapQ.isFetching || mapAllowedQ.isLoading;

  const rosterIds = useMemo(() => new Set((employees ?? []).map((e) => e.id)), [employees]);

  // ---- Super Admin: pin this site as the person's regular (primary) site for the month ----
  const pinMonth = `${periodEnd.slice(0, 7)}-01`;
  const pinsQK = ["attendance-primary-pins", unitId, pinMonth];
  const { data: pinnedHere } = useQuery({
    queryKey: pinsQK,
    enabled: currentRole.isSuperAdmin,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance_primary_pins" as never)
        .select("candidate_id")
        .eq("unit_id", unitId)
        .eq("month", pinMonth);
      if (error) throw error;
      return new Set(((data ?? []) as Array<{ candidate_id: string }>).map((r) => r.candidate_id));
    },
  });
  const [pinBusy, setPinBusy] = useState<string | null>(null);
  const setRegularSite = async (candidateId: string, fullName: string, makeRegular: boolean) => {
    const ok = await confirm({
      title: makeRegular ? `Make ${fullName} regular at this site?` : `Back to automatic for ${fullName}?`,
      description: makeRegular
        ? "For this month, this site becomes the regular site even if more days were worked elsewhere. Other sites become reliever (Extra Duty only). It stays this way when attendance is edited later."
        : "The system will again choose the site with the most worked days as regular for this month.",
      confirmText: makeRegular ? "Make regular" : "Use automatic",
    });
    if (!ok) return;
    setPinBusy(candidateId);
    try {
      const { error } = await supabase.rpc("set_attendance_primary_unit" as never, {
        _candidate_id: candidateId,
        _unit_id: makeRegular ? unitId : null,
        _period_end: periodEnd,
      } as never);
      if (error) throw error;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pinsQK }),
        queryClient.invalidateQueries({ queryKey: entriesQK }),
        queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] }),
      ]);
      logActivity({
        module: "Attendance",
        action: "update",
        entityType: "primary_site_pin",
        entityId: candidateId,
        entityLabel: `${fullName} — ${makeRegular ? "made regular" : "back to automatic"} @ ${unit?.name ?? unitId} (${pinMonth.slice(0, 7)})`,
      });
      toast.success(
        makeRegular
          ? `${fullName} is now regular at this site for this month`
          : `${fullName} is back to the automatic rule`,
      );
    } catch (e) {
      toast.error(errorText(e, "Could not change the regular site"));
    } finally {
      setPinBusy(null);
    }
  };

  // ---- Super Admin: quick-create a minimal employee from the add box ----
  const canQuickCreate = currentRole.isSuperAdmin;
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickCode, setQuickCode] = useState("");
  const [quickName, setQuickName] = useState("");
  const [quickStart, setQuickStart] = useState("");
  const [quickEnd, setQuickEnd] = useState("");
  type QuickMatch = {
    id: string;
    employee_code: string | null;
    full_name: string | null;
    status: string | null;
    is_enabled: boolean | null;
    offboarded_at: string | null;
    preferred_joining_date: string | null;
    designation_id: string | null;
    unit_name: string | null;
    match_kind: "id" | "name";
  };
  const [quickMatches, setQuickMatches] = useState<QuickMatch[]>([]);
  const [quickLookupBusy, setQuickLookupBusy] = useState(false);
  useEffect(() => {
    if (!quickOpen) {
      setQuickMatches([]);
      return;
    }
    const code = quickCode.trim();
    const name = quickName.trim();
    if (!code && name.replace(/\s+/g, "").length < 3) {
      setQuickMatches([]);
      return;
    }
    let cancelled = false;
    setQuickLookupBusy(true);
    const t = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc(
        "quick_lookup_attendance_employee" as never,
        { _employee_code: code, _full_name: name } as never,
      );
      if (cancelled) return;
      setQuickLookupBusy(false);
      setQuickMatches(error ? [] : ((data ?? []) as unknown as QuickMatch[]));
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [quickOpen, quickCode, quickName]);
  const quickIdTaken = quickMatches.some((m) => m.match_kind === "id");
  const isActiveMatch = (m: QuickMatch) => m.status === "active" && !!m.is_enabled;
  const resetQuick = () => {
    setQuickOpen(false);
    setQuickCode("");
    setQuickName("");
    setQuickStart("");
    setQuickEnd("");
    setQuickMatches([]);
  };
  const quickReactivateEmployee = async (m: QuickMatch) => {
    const startYear = Number(quickStart.slice(0, 4));
    if (!quickStart || !(startYear >= 2000 && startYear <= 2100)) {
      toast.error("Enter a valid start date first");
      return;
    }
    if (quickEnd && quickEnd < quickStart) {
      toast.error("End date cannot be before start date");
      return;
    }
    setMapSaving(true);
    try {
      const { error } = await supabase.rpc(
        "quick_reactivate_attendance_employee" as never,
        { _candidate_id: m.id, _start_date: quickStart, _end_date: quickEnd || null } as never,
      );
      if (error) throw error;
      logActivity({
        module: "Attendance",
        action: "enable",
        entityType: "employee",
        entityId: m.id,
        entityLabel: `Reactivated employee ${m.employee_code ?? ""} ${m.full_name ?? ""} from attendance @ ${unit?.name ?? unitId}`,
      });
      toast.success(`${m.full_name ?? "Employee"} is active again`);
    } catch (e) {
      const msg =
        e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string"
          ? (e as { message: string }).message
          : "Could not reactivate employee";
      toast.error(msg);
      setMapSaving(false);
      return;
    }
    setMapSaving(false);
    resetQuick();
    await mapEmployeeToSlot({ id: m.id, full_name: m.full_name ?? "", designation_id: m.designation_id ?? null });
  };
  const quickAddExisting = async (m: QuickMatch) => {
    resetQuick();
    await mapEmployeeToSlot({ id: m.id, full_name: m.full_name ?? "", designation_id: m.designation_id ?? null });
  };
  const openQuickCreate = () => {
    const q = mapQuery.trim();
    const looksLikeId = /^[A-Za-z]*-?\d+$/.test(q);
    setQuickCode(looksLikeId ? q : "");
    setQuickName(looksLikeId ? "" : q);
    setQuickStart(periodStart);
    setQuickEnd("");
    setQuickOpen(true);
  };
  const quickCreateEmployee = async () => {
    const code = quickCode.trim();
    const name = quickName.trim();
    if (!code || !name || !quickStart) {
      toast.error("Enter employee ID, name and start date");
      return;
    }
    const startYear = Number(quickStart.slice(0, 4));
    if (!(startYear >= 2000 && startYear <= 2100)) {
      toast.error(`Start date year ${startYear} looks wrong — please check the year`);
      return;
    }
    if (quickEnd && quickEnd < quickStart) {
      toast.error("End date cannot be before start date");
      return;
    }
    setMapSaving(true);
    let newId: string | null = null;
    try {
      const designationId = mapDesig ?? mapSlot?.designationId ?? null;
      const { data, error } = await supabase.rpc(
        "quick_create_attendance_employee" as never,
        {
          _employee_code: code,
          _full_name: name,
          _start_date: quickStart,
          _end_date: quickEnd || null,
          _unit_id: unitId,
          _designation_id: designationId,
        } as never,
      );
      if (error) throw error;
      newId = data as unknown as string;
      logActivity({
        module: "Attendance",
        action: "create",
        entityType: "employee",
        entityId: newId,
        entityLabel: `Quick-created employee ${code} ${name} from attendance @ ${unit?.name ?? unitId}`,
      });
    } catch (e) {
      const msg =
        e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string"
          ? (e as { message: string }).message
          : "Could not create employee";
      toast.error(msg || "Could not create employee");
      setMapSaving(false);
      return;
    }
    setMapSaving(false);
    resetQuick();
    await mapEmployeeToSlot({ id: newId!, full_name: name, designation_id: mapDesig ?? null });
  };

  // "Create employee" on attendance: the owner turns it on or off in Access Control (Employees).
  const createSwitchQK = ["create-from-attendance"];
  const createSwitchQ = useQuery({ queryKey: createSwitchQK, staleTime: 5 * 60_000, queryFn: fetchCreateFromAttendance });
  const canCreatePerson = createSwitchQ.data === "on";
  /** Who is being created: from the search box, or a row of the scanned sheet. */
  const [creating, setCreating] = useState<{ missing?: MissingSheetPerson; query?: string } | null>(null);
  /** A sheet row whose person is known now: post them here and fill the days the sheet gave. */
  const placeMissingPerson = async (missing: MissingSheetPerson, person: { id: string; full_name: string }, designationId: string) => {
    if (attendanceUploads.activeFor(sheetKey)) throw new Error("A sheet is being read into this attendance. Wait for it to finish.");
    // Never moves somebody's own site: only a missing link to this one is added.
    const link = await ensureAttendanceUnitMapping(person.id, unitId, designationId, missing.reliever, false);
    await entryWriter.upsertEntries(person.id, designationId, entryWriter.rowsForAttendanceRole(missing.rows, link.isReliever), { reliever: link.isReliever });
    attendanceUploads.missingDone(sheetKey, missing.id);
    setManualRosterIds((prev) => new Set(prev).add(person.id));
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: entriesQK }),
      queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] }),
    ]);
    toast.success(`${person.full_name} is on the sheet with ${missing.rows.length} day${missing.rows.length === 1 ? "" : "s"}`);
    logActivity({
      module: "Attendance", action: "update", entityType: "muster_slot", entityId: person.id,
      entityLabel: `${person.full_name} added from the scanned sheet (${missing.rows.length} days) @ ${unit?.name ?? unitId}`,
    });
  };
  const createPlace: SheetPlace | undefined = !creating ? undefined : creating.missing ? {
    unitId, siteName: unit?.name ?? "This site",
    name: creating.missing.name, sheetCode: creating.missing.code,
    designationId: creating.missing.designationId, reliever: creating.missing.reliever,
    startDate: sheetStartDate(creating.missing.rows, periodStart, todayStr),
    note: `${creating.missing.rows.length} day${creating.missing.rows.length === 1 ? "" : "s"} on the sheet will be filled in.`,
    onPlace: (person, designationId) => placeMissingPerson(creating.missing!, person, designationId),
  } : {
    unitId, siteName: unit?.name ?? "This site",
    ...(/\d/.test(creating.query ?? "") ? { sheetCode: creating.query } : { name: creating.query }),
    designationId: mapDesig ?? mapSlot?.designationId ?? null,
    shiftHours: desigHasBothShifts(mapDesig) ? mapShift : null,
    reliever: mapAs === "reliever",
    startDate: sheetStartDate([], periodStart, todayStr),
    onPlace: (person, designationId) => mapEmployeeToSlot({ id: person.id, full_name: person.full_name, designation_id: designationId }, designationId),
  };

  // Editing a line: was "always OT" chosen here by hand? (A line can also read OT only because another client has more duties.)
  const choiceQ = useQuery({
    queryKey: ["attendance-role-choice", unitId, editLine?.candidateId, periodEnd],
    enabled: Boolean(editLine),
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("attendance_role_choices" as never).select("is_reliever")
        .eq("candidate_id", editLine!.candidateId).eq("unit_id", unitId).eq("month", `${periodEnd.slice(0, 7)}-01`).eq("is_reliever", true).limit(1);
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  });
  const alwaysOtSaved = choiceQ.data;
  useEffect(() => { if (editLine && alwaysOtSaved !== undefined) setMapAs(alwaysOtSaved ? "reliever" : "regular"); }, [editLine, alwaysOtSaved]);

  const mapEmployeeToSlot = async (cand: {
    id: string;
    full_name: string;
    designation_id: string | null;
  }, chosen?: string) => {
    if (!mapSlot) return;
    setMapSaving(true);
    try {
      const asReliever = mapAs === "reliever";
      const designationId = chosen ?? mapDesig ?? mapSlot.designationId ?? cand.designation_id ?? null;
      const shiftHours = desigHasBothShifts(designationId) ? mapShift : null;
      const { data: existingLinks, error: linkError } = await supabase
        .from("candidate_units")
        .select("id, unit_id, is_primary, is_reliever, designation_id, shift_hours" as "id, unit_id, is_primary, is_reliever, designation_id")
        .eq("candidate_id", cand.id);
      if (linkError) throw linkError;
      const links = (existingLinks ?? []) as unknown as Array<UnitLine & { unit_id: string }>;
      const here = links.filter((l) => l.unit_id === unitId);
      const lineExists = here.some(
        (l) =>
          (l.designation_id ?? null) === designationId &&
          (l.shift_hours ?? null) === shiftHours &&
          l.is_reliever === asReliever,
      );
      // A candidate_units line is a long-lived unit mapping, not proof that the
      // person is already present in this payroll period. Reuse that mapping
      // when adding them to a later sheet; only reject an exact line that is
      // already visible on the current sheet.
      const selectedVariant = lineVariant(shiftHours ?? 0, asReliever);
      const currentSheetLineExists = musterRows.some(
        (row) =>
          !row.vacant &&
          row.candidateId === cand.id &&
          (row.designationId ?? null) === designationId &&
          (asReliever ? (row.variant ?? "0") === selectedVariant : parseVariant(row.variant ?? "0").shift === (shiftHours ?? 0)),
      );
      if (currentSheetLineExists && !editLine) {
        toast.info(`${cand.full_name} already has this line on the sheet`);
        return;
      }
      // Guard against silently giving one person two regular designations.
      const otherRegular = here.find(
        (l) => !l.is_reliever && (l.designation_id ?? null) !== designationId,
      );
      if (!editLine && !asReliever && otherRegular) {
        const ok = await confirm({
          title: "Add a second designation?",
          description: `${cand.full_name} is already on this sheet as ${allDesigNames.get(otherRegular.designation_id ?? "") ?? "another designation"}. Add another regular line as ${allDesigNames.get(designationId ?? "") ?? "this designation"}? Use the pencil on the existing line to change designation instead.`,
          confirmText: "Add second line",
        } as never);
        if (!ok) return;
      }
      // Monthly intent, posting and attendance move together; a failed save
      // must never leave the old attendance deleted or lose the role choice.
      const old = editLine ? parseVariant(editLine.variant) : null;
      const { error: roleError } = await supabase.rpc("save_attendance_role_line" as never, {
        _candidate_id: cand.id,
        _unit_id: unitId,
        _designation_id: designationId,
        _shift_hours: shiftHours ?? 0,
        _is_reliever: asReliever,
        _period_start: periodStart,
        _period_end: periodEnd,
        _edit: Boolean(editLine),
        _old_line_id: editLine?.lineId ?? null,
        _old_designation_id: editLine?.designationId ?? null,
        _old_shift_hours: old?.shift ?? 0,
        _old_is_reliever: old?.reliever ?? false,
      } as never);
      if (roleError) throw roleError;
      const newVariant = selectedVariant;
      // Editing a line moves its saved days onto the new line.
      if (editLine) {
        setExtraRows((prev) => {
          const next = new Set(prev);
          next.delete(editLine.key);
          return next;
        });
      }
      setExtraRows((prev) => new Set(prev).add(rowKey(cand.id, designationId, newVariant)));
      await queryClient.invalidateQueries({ queryKey: entriesQK });

      // Show the person on THIS period's muster immediately, before any
      // attendance exists for them.
      setManualRosterIds((prev) => new Set(prev).add(cand.id));
      await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });
      void queryClient.invalidateQueries({ queryKey: ["shift-hours-map", unitId] });
      logActivity({
        module: "Attendance",
        action: "update",
        entityType: "muster_slot",
        entityId: cand.id,
        entityLabel: `${editLine ? "Edited line: " : ""}${cand.full_name} → ${allDesigNames.get(mapDesig ?? "") ?? mapSlot.designationName}${desigHasBothShifts(mapDesig) ? ` (${mapShift}h)` : ""}${mapAs === "reliever" ? " (R)" : ""} @ ${unit?.name ?? unitId}`,
      });
      toast.success(
        asReliever
          ? `${cand.full_name}: every duty here counts as OT`
          : editLine ? `${cand.full_name} saved` : `${cand.full_name} added. Mark P; Radiant counts it as regular or OT.`,
      );
      setMapSlot(null);
      setEditLine(null);
      setMapQuery("");
    } catch (e) {
      toast.error(errorText(e, "Failed to map employee"));
    } finally {
      setMapSaving(false);
    }
  };

  const unitDesigOptionsQ = useUnitDesignations(unitId);
  const allDesigNames = useMemo(
    () => new Map((unitDesigOptionsQ.data ?? []).map((d) => [d.id, d.name])),
    [unitDesigOptionsQ.data],
  );

  // Derived list of muster rows: one per (candidate, designation, duty length, reliever)
  const musterRows = useMemo(() => {
    const out: Array<{
      key: string;
      candidateId: string;
      designationId: string | null;
      designationName: string;
      emp: NonNullable<typeof employees>[number];
      isPrimary: boolean;
      /**
       * Reliever line — either an extra designation for the same person, or a
       * stand-in HR added ad-hoc from the muster search. Relievers can be
       * removed from the muster; regular deployed people cannot.
       */
      reliever?: boolean;
      /**
       * Ad-hoc stand-in: tracked as overtime only, so the attendance row is
       * read-only and only the OT row can be filled.
       */
      otOnly?: boolean;
      /** Contracted designation slot with nobody mapped yet — read-only placeholder. */
      vacant?: boolean;
      /** Open line offered past the contract's agreed quantity. */
      beyondAgreed?: boolean;
      /** Duty length for this line (0 = unit/designation default). */
      shiftHours?: number;
      /** candidate_units row backing this line, when there is one. */
      lineId?: string | null;
      variant?: string;
    }> = [];
    const seen = new Set<string>();
    const desigNameMap = new Map(
      contractDesignations.map((d) => [d.designationId, d.designationName]),
    );
    // Who actually has any attendance recorded inside this period?
    const candidatesWithEntries = new Set((entries ?? []).map((e) => e.candidate_id));

    for (const emp of employees ?? []) {
      // Joining date never hides real data: a person is only kept off a
      // historical sheet when they joined after the period AND have no
      // attendance recorded in it (i.e. they belong to a later month).
      if (emp.doj && emp.doj > periodEnd && !candidatesWithEntries.has(emp.id)) continue;
      // Same rule on the exit side: someone who left before this period started
      // and has no attendance in it belongs to earlier months only.
      const leftOn = (emp as { left_on?: string }).left_on;
      if (leftOn && leftOn < periodStart && !candidatesWithEntries.has(emp.id)) continue;
      // A guard may be deployed at many units — "is_home_mapped" here means
      // "regularly assigned to this unit", not "this is their only unit".
      const assigned = (emp as { is_home_mapped?: boolean }).is_home_mapped === true;
      const posted = ((emp as { lines?: UnitLine[] }).lines ?? []) as UnitLine[];
      const suggested = suggestedIds.has(emp.id) ? expectedById.get(emp.id) : undefined;
      const lines = suggested ? suggestedLine(posted, suggested) : posted;
      const savedLines = entries.filter((e) => e.candidate_id === emp.id);
      const pushRow = (
        designationId: string | null,
        variant: string,
        isPrimary: boolean,
        lineId: string | null,
      ) => {
        const k = rowKey(emp.id, designationId, variant);
        if (seen.has(k)) return;
        seen.add(k);
        const { shift, reliever } = parseVariant(variant);
        out.push({
          key: k,
          candidateId: emp.id,
          designationId,
          designationName:
            (designationId && (desigNameMap.get(designationId) || allDesigNames.get(designationId))) ||
            (designationId === emp.designation_id ? emp.designation : "") ||
            "—",
          emp,
          isPrimary,
          reliever,
          otOnly: false,
          shiftHours: shift,
          lineId,
          variant,
        });
      };
      if (lines.length) {
        for (const l of lines) {
          const lineDesig = l.designation_id ?? emp.designation_id;
          const shiftNum = isDutyHours(Number(Number(l.shift_hours))) ? Number(l.shift_hours) : 0;
          // Saved attendance is authoritative for regular vs reliever. When the
          // posting flag disagrees with the saved rows for the same designation
          // and duty length, show ONE line (the saved one) instead of a
          // phantom regular + reliever pair for the same person.
          // A posting with no duty length (0) is the default line: saved days
          // stamped with the unit's default 8h/12h belong to it, not to a
          // second row for the same person.
          const savedShift = (e: { shift_hours?: number | null }) =>
            isDutyHours(Number(Number(e.shift_hours))) ? Number(e.shift_hours) : 0;
          const sameShape = savedLines.filter(
            (e) =>
              (e.designation_id ?? null) === (lineDesig ?? null) &&
              (shiftNum === 0 || savedShift(e) === shiftNum),
          );
          // Closed period: a posting line with no saved days only renders as a
          // row of absents when the person's attendance sits on another line
          // (e.g. a different designation). Hide it; open periods keep it so
          // the day can still be marked.
          if (!sameShape.length && savedLines.length && periodEnd < todayStr) continue;
          const preferred =
            sameShape.find((e) => !!e.is_reliever === !!l.is_reliever) ?? sameShape[0];
          const variant = preferred
            ? lineVariant(savedShift(preferred), preferred.is_reliever)
            : addedAsRegular(lines, extraRows, emp.id, l)
              ? lineVariant(l.shift_hours, false)
              : lineVariant(l.shift_hours, l.is_reliever);
          pushRow(lineDesig, variant, true, l.id);
        }
      } else if (assigned && savedLines.length === 0) {
        // A legacy employee may be assigned through candidates.unit_id without
        // a candidate_units line. Give them a default line only on an empty
        // sheet. When saved attendance exists, its designation/duty/reliever
        // variants below are authoritative; adding this fallback too creates a
        // second, undeletable-looking row for the same employee.
        pushRow(emp.designation_id, lineVariant(0, !assigned), true, null);
      }

      // Lines that only exist through saved attendance (e.g. an older
      // designation or duty length) still show so they can be edited/removed.
      for (const e of savedLines) {
        pushRow(e.designation_id, lineVariant(e.shift_hours, e.is_reliever), false, null);
      }

      // Locally added extras for this candidate
      for (const xk of extraRows) {
        if (!xk.startsWith(emp.id + "|")) continue;
        const [, did, v] = xk.split("|");
        // The database decided regular or reliever, or stamped the duty length, on the first mark: that one line stands.
        const added = parseVariant(v ?? "0");
        if (out.some((o) => o.candidateId === emp.id && (o.designationId ?? NULL_DESIG) === did && (!added.shift || o.shiftHours === added.shift) && (!added.reliever || o.reliever))) continue;
        pushRow(did === NULL_DESIG ? null : did, v ?? "0", false, null);
      }
    }

    // Contracted designations always appear on the muster, even with nobody
    // mapped. For each designation we render `quantity` slots; slots already
    // filled by mapped employees are subtracted, the remainder show as
    // read-only vacant lines (no employee name / code / DOJ).
    const filledByDesignation = new Map<string, number>();
    for (const r of out) {
      if (!r.designationId) continue;
      filledByDesignation.set(r.designationId, (filledByDesignation.get(r.designationId) ?? 0) + 1);
    }
    for (const d of contractDesignations) {
      const filled = filledByDesignation.get(d.designationId) ?? 0;
      const vacantCount = Math.max(0, (d.quantity ?? 1) - filled);
      // Agreed deployment is a commitment, not a cap — billing runs on actuals.
      // Once the agreed count is filled we still offer one open line so more
      // people can be deployed on the same designation.
      const extraSlots = vacantCount === 0 ? 1 : 0;
      for (let i = 0; i < vacantCount + extraSlots; i += 1) {
        out.push({
          key: `vacant|${d.designationId}|${i}`,
          candidateId: "",
          designationId: d.designationId,
          designationName: d.designationName,
          emp: {
            id: "",
            full_name: "",
            employee_code: "",
            designation_id: d.designationId,
            designation: d.designationName,
            doj: null,
          } as unknown as NonNullable<typeof employees>[number],
          isPrimary: true,
          vacant: true,
          beyondAgreed: vacantCount === 0,
        });
      }
    }

    // Only the contract's designations belong on the muster. A line on any
    // other designation is hidden unless attendance was already saved on it
    // this period (kept so that saved data can still be corrected/removed).
    const onContract = new Set(contractDesignations.map((d) => d.designationId));
    const savedPairs = new Set((entries ?? []).map((e) => `${e.candidate_id}|${e.designation_id ?? ""}`));
    const kept = onContract.size
      ? out.filter((r) => r.vacant || (r.designationId && onContract.has(r.designationId)) || savedPairs.has(`${r.candidateId}|${r.designationId ?? ""}`))
      : out;
    // Group the sheet by designation so vacant slots sit with their peers.
    return kept
      .map((r, i) => ({ r, i }))
      .sort(
        (a, b) =>
          a.r.designationName.localeCompare(b.r.designationName) ||
          Number(a.r.vacant ?? false) - Number(b.r.vacant ?? false) ||
          a.i - b.i,
      )
      .map((x) => x.r);
  }, [employees, entries, extraRows, contractDesignations, periodStart, periodEnd, allDesigNames, todayStr, suggestedIds, expectedById]);

  // Lines saved on a role the contract doesn't have (they would bill 0): shown in red with a one-click move to a contract role.
  const offContractLines = useMemo(() => {
    if (!contractDesignations.length) return [] as { key: string; candidateId: string; designationId: string; name: string; designationName: string; days: number }[];
    const ids = contractDesignations.map((d) => d.designationId);
    const nameOf = (id: string) => contractDesignations.find((d) => d.designationId === id)?.designationName ?? allDesigNames.get(id);
    const out = new Map<string, { key: string; candidateId: string; designationId: string; name: string; designationName: string; days: number }>();
    for (const e of entries ?? []) {
      const did = e.designation_id ? String(e.designation_id) : "";
      if (!did || ids.includes(resolveContractDesignation(did, ids, nameOf))) continue;
      const key = `${e.candidate_id}|${did}`;
      const emp = (employees ?? []).find((x) => x.id === e.candidate_id);
      const row = out.get(key) ?? { key, candidateId: String(e.candidate_id), designationId: did, name: `${emp?.employee_code ? `${emp.employee_code} ` : ""}${emp?.full_name ?? ""}`.trim() || String(e.candidate_id), designationName: allDesigNames.get(did) ?? "Unknown role", days: 0 };
      row.days += 1;
      out.set(key, row);
    }
    return Array.from(out.values());
  }, [entries, contractDesignations, allDesigNames, employees]);
  offContractRef.current = offContractLines;
  // Worked days saved without any post at a client site: they cannot be billed until a post is chosen.
  const ownSite = !!(unit as { is_own_company?: boolean } | null | undefined)?.is_own_company;
  const noPostLines = useMemo(() => {
    const out = new Map<string, { key: string; candidateId: string; designationId: string; name: string; designationName: string; days: number }>();
    if (ownSite) return [];
    const counts = new Set(codes.filter((c) => c.counts_as_present || c.code === "PH").map((c) => c.code));
    for (const e of entries ?? []) {
      if (e.designation_id || !(counts.has(e.code) || Number(e.ot_hours) > 0)) continue;
      const key = `${e.candidate_id}|`;
      const emp = (employees ?? []).find((x) => x.id === e.candidate_id);
      const row = out.get(key) ?? { key, candidateId: String(e.candidate_id), designationId: "", name: `${emp?.employee_code ? `${emp.employee_code} ` : ""}${emp?.full_name ?? ""}`.trim() || "An employee not on this list", designationName: "no post", days: 0 };
      row.days += 1;
      out.set(key, row);
    }
    return Array.from(out.values());
  }, [entries, codes, employees, ownSite]);
  noPostRef.current = noPostLines;
  const offContractKeys = useMemo(() => new Set(offContractLines.map((l) => l.key)), [offContractLines]);

  // Saved attendance for people this sheet cannot show (disabled / inactive /
  // not mapped here any more). Payroll and the invoice apply the same
  // eligibility (period-roster), so these days are neither paid nor billed —
  // list them in red so nothing saved stays invisible.
  const hiddenAttendanceIds = useMemo(() => {
    if (!rosterMapped) return [] as string[];
    const shown = new Set((employees ?? []).map((e) => e.id));
    const desigName = new Map(((rosterRaw?.designations ?? []) as Array<{ id: string; name: string | null }>).map((d) => [d.id, d.name ?? ""]));
    const ids = new Set<string>();
    for (const e of entries as EntryRow[]) {
      if (shown.has(e.candidate_id)) continue;
      // Field Officer lines at a client site are never billed or paid here.
      if (!unitIsNonBillable && isFieldOfficerDesignationName(desigName.get(String(e.designation_id ?? "")) ?? "")) continue;
      if (String(e.code ?? "").trim() === "" && !(Number(e.ot_hours) > 0)) continue;
      ids.add(e.candidate_id);
    }
    if (savedEntries.length !== entries.length) {
      const counted = new Set(entries);
      for (const e of savedEntries) if (!counted.has(e)) ids.add(e.candidate_id);
    }
    return Array.from(ids).sort();
  }, [entries, savedEntries, employees, rosterMapped, rosterRaw, unitIsNonBillable]);
  const { data: hiddenPeople = [] } = useQuery({
    queryKey: ["attendance-hidden-people", unitId, hiddenAttendanceIds.join(",")],
    enabled: hiddenAttendanceIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("candidates")
        .select("id, employee_code, full_name, status, is_enabled, offboarded_at")
        .in("id", hiddenAttendanceIds);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; employee_code: string | null; full_name: string | null; status: string | null; is_enabled: boolean | null; offboarded_at: string | null }>;
    },
  });
  const hiddenAttendance = useMemo(
    () =>
      hiddenAttendanceIds.map((id) => {
        const p = hiddenPeople.find((x) => x.id === id);
        const leftOn = p ? leavingDay(p) : null;
        const saved = (savedEntries as EntryRow[]).filter((e) => e.candidate_id === id);
        const late = leftOn ? saved.filter((e) => e.entry_date > leftOn) : [];
        const mine = late.length ? late : saved;
        const days = new Set(mine.filter((e) => String(e.code ?? "").trim() !== "" || Number(e.ot_hours) > 0).map((e) => e.entry_date)).size;
        const why = !p ? "employee record not readable" : late.length ? `after the leaving date ${leftOn}` : p.status && !(ATTENDANCE_EMPLOYEE_STATUSES as readonly string[]).includes(p.status) ? `employee status is ${p.status}` : "not mapped to this site";
        return { id, name: `${p?.employee_code ? `${p.employee_code} ` : ""}${p?.full_name ?? id}`.trim(), days, why };
      }),
    [hiddenAttendanceIds, hiddenPeople, savedEntries],
  );
  const backOfficeLines = useMemo(
    () =>
      (employees ?? [])
        .filter((e) => backOfficeBilledIds.has(e.id))
        .map((e) => ({
          id: e.id,
          name: `${e.employee_code ? `${e.employee_code} ` : ""}${e.full_name}`.trim(),
          role: e.role_key || "back-office",
          days: new Set((entries as EntryRow[]).filter((x) => x.candidate_id === e.id && (String(x.code ?? "").trim() !== "" || Number(x.ot_hours) > 0)).map((x) => x.entry_date)).size,
        })),
    [employees, backOfficeBilledIds, entries],
  );
  const moveOffContractLine = async (line: { key: string; candidateId: string; designationId: string }) => {
    const target = moveTarget[line.key];
    if (!target || blockedByUpload()) return;
    setMovingKey(line.key);
    try {
      const lines = supabase
        .from("attendance_entries")
        .update({ designation_id: target } as never)
        .eq("unit_id", unitId)
        .eq("candidate_id", line.candidateId)
        .gte("entry_date", periodStart)
        .lte("entry_date", periodEnd);
      const { data: moved, error } = await (line.designationId ? lines.eq("designation_id", line.designationId) : lines.is("designation_id", null)).select("id");
      if (error) throw error;
      if (!moved?.length) throw new Error("Nothing was moved. Refresh the sheet and check that you may edit it");
      await queryClient.invalidateQueries({ queryKey: entriesQK });
      await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });
      toast.success("Moved to the contract designation");
    } catch (e) {
      toast.error(errorText(e, "Could not move this line"));
    } finally {
      setMovingKey(null);
    }
  };

  // Client-side filter: name / employee_code / designation substring match.
  const visibleMusterRows = useMemo(() => {
    const q = musterQuery.trim().toLowerCase();
    if (!q) return musterRows;
    return musterRows.filter((r) => {
      const hay =
        `${r.emp.full_name ?? ""} ${r.emp.employee_code ?? ""} ${r.designationName ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [musterRows, musterQuery]);

  // ---- Mutations ----

  // Supabase/PostgREST errors are plain objects, not Error instances — without
  // this the UI collapsed every database rejection into a bare "Failed to save".
  const saveErrorMessage = (e: unknown): string => networkErrorMessage(e, "Failed to save");

  // The same writer as the background uploads (attendance-entry-writes.ts), bound to this page's sheet.
  const entryWriter = createEntryWriter({
    unitId, periodStart, periodEnd, todayStr, periodCells, codeMap, contractDesignations, maxPDaysByDesignation, unitMaxPDays, entryMap, rosterEmployees, toast,
  });
  const { prepareEntryWrite } = entryWriter;
  const saveEntryWrites = (writes: PreparedEntryWrite[]) => {
    // Told before the save starts: a sheet being read for this site then leaves these cells as marked here.
    attendanceUploads.noteHandEdits({ unitId, periodStart, periodEnd }, writes.flatMap((w) => w.payload));
    return entryWriter.saveEntryWrites(writes);
  };

  // ---- Sheet cache after a save -------------------------------------------
  // A save patches the cached period rows with what the database returned, then
  // re-reads only the touched people's rows here: the database attendance rules
  // recompute a guard's whole month (role / ED flags on their other rows), so a
  // person's complete re-read captures every side effect — no full-sheet re-read.
  const entriesSaveGen = useRef(new Map<string, number>());
  const refreshEntriesForCandidates = (candidateIds: string[]) => {
    const ids = Array.from(new Set(candidateIds.filter(Boolean)));
    if (!ids.length) return;
    const key = entriesQK;
    const gens = new Map(ids.map((id) => {
      const next = (entriesSaveGen.current.get(id) ?? 0) + 1;
      entriesSaveGen.current.set(id, next);
      return [id, next] as const;
    }));
    void fetchCandidateEntriesForPeriod({ unitId, candidateIds: ids, start: periodStart, end: periodEnd })
      .then((fresh) => {
        // A newer save of the same person re-reads them itself; never let this
        // older read overwrite it.
        const current = ids.filter((id) => entriesSaveGen.current.get(id) === gens.get(id));
        if (!current.length) return;
        const keep = new Set(current);
        queryClient.setQueryData<EntryRow[]>(key, (old) =>
          replaceCandidateEntryRows(old, current, (fresh as EntryRow[]).filter((r) => keep.has(r.candidate_id))));
      })
      .catch(() => queryClient.invalidateQueries({ queryKey: key }));
  };
  const applySavedEntries = async (saved: EntryRow[], candidateIds: string[]) => {
    // A full re-read already in flight may predate this save: let it finish
    // and read again (the previous behaviour) rather than race it.
    if (queryClient.getQueryState(entriesQK)?.fetchStatus === "fetching") {
      void queryClient.invalidateQueries({ queryKey: entriesQK });
      return;
    }
    if (saved.length) queryClient.setQueryData<EntryRow[]>(entriesQK, (old) => patchAttendanceEntryRows(old, saved));
    refreshEntriesForCandidates(candidateIds);
  };

  /** Lines cannot be deleted, moved or submitted under a sheet that is still being read into this muster. */
  const blockedByUpload = () => {
    if (!attendanceUploads.activeFor(sheetKey)) return false;
    toast.error("A sheet is being read into this attendance. Wait for it to finish.");
    return true;
  };

  const confirm = useConfirm();
  const deleteMusterLine = async (mr: {
    key: string;
    candidateId: string;
    designationId: string | null;
    designationName: string;
    emp: { full_name: string };
    lineId?: string | null;
    variant?: string;
  }) => {
    const v = parseVariant(mr.variant);
    const ok = await confirm({
      title: "Delete this line?",
      description: `${mr.emp.full_name} — ${mr.designationName}${v.shift ? ` ${v.shift}h` : ""}${v.reliever ? " (R)" : ""}. Its attendance for ${formatDate(periodStart)} to ${formatDate(periodEnd)} will be deleted.`,
      confirmText: "Delete",
      destructive: true,
    } as never);
    if (!ok || blockedByUpload()) return;
    try {
      let q = supabase
        .from("attendance_entries")
        .delete()
        .eq("unit_id", unitId)
        .eq("candidate_id", mr.candidateId)
        .eq("shift_hours" as never, v.shift as never)
        .eq("is_reliever" as never, v.reliever as never)
        .gte("entry_date", periodStart)
        .lte("entry_date", periodEnd);
      q = mr.designationId ? q.eq("designation_id", mr.designationId) : q.is("designation_id", null);
      const { error } = await q;
      if (error) throw error;
      // Another visible line for the same person (e.g. a different duty length or
      // designation saved at this site) still needs the posting: removing it would
      // drop the person from the roster and silently hide that line's attendance.
      const hasSiblingLine = musterRows.some(
        (r) => !r.vacant && r.candidateId === mr.candidateId && r.key !== mr.key,
      );
      if (mr.lineId && !hasSiblingLine) {
        // A posting belongs to this exact muster line. Removing its row by id
        // leaves the same person's regular/reliever sibling posting untouched.
        const { error: unlinkError } = await supabase
          .from("candidate_units")
          .delete()
          .eq("id", mr.lineId);
        if (unlinkError) throw unlinkError;
      }
      setExtraRows((prev) => {
        const next = new Set(prev);
        next.delete(mr.key);
        return next;
      });
      // If that was the person's last line here, drop them from this sheet
      // entirely instead of falling back to their master designation.
      if (!hasSiblingLine) {
        setManualRosterIds((prev) => {
          const next = new Set(prev);
          next.delete(mr.candidateId);
          return next;
        });
      }
      await queryClient.invalidateQueries({ queryKey: entriesQK });
      await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });
      logActivity({
        module: "Attendance",
        action: "delete",
        entityType: "muster_line",
        entityId: mr.candidateId,
        entityLabel: `${mr.emp.full_name} — ${mr.designationName}${v.shift ? ` ${v.shift}h` : ""}${v.reliever ? " (R)" : ""} @ ${unit?.name ?? unitId}`,
      });
      toast.success("Line deleted");
    } catch (e) {
      toast.error(saveErrorMessage(e));
    }
  };
  const [clearingAll, setClearingAll] = useState(false);
  const handleClearAll = async () => {
    if (!editable) {
      toast.error("Sheet is locked");
      return;
    }
    const ok = await confirm({
      title: "Clear all attendance?",
      description: `This deletes every attendance entry on this sheet for ${dateRangeLabel(periodStart, periodEnd)}. This cannot be undone.`,
      confirmText: "Clear all",
      destructive: true,
    });
    if (!ok || blockedByUpload()) return;
    setClearingAll(true);
    try {
      const { error, count } = await supabase
        .from("attendance_entries")
        .delete({ count: "exact" })
        .eq("unit_id", unitId)
        .gte("entry_date", periodStart)
        .lte("entry_date", periodEnd);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: entriesQK });
      attendanceUploads.clearUnclear(sheetKey);
      const n = count ?? 0;
      toast.success(`Cleared ${n} entr${n === 1 ? "y" : "ies"}`);
      logActivity({
        module: "Attendance",
        action: "Clear all entries",
        details: { unit_id: unitId, period_start: periodStart, period_end: periodEnd, deleted: n },
      }).catch(() => {});
    } catch (e) {
      toast.error(errorText(e, "Failed to clear"));
    } finally {
      setClearingAll(false);
    }
  };

  // Drag-to-select state — a selection is a set of cells (`rowKey|date`),
  // so a drag can span both horizontally (days) and vertically (employees).
  type CellRef = { rowKey: string; date: string };
  const [selAnchor, setSelAnchor] = useState<CellRef | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedCells, setSelectedCells] = useState<Set<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerCells, setPickerCells] = useState<string[]>([]);

  const [otSelAnchor, setOtSelAnchor] = useState<CellRef | null>(null);
  const [isOtDragging, setIsOtDragging] = useState(false);
  const [otSelectedCells, setOtSelectedCells] = useState<Set<string>>(new Set());
  const [otPickerOpen, setOtPickerOpen] = useState(false);
  const [otCustomHours, setOtCustomHours] = useState("");
  const [otCustomMinutes, setOtCustomMinutes] = useState("");
  const [otListening, setOtListening] = useState(false);
  const otRecognitionRef = useRef<{ stop: () => void } | null>(null);
  const [otPickerCells, setOtPickerCells] = useState<string[]>([]);

  // ---- OCR / Excel upload state ----
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadKind, setUploadKind] = useState<"image" | "excel" | null>(null);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  // Several photos of the same muster (page 1, page 2, …) are read one after
  // another so a multi-page sheet can be uploaded in one go.
  const [uploadImages, setUploadImages] = useState<UploadPage[]>([]);
  // Reading itself lives in the app-wide upload list (attendance-uploads.ts), so it carries on when this page closes.
  const uploadJobs = useAttendanceUploads();
  const uploadResult = useSheetUploadResult(sheetKey);
  /** The upload started (or reopened) in this dialog. */
  const [dialogJobId, setDialogJobId] = useState<string | null>(null);
  const activeJob = uploadJobs.find((j) => j.key === sheetKey && (j.status === "queued" || j.status === "running")) ?? null;
  const dialogJob = activeJob ?? uploadJobs.find((j) => j.id === dialogJobId) ?? null;
  const processingOcr = Boolean(activeJob);
  const ocrSummary = dialogJobId && uploadResult?.jobId === dialogJobId ? uploadResult.summary : null;
  const uploadReadyToContinue = Boolean(ocrSummary) && !processingOcr;
  const uncertainCells: ReadonlySet<string> = uploadResult?.unclear ?? NO_CELLS;
  // Post-upload accuracy check: always asks the user to verify; lists every
  // spot where the read may not match the uploaded sheet.
  const verifyReport = uploadResult?.source ? uploadResult : null;
  const missingPeople = uploadResult?.missing ?? [];
  const [verifyOpen, setVerifyOpen] = useState(false);
  verifyReportRef.current = verifyReport;
  // The open sheet shows its own results; its finished upload leaves the tray.
  useEffect(() => attendanceUploads.view(sheetKey), [sheetKey]);
  useEffect(() => {
    if (activeJob && uploadOpen) setDialogJobId(activeJob.id);
  }, [activeJob, uploadOpen]);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  // Document-scan state: every photo is auto-cropped, straightened and cleaned
  // before it is read, and the person is told when a photo is too poor to use.
  const [preparingScan, setPreparingScan] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  // The camera opens as its own dialog, so the upload dialog is hidden while it
  // is on screen. Without this flag the hide would wipe the pages just captured.
  const skipUploadResetRef = useRef(false);
  const autoReadRef = useRef(false);
  /** Files behind the current scan, kept as the attendance card once the sheet is read. */
  const scanSourceRef = useRef<File[]>([]);
  /** Only the latest choice of files may fill the dialog; slow photo cleaning of an earlier one is ignored. */
  const pickRef = useRef(0);
  const [useCleaned, setUseCleaned] = useState(true);

  const detectKind = (file: File): "image" | "excel" | null => {
    const name = file.name.toLowerCase();
    if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|heic|heif|bmp|gif)$/.test(name))
      return "image";
    if (/\.(xlsx|xls|xlsm|csv|ods)$/.test(name)) return "excel";
    return null;
  };

  const readImageDataUrl = async (file: File) => {
    // Keep handwriting legible: attendance accuracy depends on cell detail, so
    // only very large photos are scaled down, at high JPEG quality.
    try {
      return await downscaleImage(file, 2200, 0.92);
    } catch {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read image"));
        reader.readAsDataURL(file);
      });
    }
  };

  /**
   * Run every picked photo through the document scanner: find the sheet, remove
   * the camera angle, flatten shadows and sharpen. The untouched photo is kept
   * so a bad crop can always be overridden.
   */
  const prepareScans = async (files: File[]): Promise<UploadPage[]> => {
    const out: UploadPage[] = [];
    for (const f of files) {
      try {
        const scan = await scanDocument(f);
        out.push({
          name: f.name,
          dataUrl: scan.dataUrl,
          originalDataUrl: scan.originalDataUrl,
          cropped: scan.cropped,
          quality: scan.quality,
        });
      } catch {
        const raw = await readImageDataUrl(f);
        out.push({
          name: f.name,
          dataUrl: raw,
          originalDataUrl: raw,
          cropped: false,
          quality: null,
        });
      }
    }
    return out;
  };

  const onPickUploadFiles = async (picked: File[]) => {
    // The original files (PDF / photos / Excel) become the attendance card once the sheet is read.
    scanSourceRef.current = picked;
    const pick = (pickRef.current += 1);
    setPreparingScan(false);
    let files = picked;
    if (picked.some((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name))) {
      setPreparingScan(true);
      try {
        const { pdfToImageFiles } = await import("@/lib/pdf-pages");
        const expanded: File[] = [];
        for (const f of picked) {
          if (f.type === "application/pdf" || /\.pdf$/i.test(f.name))
            expanded.push(...(await pdfToImageFiles(f)));
          else expanded.push(f);
        }
        if (pick !== pickRef.current) return;
        files = expanded;
        if (!files.length) {
          toast.error("The PDF has no pages to read.");
          setPreparingScan(false);
          return;
        }
      } catch {
        if (pick !== pickRef.current) return;
        toast.error("Could not open the PDF. Try another file.");
        setPreparingScan(false);
        return;
      }
      setPreparingScan(false);
    }
    setUploadFile(files[0] ?? null);
    setUploadPreview(null);
    setUploadImages([]);
    setUploadKind(null);
    setDialogJobId(null);
    if (!files.length) return;

    const kinds = files.map(detectKind);
    if (kinds.some((k) => k === null)) {
      toast.error("Unsupported file. Choose images or an Excel/CSV file.");
      return;
    }
    const images = files.filter((_, i) => kinds[i] === "image");
    if (images.length && images.length !== files.length) {
      toast.error("Upload photos together, or one Excel/CSV file — not both at once.");
      return;
    }
    if (!images.length && files.length > 1) {
      toast.error("Only one Excel/CSV file can be imported at a time.");
      setUploadFile(files[0] ?? null);
      setUploadKind("excel");
      setUploadPreview(files[0]?.name ?? null);
      return;
    }

    if (images.length) {
      setUploadKind("image");
      setUseCleaned(true);
      setPreparingScan(true);
      void prepareScans(images)
        .then((list) => {
          if (pick !== pickRef.current) return;
          setUploadImages(list);
          setUploadPreview(list[0]?.dataUrl ?? null);
          const poor = list.filter((p) => p.quality?.verdict === "poor");
          if (poor.length) {
            toast.warning(
              poor.length === 1
                ? `${poor[0]!.name}: ${poor[0]!.quality?.hint ?? "photo quality is poor"}`
                : `${poor.length} photos are unclear — check the tips shown on each`,
            );
          }
        })
        .catch(() => pick === pickRef.current && toast.error("Could not read the selected photos."))
        .finally(() => pick === pickRef.current && setPreparingScan(false));
    } else {
      setUploadKind("excel");
      setUploadPreview(files[0]!.name);
    }
  };

  /** Hide the upload dialog (keeping its state) and open the camera scanner. */
  const openCameraScan = () => {
    if (activeJob) {
      setUploadOpen(true);
      return;
    }
    skipUploadResetRef.current = true;
    setUploadOpen(false);
    setCameraOpen(true);
  };

  /** The files to keep as the card: picked files as they are, camera captures as the cleaned scan pages. */
  const cardFilesOf = (picked: File[], pages: UploadPage[], cleaned: boolean, code: string) => async (): Promise<File[]> =>
    picked.length
      ? picked
      : Promise.all(
          pages.map(async (p, i) => {
            const blob = await (await fetch(cleaned ? p.dataUrl : p.originalDataUrl)).blob();
            const ext = blob.type === "image/png" ? "png" : "jpg";
            return new File([blob], `${code} scan ${i + 1}.${ext}`, { type: blob.type || "image/jpeg" });
          }),
        );

  const keepingCardRef = useRef(false);
  const [keepingCard, setKeepingCard] = useState(false);
  /** "Attach as card only": keep the file as this period's attendance card without filling the muster. */
  const keepScanAsCard = async () => {
    if (blockedByUpload() || keepingCardRef.current) return false;
    keepingCardRef.current = true;
    setKeepingCard(true);
    try {
      const files = await cardFilesOf(scanSourceRef.current, uploadImages, useCleaned, unit?.code ?? "attendance")();
      if (!files.length) return false;
      await saveSheetAsCard({ queryClient, unitId, periodStart, periodEnd }, files);
      toast.success("Sheet saved as the attendance card");
      return true;
    } catch (e) {
      toast.warning(`The scanned sheet could not be saved as the attendance card: ${errorText(e, "try again")}`);
      return false;
    } finally {
      keepingCardRef.current = false;
      setKeepingCard(false);
    }
  };

  /** Accept pages captured with the live camera scanner. */
  const onCameraCapture = (
    captured: Array<{ name: string; dataUrl: string; scan: ScanResult }>,
  ) => {
    if (!captured.length) return;
    scanSourceRef.current = [];
    pickRef.current += 1;
    setPreparingScan(false);
    const list: UploadPage[] = captured.map((c) => ({
      name: c.name,
      dataUrl: c.scan.dataUrl,
      originalDataUrl: c.scan.originalDataUrl,
      cropped: c.scan.cropped,
      quality: c.scan.quality,
    }));
    setUploadKind("image");
    setUseCleaned(true);
    setUploadImages(list);
    setUploadPreview(list[0]!.dataUrl);
    setUploadFile(new File([], list[0]!.name, { type: "image/jpeg" }));
    setDialogJobId(null);
    setUploadOpen(true);
    // Start reading straight away — the person already confirmed the scan.
    autoReadRef.current = true;
  };

  /**
   * Hand the chosen file to the background uploads. Everything the read needs — site, period, roster,
   * codes, contract roles — is fixed here, now; from this point it never looks at the open page.
   */
  const startUpload = async () => {
    if (!editable || !canUpload) return void toast.error(canUpload ? "Sheet is locked" : "You do not have permission to upload attendance");
    if (!codes.length) return void toast.error("No attendance codes configured");
    if (!unit || !contractInfo || !rosterMapped || !shiftsLoaded || !entriesLoaded || !sheetLoaded)
      return void toast.error("This sheet is still loading. Try again in a moment.");
    const isExcel = uploadKind === "excel";
    const pages = uploadImages.map((p) => ({
      name: p.name,
      dataUrl: useCleaned ? p.dataUrl : p.originalDataUrl,
      // The automatic crop can cut a tilted or glary photo down to a strip — if the
      // cleaned page reads nothing, read the original photo before giving up.
      fallback: useCleaned && p.originalDataUrl !== p.dataUrl ? p.originalDataUrl : undefined,
    }));
    if (isExcel ? !uploadFile : !pages.length) return void toast.error(isExcel ? "Choose a file first" : "Choose an image first");
    // Older databases keep adding people straight from the sheet; otherwise a person decides ("Create employee").
    const createMissing = await queryClient.fetchQuery({ queryKey: createSwitchQK, staleTime: 5 * 60_000, queryFn: fetchCreateFromAttendance })
      .then((v) => v === "legacy", () => false);
    const context: AttendanceImportContext = {
      createMissing,
      queryClient, unitId, unit, periodStart, periodEnd, periodCells, codes, contractDesignations, shiftMap, musterRows,
      rosterEmployees, entryMap, maxPDaysByDesignation, unitMaxPDays, unitPhDayValue,
      woPaidOn: (designationId, shift, date) => woAsPresent || weeklyOffPaidOn(woRules, designationId, shift, date, (id) => allDesigNames.get(id)),
      contractId: contractInfo.contractId ?? null,
      rights: { canMark, canApprove },
    };
    const cardFiles = cardFilesOf(scanSourceRef.current, uploadImages, useCleaned, unit.code ?? "attendance");
    try {
      const started = attendanceUploads.enqueue({
        unitId,
        periodStart,
        periodEnd,
        siteName: unit.name || unit.code || "Site",
        siteCode: unit.code,
        kind: isExcel ? "excel" : "image",
        pages: isExcel ? 1 : pages.length,
        task: createAttendanceUploadTask(context, isExcel ? { kind: "excel", file: uploadFile!, cardFiles } : { kind: "image", pages, cardFiles }),
        onListChanged: () => void queryClient.invalidateQueries({ queryKey: [SCAN_JOBS_QK] }),
      });
      if (started.ok) setDialogJobId(started.id);
      else toast.error(started.reason);
    } catch (e) {
      toast.error(errorText(e, "Could not start the upload"));
    }
  };

  const processUpload = () => {
    if (uploadReadyToContinue) {
      setUploadOpen(false);
      return;
    }
    if (dialogJob?.status === "failed" && dialogJob.canRetry) {
      const again = attendanceUploads.retry(dialogJob.id);
      if (!again.ok) toast.error(again.reason);
      return;
    }
    startUpload();
  };

  // Photos captured with the camera scanner start reading on their own, so the
  // progress bar appears immediately after "Use this scan".
  useEffect(() => {
    if (!autoReadRef.current) return;
    if (!uploadOpen || processingOcr || preparingScan || !uploadImages.length) return;
    autoReadRef.current = false;
    startUpload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadOpen, uploadImages, processingOcr, preparingScan]);

  const cellKey = (rowKey: string, date: string) => `${rowKey}|${date}`;
  const splitCellKey = (k: string) => {
    const i = k.lastIndexOf("|");
    return { rowKey: k.slice(0, i), date: k.slice(i + 1) };
  };
  type MusterRowT = (typeof musterRows)[number];
  const attCellBlocked = (mr: MusterRowT, date: string) =>
    date > todayStr ||
    (typeof mr.emp.doj === "string" && date < mr.emp.doj) ||
    Boolean(mr.vacant) ||
    Boolean(mr.otOnly);
  const otCellBlocked = (mr: MusterRowT, date: string) =>
    date > todayStr || (typeof mr.emp.doj === "string" && date < mr.emp.doj) || Boolean(mr.vacant);

  /** Rectangular selection between two cells — spans rows and days. */
  const buildRect = (
    anchor: CellRef,
    cur: CellRef,
    blocked: (mr: MusterRowT, date: string) => boolean,
    rows: MusterRowT[],
  ) => {
    const rowIdx = new Map(rows.map((r, i) => [r.key, i]));
    const r1 = rowIdx.get(anchor.rowKey);
    const r2 = rowIdx.get(cur.rowKey);
    const d1 = periodCells.findIndex((c) => c.date === anchor.date);
    const d2 = periodCells.findIndex((c) => c.date === cur.date);
    const out = new Set<string>();
    if (r1 == null || r2 == null || d1 < 0 || d2 < 0) {
      out.add(cellKey(cur.rowKey, cur.date));
      return out;
    }
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r += 1) {
      const mr = rows[r];
      if (!mr) continue;
      for (let d = Math.min(d1, d2); d <= Math.max(d1, d2); d += 1) {
        const date = periodCells[d]?.date;
        if (!date || blocked(mr, date)) continue;
        out.add(cellKey(mr.key, date));
      }
    }
    return out;
  };

  useEffect(() => {
    if (!isDragging) return;
    const onUp = () => {
      setIsDragging(false);
      setSelectedCells((current) => {
        if (current.size > 0) {
          setPickerCells(Array.from(current).sort());
          setPickerOpen(true);
          setSelAnchor(null);
          return new Set();
        }
        return current;
      });
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [isDragging]);

  useEffect(() => {
    if (!isOtDragging) return;
    const onUp = () => {
      setIsOtDragging(false);
      setOtSelectedCells((current) => {
        if (current.size > 0) {
          setOtPickerCells(Array.from(current).sort());
          setOtPickerOpen(true);
          setOtSelAnchor(null);
          return new Set();
        }
        return current;
      });
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [isOtDragging]);

  const openPickerForSelection = () => {
    if (selectedCells.size === 0) return;
    setPickerCells(Array.from(selectedCells).sort());
    setPickerOpen(true);
  };

  const openOtPickerForSelection = () => {
    if (otSelectedCells.size === 0) return;
    const cells = Array.from(otSelectedCells).sort();
    setOtPickerCells(cells);
    // Prefill the custom boxes with the cell's existing ED so a spoken
    // duration (e.g. "1 hour 35 minutes") reads back exactly as entered.
    const first = cells[0] ?? null;
    if (first) {
      const { rowKey } = splitCellKey(first);
      const row = findRow(rowKey);
      const storedDays = entryMap.get(first)?.ot_hours ?? 0;
      // Same duty length the save uses (the row's own 8h/12h line), so the
      // hours typed read back exactly.
      const shift = row ? rowShiftHours(row.key) : 8;
      const hours = Math.round(storedDays * shift * 100) / 100;
      if (hours > 0) {
        const h = Math.floor(hours);
        const m = Math.round((hours - h) * 60);
        setOtCustomHours(String(h));
        setOtCustomMinutes(m ? String(m) : "");
      } else {
        setOtCustomHours("");
        setOtCustomMinutes("");
      }
    }
    setOtPickerOpen(true);
  };

  const clearSelection = () => {
    setSelectedCells(new Set());
    setSelAnchor(null);
  };
  const clearOtSelection = () => {
    setOtSelectedCells(new Set());
    setOtSelAnchor(null);
  };

  const findRow = (k: string | null) => musterRows.find((r) => r.key === k);

  /** Group a flat list of cell keys into { rowKey → dates[] }. */
  const groupCells = (cells: string[]) => {
    const map = new Map<string, string[]>();
    for (const c of cells) {
      const { rowKey, date } = splitCellKey(c);
      const list = map.get(rowKey) ?? [];
      list.push(date);
      map.set(rowKey, list);
    }
    return map;
  };

  const selectionLabel = (cells: string[]) => {
    const grouped = groupCells(cells);
    if (grouped.size === 1) {
      const row = findRow(Array.from(grouped.keys())[0] ?? null);
      return row ? `${row.emp.full_name ?? ""} — ${row.designationName ?? ""}` : "";
    }
    return `${grouped.size} employees`;
  };

  // Contractual shift length for a muster row (8h / 12h) — never hard-coded,
  // it comes from the unit's active contract resource line.
  const rowShiftHours = (k: string | null) => {
    const row = findRow(k);
    if (isDutyHours(Number(row?.shiftHours))) return Number(row?.shiftHours);
    return shiftHoursFor(shiftMap, unitId, row?.designationId ?? null, row?.candidateId || null);
  };

  // Clock duration label: 1.58 -> "1h 35m", 1.5 -> "1h 30m", 2 -> "2h".
  const formatEdDuration = (h: number) => {
    const totalMin = Math.round(h * 60);
    const hh = Math.floor(totalMin / 60);
    const mm = totalMin % 60;
    if (hh === 0) return `${mm}m`;
    return mm ? `${hh}h ${mm}m` : `${hh}h`;
  };

  // Undo of the last marking: saved through the same writer, so locks and limits still apply. The ref always
  // holds the page's present state, so a day changed since then is never overwritten.
  const undoRef = useRef<(steps: UndoStep[]) => Promise<void>>(async () => undefined);
  undoRef.current = async (steps) => {
    if (blockedByUpload()) return;
    if (!undoStillFits(steps, (key, date) => savedEntryMap.get(`${key}|${date}`))) {
      toast.error("These days were changed again, so nothing was undone.");
      return;
    }
    const byLine = new Map<string, UndoStep[]>();
    for (const s of steps) byLine.set(s.rowKey, [...(byLine.get(s.rowKey) ?? []), s]);
    const touched: string[] = [];
    try {
      const writes: PreparedEntryWrite[] = [];
      for (const [key, list] of byLine) {
        const row = findRow(key);
        if (!row) throw new Error("This person is no longer on the sheet, so nothing was undone.");
        const write = prepareEntryWrite(row.candidateId, row.designationId, list.map((s) => ({ entry_date: s.date, ...s.before })), { variant: row.variant });
        if (!write) continue;
        writes.push(write);
        touched.push(row.candidateId);
      }
      const { saved } = await saveEntryWrites(writes);
      await applySavedEntries(saved, touched);
      if (phone) setDaySave(null);
      else toast.success("Undone");
    } catch (e) {
      refreshEntriesForCandidates(touched);
      toast.error(saveErrorMessage(e));
    }
  };

  // On a phone the line under the day says what was saved (with Undo); elsewhere a short message does.
  const announceSaved = (message: string, brief: string, steps: UndoStep[] | null) => {
    const undo = steps ? () => void undoRef.current(steps) : undefined;
    if (phone) setDaySave({ state: "saved", text: brief, undo });
    else toast.success(message, undo ? { duration: 10_000, action: { label: "Undo", onClick: undo } } : undefined);
  };

  const applyCodeToCells = async (
    cells: string[],
    code: string,
  ): Promise<boolean> => {
    const grouped = groupCells(cells);
    if (grouped.size === 0) return false;
    const touched: string[] = [];
    try {
      let blocked = 0;
      // Every line's cells are prepared first and saved in ONE upsert.
      const writes: PreparedEntryWrite[] = [];
      const marks: Array<{ rowKey: string; date: string; before: EntryRow | undefined; asked: { code: string; ot_hours: number } }> = [];
      for (const [rowKey, dates] of grouped) {
        const row = findRow(rowKey);
        if (!row) continue;
        // Reliever / extra-designation lines are Extra Duty only — they can
        // never carry a regular attendance code.
        if (row.otOnly) {
          blocked += dates.length;
          continue;
        }
        const rows = dates.map((d) => ({
          entry_date: d,
          code,
          ot_hours: otKeptWithNewCode(savedEntryMap.get(`${row.key}|${d}`), entryMap.get(`${row.key}|${d}`)),
        }));
        const write = prepareEntryWrite(row.candidateId, row.designationId, rows, {
          variant: row.variant,
        });
        if (write) {
          writes.push(write);
          touched.push(row.candidateId);
          for (const c of write.capped)
            marks.push({ rowKey: row.key, date: c.entry_date, before: savedEntryMap.get(`${row.key}|${c.entry_date}`), asked: { code: c.code, ot_hours: c.ot_hours } });
        }
      }
      const { count: applied, saved } = await saveEntryWrites(writes);
      const savedAt = new Map(saved.map((e) => [`${entryRowKey(e)}|${e.entry_date}`, e]));
      const steps = undoPlan(
        marks.map((m) => ({ ...m, saved: savedAt.get(`${m.rowKey}|${m.date}`) })),
        writes.reduce((n, w) => n + w.convertedDays, 0),
      );
      if (blocked > 0) {
        toast.error("Reliever lines are Extra Duty only — mark ED hours on the ED row instead");
      }

      await applySavedEntries(saved, touched);
      if (!phone) setPickerOpen(false); // a phone has closed it already; the next one may be open by now
      setSelectedCells(new Set());
      setSelAnchor(null);
      if (applied > 0) {
        const one = marks.length === 1 ? findRow(marks[0].rowKey)?.emp.full_name.split(" ")[0] : "";
        announceSaved(`Applied ${code || "Clear"} to ${applied} cell${applied > 1 ? "s" : ""}`, `${code || "–"} · ${one || applied}`, steps);
      } else if (phone) setDaySave(null);
      return applied > 0;
    } catch (e) {
      // The write may still have reached the database (e.g. a read-back
      // mismatch): show what is actually saved for these people.
      refreshEntriesForCandidates(touched);
      phoneSaveFailed.current = true;
      if (phone) setDaySave({ state: "error", text: "" });
      toast.error(saveErrorMessage(e));
      return false;
    }
  };

  const applyCodeToSelection = async (code: string) => {
    if (!phone) return applyCodeToCells(pickerCells, code);
    // A phone closes the choices at once and saves in turn with the other taps.
    const cells = pickerCells;
    setPickerOpen(false);
    return inTurn(() => latestApply.current(cells, code));
  };

  // Voice input for the custom ED time: speak "1 hour 30 minutes" (or
  // "one and a half hours", "90 minutes", "one thirty", …) and the hours /
  // minutes boxes fill in automatically.
  const toggleOtVoiceInput = () => {
    if (otListening) {
      otRecognitionRef.current?.stop();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      toast.error("Voice input is not supported in this browser — please type hours and minutes");
      return;
    }
    const recognition = new Ctor();
    otRecognitionRef.current = recognition;
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    let settled = false;
    recognition.onresult = (event) => {
      settled = true;
      const transcript = Array.from(event.results as ArrayLike<{ 0: { transcript: string } }>)
        .map((r) => r[0].transcript)
        .join(" ");
      const parsed = parseDurationWords(transcript);
      if (!parsed) {
        toast.error(`Heard "${transcript}" — could not read a duration. Try "1 hour 30 minutes".`);
        return;
      }
      setOtCustomHours(String(parsed.hours));
      setOtCustomMinutes(parsed.minutes ? String(parsed.minutes) : "");
      toast.success(`Heard ${parsed.hours} hr ${parsed.minutes} min — tap "Apply custom ED"`);
    };
    recognition.onerror = (event) => {
      settled = true;
      if (event.error !== "aborted" && event.error !== "no-speech") {
        toast.error("Could not hear you — check microphone permission and try again");
      }
    };
    recognition.onend = () => {
      if (!settled) toast.error("Didn't catch that — tap the mic and say e.g. \"1 hour 30 minutes\"");
      setOtListening(false);
      otRecognitionRef.current = null;
    };
    try {
      recognition.start();
      setOtListening(true);
toast.info("Listening… say e.g. \"1 hour 30 minutes\"");
    } catch {
      setOtListening(false);
      toast.error("Could not start the microphone");
    }
  };

  // Clock hours, or half / whole duties. It is stored as ED *days*, converted with each
  // row's contractual duty length (`otDuties`: 4 decimals, so 1h on an 8h duty reads back as exactly 1h).
  const applyOtToSelection = async (hours: number, unit: OtUnit = "hours", cells = otPickerCells): Promise<boolean> => {
    const grouped = groupCells(cells);
    if (grouped.size === 0) return false;
    const touched: string[] = [];
    try {
      let count = 0;
      // Every line's cells are prepared first and saved in ONE upsert.
      const writes: PreparedEntryWrite[] = [];
      const marks: Array<{ rowKey: string; date: string; before: EntryRow | undefined; asked: { code: string; ot_hours: number } }> = [];
      for (const [rowKey, dates] of grouped) {
        const row = findRow(rowKey);
        if (!row) continue;
        const otDays = otDuties(hours, unit, rowShiftHours(row.key));

        const rows = dates.map((d) => ({
          entry_date: d,
          ...markWithNewOt(savedEntryMap.get(`${row.key}|${d}`), entryMap.get(`${row.key}|${d}`), otDays),
        }));
        const write = prepareEntryWrite(row.candidateId, row.designationId, rows, { variant: row.variant });
        if (write) {
          writes.push(write);
          touched.push(row.candidateId);
          for (const c of write.capped)
            marks.push({ rowKey: row.key, date: c.entry_date, before: savedEntryMap.get(`${row.key}|${c.entry_date}`), asked: { code: c.code, ot_hours: c.ot_hours } });
        }
        count += dates.length;
      }
      const { saved } = await saveEntryWrites(writes);
      const savedAt = new Map(saved.map((e) => [`${entryRowKey(e)}|${e.entry_date}`, e]));
      const steps = undoPlan(
        marks.map((m) => ({ ...m, saved: savedAt.get(`${m.rowKey}|${m.date}`) })),
        writes.reduce((n, w) => n + w.convertedDays, 0),
      );
      await applySavedEntries(saved, touched);
      if (!phone) setOtPickerOpen(false);
      setOtSelectedCells(new Set());
      setOtSelAnchor(null);
      const one = count === 1 ? findRow([...grouped.keys()][0])?.emp.full_name.split(" ")[0] : "";
      const what = hours <= 0 ? "no OT" : unit === "duties" ? `OT ${hours} ${hours === 1 ? "duty" : "duties"}` : `OT ${formatEdDuration(hours)}`;
      announceSaved(
        hours > 0 ? `Set ${formatEdDuration(hours)} ED on ${count} cell${count > 1 ? "s" : ""}` : `Cleared ED on ${count} cell${count > 1 ? "s" : ""}`,
        `${what} · ${one || count}`,
        steps,
      );
      return true;
    } catch (e) {
      refreshEntriesForCandidates(touched);
      phoneSaveFailed.current = true;
      if (phone) setDaySave({ state: "error", text: "" });
      toast.error(saveErrorMessage(e));
      return false;
    }
  };

  // edOnlyLine = reliever / extra-designation line: it earns extra duty only and
  // must not receive a second public-holiday credit for the same employee/unit.
  // One duty formula for the whole system: the sheet totals come from the same computeAttendanceTotals that
  // payroll and invoices use, so the attendance sheet, payroll and the invoice can never count duties differently.
  // "Fixed 26 — Sunday top-up" (role's Payroll days): Sunday credits per muster line, the same
  // calculation payroll and the invoice use. Cells stay as saved; the totals carry the credit.
  // Roles on the Sunday rule: a Sunday marked P there is shown teal like a credited weekly off.
  const sundayRuleRoles = useMemo(() => {
    const ids = new Set<string>();
    for (const r of contractDesignations) {
      const b = r.payrollDayBase;
      if (b?.weeklyOffTopUp && topUpBaseFor(b.method, b.fixedDays, periodCells.length) > 0) ids.add(r.designationId);
    }
    return ids;
  }, [contractDesignations, periodCells]);

  const sundayCreditByRow = useMemo(() => {
    const roles = new Map<string, TopUpRole>();
    for (const r of contractDesignations) {
      const b = r.payrollDayBase;
      const base = b?.weeklyOffTopUp ? topUpBaseFor(b.method, b.fixedDays, periodCells.length) : 0;
      if (base > 0) roles.set(r.designationId, { base, posts: Math.max(1, r.quantity), ...(String(b?.method ?? "") === "actual_minus_days" ? { fillPosts: true } : {}) });
    }
    const out = new Map<string, { days: number; dates: string[]; notCounted: number; notCountedDates: string[] }>();
    if (!roles.size) return out;
    const saved = entries as unknown as Array<TopUpEntry & { shift_hours?: number | null }>;
    const periodDates = periodCells.map((c) => c.date);
    const codeList = codesWithPhValue(Array.from(codeMap.values()) as TopUpCode[], unitPhDayValue);
    // Same calculation as payroll / invoice (topUpWithRoles): days moved to OT / OT counted as P, then Sunday credits.
    const dropped = topUpWithRoles(saved, { periodDates, codes: codeList, roles });
    const credits = dropped.credits;
    const keyFor = (cid: string, did: string | null, reliever: boolean) => {
      const line =
        saved.find((e) => e.candidate_id === cid && (e.designation_id ?? null) === did && Boolean(e.is_reliever) === reliever) ??
        saved.find((e) => e.candidate_id === cid && (e.designation_id ?? null) === did);
      return rowKey(cid, did, lineVariant(line?.shift_hours ?? 0, reliever));
    };
    const slot = (rk: string) => {
      const cur = out.get(rk) ?? { days: 0, dates: [], notCounted: 0, notCountedDates: [] };
      out.set(rk, cur);
      return cur;
    };
    for (const c of credits) {
      const cur = slot(keyFor(c.candidateId, c.designationId, c.extraDuty));
      cur.days += 1;
      cur.dates.push(c.date);
    }
    for (const d of dropped.notCounted) {
      const entry = saved.find((e) => e.candidate_id === d.candidateId && (e.designation_id ?? null) === d.designationId && e.entry_date === d.date);
      const cur = slot(keyFor(d.candidateId, d.designationId, Boolean(entry?.is_reliever)));
      cur.notCounted = roundDutyDays(cur.notCounted + d.days);
      cur.notCountedDates.push(d.date);
    }
    // OT counted inside the post's working days (client MIS rule): moves the other way, OT → P.
    for (const d of dropped.asPresent) {
      const entry = saved.find((e) => e.candidate_id === d.candidateId && (e.designation_id ?? null) === d.designationId && e.entry_date === d.date);
      const cur = slot(keyFor(d.candidateId, d.designationId, Boolean(entry?.is_reliever)));
      cur.notCounted = roundDutyDays(cur.notCounted - d.days);
    }
    return out;
  }, [contractDesignations, entries, periodCells, codeMap, unitPhDayValue]);

  /**
   * "!" on a row (owner 23-Dec): why the rules moved this guard's duties — the same calculations payroll
   * (each guard on his own) and the invoice (posts filled in turn) run, read back per row. Display only.
   */
  const ruleNotesByRow = useMemo(() => {
    const out = new Map<string, string[]>();
    const periodDates = periodCells.map((c) => c.date);
    const n = periodDates.length;
    const payRoles = new Map<string, TopUpRole>();
    const billRoles = new Map<string, TopUpRole>();
    for (const r of contractDesignations) {
      const pb = r.payrollDayBase;
      const pBase = pb?.weeklyOffTopUp ? topUpBaseFor(pb.method, pb.fixedDays, n) : 0;
      if (pBase > 0) payRoles.set(r.designationId, { base: pBase, posts: Math.max(1, r.quantity), ...(String(pb?.method ?? "") === "actual_minus_days" ? { fillPosts: true } : {}) });
      const bb = r.billingDayBase;
      const bBase = bb?.weeklyOffTopUp ? topUpBaseFor(bb.method, bb.fixedDays, n) : 0;
      if (bBase > 0) billRoles.set(r.designationId, { base: bBase, posts: Math.max(1, r.quantity), ...(bb?.method === "actual_minus_days" ? { fillPosts: true, sharedPosts: true } : {}) });
    }
    if (!payRoles.size && !billRoles.size) return out;
    const saved = entries as unknown as Array<TopUpEntry & { shift_hours?: number | null }>;
    const codeList = codesWithPhValue(Array.from(codeMap.values()) as TopUpCode[], unitPhDayValue);
    const keyOf = (cid: string, did: string | null, date?: string) => {
      const line = (date ? saved.find((e) => e.candidate_id === cid && (e.designation_id ?? null) === did && e.entry_date === date) : undefined)
        ?? saved.find((e) => e.candidate_id === cid && (e.designation_id ?? null) === did && !e.is_reliever)
        ?? saved.find((e) => e.candidate_id === cid && (e.designation_id ?? null) === did);
      return rowKey(cid, did, lineVariant(line?.shift_hours ?? 0, Boolean(line?.is_reliever)));
    };
    const fmt = (dates: string[]) => dates.sort().map((d) => d.slice(8, 10) + "-" + d.slice(5, 7)).join(", ");
    const tally = (list: { candidateId: string; designationId: string | null; date: string; days?: number }[]) => {
      const m = new Map<string, { days: number; dates: string[] }>();
      for (const x of list) {
        const k = keyOf(x.candidateId, x.designationId, x.date);
        const cur = m.get(k) ?? { days: 0, dates: [] };
        cur.days = roundDutyDays(cur.days + (x.days ?? 1)); cur.dates.push(x.date); m.set(k, cur);
      }
      return m;
    };
    const add = (k: string, line: string) => out.set(k, [...(out.get(k) ?? []), line]);
    const pay = payRoles.size ? topUpWithRoles(saved, { periodDates, codes: codeList, roles: payRoles }) : null;
    const bill = billRoles.size ? topUpWithRoles(saved, { periodDates, codes: codeList, roles: billRoles }) : null;
    const baseOf = (roles: Map<string, TopUpRole>, did: string) => roles.get(did)?.base ?? 0;
    const didOf = (k: string) => k.split("|")[1] || null;
    const payOt = tally(pay?.notCounted ?? []);
    const billOt = tally(bill?.notCounted ?? []);
    for (const [k, v] of payOt) add(k, `Payroll: ${v.days} Present day${v.days === 1 ? "" : "s"} above the post's ${baseOf(payRoles, didOf(k) ?? "")} duties paid as OT (${fmt(v.dates)}).`);
    for (const [k, v] of tally(pay?.credits ?? [])) add(k, `Payroll: ${v.days} weekly off counted as P (${fmt(v.dates)}) — ${payRoles.get(didOf(k) ?? "")?.fillPosts ? "5th Sunday: on duty the whole period with no absence" : "Sunday top-up"}.`);
    for (const [k, v] of billOt) {
      const did = didOf(k) ?? "";
      const role = billRoles.get(did);
      const own = payOt.get(k)?.days ?? 0;
      const sameAsPay = role?.base === payRoles.get(did)?.base ? own : 0;
      const extra = roundDutyDays(v.days - sameAsPay);
      if (sameAsPay > 0) add(k, `Invoice: ${sameAsPay} Present day${sameAsPay === 1 ? "" : "s"} above the post's ${role?.base ?? 0} duties billed as OT.`);
      if (extra > 0) add(k, `Invoice: ${extra} Present day${extra === 1 ? "" : "s"} billed as OT — the contract has ${role?.posts ?? 1} post${(role?.posts ?? 1) === 1 ? "" : "s"} × ${role?.base ?? 0} duties for this designation, already filled by the guard(s) before him (regular guard first, then most duties).`);
    }
    for (const [k, v] of tally(bill?.credits ?? [])) add(k, `Invoice: ${v.days} weekly off counted as P (${fmt(v.dates)}) — ${billRoles.get(didOf(k) ?? "")?.fillPosts ? "5th Sunday" : "Sunday top-up"}.`);
    // Rows with marked OT on a rule role: say plainly that it stays OT.
    for (const e of saved) {
      if ((Number(e.ot_hours) || 0) <= 0) continue;
      const did = e.designation_id ?? null;
      if (!did || !(payRoles.has(did) || billRoles.has(did))) continue;
      const k = keyOf(e.candidate_id, did, e.entry_date);
      if (!(out.get(k) ?? []).some((x) => x.startsWith("OT marked"))) add(k, "OT marked on the sheet stays OT — paid and billed as OT, never counted as a regular duty.");
    }
    return out;
  }, [contractDesignations, entries, periodCells, codeMap, unitPhDayValue]);

  const computeTotalsForRow = (rk: string, edOnlyLine = false, joiningDate?: string | null) => {
    const [candidateId, rowDesignation, rowVariant] = rk.split("|");
    const lineEntries: AttendanceEntryLike[] = [];
    let woDays = 0;
    // Of these, the weekly offs that are paid: the whole contract's switch, or this role's Salary switch that day.
    let paidWoDays = 0;
    const woPaid = (date: string) => woAsPresent || weeklyOffPaidOn(woRules, rowDesignation, parseVariant(rowVariant).shift, date, (id) => allDesigNames.get(id));
    for (const cell of periodCells) {
      const e = entryMap.get(`${rk}|${cell.date}`);
      if (!e) continue;
      lineEntries.push({ candidate_id: candidateId, entry_date: cell.date, code: e.code, ot_hours: e.ot_hours } as AttendanceEntryLike);
      const c = codeMap.get(e.code);
      if (c && (e.code === "WO" || e.code === "W")) {
        const value = c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value) || 1;
        woDays += value;
        if (woPaid(cell.date)) paidWoDays += value;
      }
    }
    const holidayDates = phEnabled && !edOnlyLine
      ? Array.from(holidayByDate.keys()).filter((d) => !phDayOff.has(`${candidateId}|${d}`))
      : [];
    const t = computeAttendanceTotals(
      candidateId,
      periodCells.map((cell) => cell.date),
      lineEntries,
      Array.from(codeMap.values()) as AttendanceCodeLike[],
      holidayDates.length ? { dates: holidayDates, multiplier: phMultiplier } : null,
      joiningDate ?? null,
      unitPhDayValue,
      woPaid,
    );
    // The shared total counts paid weekly offs inside Present; the sheet shows them in their own WO column.
    const basePDays = Math.round((t.pDays - paidWoDays) * 100) / 100;
    // Sunday top-up: a regular line's credit is a Present day, a reliever line's is Extra Duty.
    // Present days above the fixed days count as Extra Duty (OT), same as payroll / invoice.
    const topUp = sundayCreditByRow.get(rk);
    const credit = topUp?.days ?? 0;
    const notCounted = topUp?.notCounted ?? 0;
    const creditIsEd = parseVariant(rk.split("|")[2]).reliever;
    const edLine = creditIsEd || edOnlyLine;
    const pDays = Math.max(0, Math.round((basePDays + (edLine ? 0 : credit) - notCounted) * 100) / 100);
    const otDays = Math.max(0, roundDutyDays(t.otDays + (edLine ? credit : 0) + notCounted));
    const tDays = Math.max(0, roundDutyDays(t.tDays + credit));
    return { pDays, woDays, paidWoDays, otHours: otDays, otDays, phDays: t.phDays, tDays, sundayCredit: credit, notCounted };
  };

  const principalEmployer = unit
    ? `${unit.customer_name || ""}${unit.code ? ` - ${unit.code}` : ""}`.trim()
    : "—";
  const principalAddress = unit
    ? [
        unit.shipping_address1 || unit.billing_address1 || unit.location,
        unit.shipping_address2 || unit.billing_address2,
        [
          unit.shipping_city || unit.billing_city,
          unit.shipping_district || unit.billing_district,
          unit.shipping_state || unit.billing_state,
          unit.shipping_pincode || unit.billing_pincode,
        ]
          .filter(Boolean)
          .join(", "),
      ]
        .filter((v) => v && String(v).trim())
        .join(", ")
    : "";

  const monthLabel = `${MONTH_NAMES[monthIdx]} ${year}`;
  const formatPretty = (iso: string) => {
    const [yy, mm, dd] = iso.split("-").map(Number);
    return `${String(dd).padStart(2, "0")} ${MONTH_NAMES[mm - 1].slice(0, 3)} ${yy}`;
  };
  const periodLabel =
    periodCells.length > 0
      ? `${formatPretty(periodStart)} – ${formatPretty(periodEnd)}`
      : monthLabel;
  const windowLabel = payrollWindow?.label
    ? `Payroll window: ${payrollWindow.label}`
    : "Payroll window: full calendar month";

  // Export the muster exactly as shown (codes per day, ED hours row, totals) through the shared
  // export chooser; requestExport honours the attendance::export permission.
  // Side-by-side review with the attached card: the muster exactly as this page shows it (codes, ED, totals).
  const compareSheet = useMemo(() => {
    const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const dates = periodCells.map((c) => {
      const d = new Date(`${c.date}T00:00:00`);
      return { date: c.date, day: d.getDate(), weekday: WD[d.getDay()] };
    });
    const rows = musterRows
      .filter((mr) => !mr.vacant)
      .map((mr) => {
        const edOnlyLine = Boolean(mr.otOnly);
        const t = computeTotalsForRow(
          mr.key,
          edOnlyLine || Boolean(mr.reliever) || phExcluded.has(String(mr.emp.id)),
          mr.emp.doj || null,
        );
        const codes: Record<string, string> = {};
        const ed: Record<string, number> = {};
        for (const c of periodCells) {
          const e = entryMap.get(`${mr.key}|${c.date}`);
          if (!e) continue;
          if (!edOnlyLine && e.code) codes[c.date] = e.code;
          const o = Number(e.ot_hours) || 0;
          if (o) ed[c.date] = o;
        }
        return {
          key: mr.key,
          empCode: mr.emp.employee_code || "",
          name: mr.emp.full_name || "",
          designation: mr.designationName || "",
          reliever: Boolean(mr.reliever),
          edOnly: edOnlyLine,
          codes,
          ed,
          present: t.pDays,
          wo: t.woDays,
          edDays: t.otDays,
          phDays: t.phDays,
          total: t.tDays,
        };
      });
    return { dates, rows };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musterRows, periodCells, entryMap, phExcluded, holidayByDate, phDayOff, codeMap, woAsPresent, woRules, sundayCreditByRow, unitPhDayValue, phEnabled, phMultiplier]);

  const phoneTotals = useMemo(() => new Map(compareSheet.rows.map((r) => [r.key, r])), [compareSheet]);

  // Compare view edits (owner 23-Dec): the same saves as the main sheet, one cell at a time.
  const compareEditable = editable && !invoiceLock;
  // One save after another, each reading the sheet as the one before left it: a quick P then OT keeps the P.
  const compareSaves = useRef<Promise<unknown>>(Promise.resolve());
  const compareInTurn = async (run: () => Promise<unknown>): Promise<void> => {
    const job = compareSaves.current.then(async () => {
      await run();
      await new Promise((r) => setTimeout(r, 30));
    });
    compareSaves.current = job.catch(() => undefined);
    await job;
  };
  const compareSetCode = async (rowKey: string, date: string, code: string) => {
    await compareInTurn(() => latestApply.current([`${rowKey}|${date}`], code));
  };
  const compareSetEd = (rowKey: string, date: string, edDays: number) => compareInTurn(() => latestCompareEd.current(rowKey, date, edDays));
  const saveCompareEd = async (rowKey: string, date: string, edDays: number) => {
    const row = findRow(rowKey);
    if (!row) return;
    const touched = [row.candidateId];
    try {
      const write = prepareEntryWrite(
        row.candidateId,
        row.designationId,
        [{ entry_date: date, ...markWithNewOt(savedEntryMap.get(`${row.key}|${date}`), entryMap.get(`${row.key}|${date}`), roundDutyDays(edDays)) }],
        { variant: row.variant },
      );
      if (!write) return;
      const { saved } = await saveEntryWrites([write]);
      await applySavedEntries(saved, touched);
      toast.success(edDays > 0 ? `Extra Duty ${edDays} saved` : "Extra Duty cleared");
    } catch (e) {
      refreshEntriesForCandidates(touched);
      toast.error(saveErrorMessage(e));
    }
  };

  const latestCompareEd = useRef(saveCompareEd);
  latestCompareEd.current = saveCompareEd;

  const [blankOpen, setBlankOpen] = useState(false);
  const blankPeriods = useMemo(() => {
    const one = (cells: typeof periodCells, y: number, m: number) => ({
      label: `${MONTH_NAMES[m]} ${y}`,
      dates: cells.map((c) => c.date),
      period: cells.length ? `${formatPretty(cells[0].date)} – ${formatPretty(cells[cells.length - 1].date)}` : "",
    });
    const last = new Date(`${periodEnd}T00:00:00Z`);
    const next = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 1));
    const [y, m] = [next.getUTCFullYear(), next.getUTCMonth()];
    return [one(periodCells, year, monthIdx), one(buildPeriodCells(y, m, payrollWindow ?? null), y, m)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodCells, periodEnd, year, monthIdx, payrollWindow]);

  const handleExportAttendance = () => {
    const rows: Array<Record<string, unknown>> = [];
    let sl = 0;
    for (const mr of musterRows) {
      if (mr.vacant || suggestedIds.has(mr.candidateId)) continue;
      sl += 1;
      const edOnlyLine = Boolean(mr.otOnly);
      const totals = computeTotalsForRow(
        mr.key,
        edOnlyLine || Boolean(mr.reliever) || phExcluded.has(String(mr.emp.id)),
        mr.emp.doj || null,
      );
      const base = {
        sl,
        emp_id: mr.emp.employee_code || "",
        name: mr.emp.full_name || "",
        designation: mr.designationName || "",
        line: mr.reliever ? "Reliever" : "Regular",
        doj: mr.emp.doj ? new Date(mr.emp.doj).toLocaleDateString("en-GB") : "",
      };
      const att: Record<string, unknown> = { ...base, row: "Regular duty" };
      const ed: Record<string, unknown> = { ...base, sl: "", row: "OT / ED hours" };
      const rowShift = rowShiftHours(mr.key);
      let hasEd = false;
      for (const cell of periodCells) {
        const entry = entryMap.get(`${mr.key}|${cell.date}`);
        const isFuture = cell.date > todayStr;
        const beforeDoj = Boolean(mr.emp.doj) && cell.date < mr.emp.doj;
        att[`d_${cell.date}`] = edOnlyLine
          ? ""
          : entry?.code
            ? entry.code
            : Number(entry?.ot_hours) > 0
              ? ""
              : !isFuture && !beforeDoj && !notStarted(mr.candidateId) && !greyOff(mr, cell.date)
                ? "A"
                : "";
        const hrs = Math.round((Number(entry?.ot_hours) || 0) * rowShift * 100) / 100;
        if (hrs > 0) hasEd = true;
        ed[`d_${cell.date}`] = hrs > 0 ? hrs : "";
      }
      Object.assign(att, {
        p_days: totals.pDays,
        wo_days: totals.woDays,
        ed_days: totals.otDays,
        ed_hrs: totals.otHours,
        ph_days: totals.phDays,
        total_paid: totals.tDays,
      });
      rows.push(att);
      if (hasEd) rows.push(ed);
    }
    if (rows.length === 0) {
      // Nothing marked yet: the only useful copy is the one to fill by hand.
      setBlankOpen(true);
      return;
    }
    const columns = [
      { key: "sl", header: "Sl. No." },
      { key: "emp_id", header: "Emp ID" },
      { key: "name", header: "Employee Name" },
      { key: "designation", header: "Designation" },
      { key: "line", header: "Line" },
      { key: "doj", header: "DOJ" },
      { key: "row", header: "Row" },
      ...periodCells.map((cell) => ({
        key: `d_${cell.date}`,
        header: `${cell.dayNum} ${MONTH_NAMES[cell.monthIdx]?.slice(0, 3) ?? ""}`,
      })),
      { key: "p_days", header: "P Days" },
      { key: "wo_days", header: "WO Days" },
      { key: "ed_days", header: "ED Days" },
      { key: "ed_hrs", header: "ED Hrs" },
      { key: "ph_days", header: "PH Days" },
      { key: "total_paid", header: "Total Paid Days" },
    ];
    const code = unit?.code || "site";
    // A sheet changed after approval says so on every copy that leaves the system.
    const filename = `Attendance_${code}_${MONTH_NAMES[monthIdx]}_${year}${currentVersion > 1 ? `_REVISED_copy_${currentVersion}` : ""}`;
    // One Export button: the chooser offers attendance + proof PDF, attendance-only PDF, Excel and Print.
    requestExport({
      filename,
      rows,
      columns,
      notes: MUSTER_NOTES,
      labels: {
        xlsx: { title: "Excel (XLS)", desc: "Filled attendance as a spreadsheet" },
        pdf: { title: "PDF — attendance only", desc: "Filled attendance, without the proof sheet" },
      },
      extraOptions: [
        {
          key: "blank",
          title: "Blank sheet to fill by hand",
          desc: "Names, IDs and weekly offs printed, for this month or the next",
          placement: "start",
          icon: "print",
          run: () => {
            setBlankOpen(true);
            return false;
          },
        },
        {
          key: "pdf-proof",
          title: "PDF — attendance + proof",
          desc: "Filled attendance followed by the attached attendance sheet",
          placement: "start",
          icon: "pdf",
          run: async () => {
            const [{ downloadAttendanceWithProof }, proofs] = await Promise.all([
              import("@/lib/attendance-proof-pdf"),
              loadAttendanceProofFiles(unitId, periodStart, periodEnd),
            ]);
            await downloadAttendanceWithProof({
              payload: { filename, rows, columns, notes: MUSTER_NOTES },
              proofs,
              filename: `${filename}_with_proof`,
            });
          },
        },
        {
          key: "print",
          title: "Print",
          desc: "Print this muster page",
          placement: "end",
          icon: "print",
          run: () => {
            const sheet = document.getElementById("form-xvi-print");
            if (!sheet) return;
            void printDocument("Muster roll", () => pageElementHtml(sheet, `Muster roll ${unit?.code ?? ""} ${periodStart} to ${periodEnd}${currentVersion > 1 ? ` (REVISED copy ${currentVersion})` : ""}`, "A4 landscape"));
          },
        },
      ],
    });
  };

  // "Add line item" UI state
  const [addCand, setAddCand] = useState<string>("");
  const [addDesig, setAddDesig] = useState<string>("");
  const handleAddLineItem = () => {
    if (!addCand || !addDesig) {
      toast.error("Pick both an employee and a designation");
      return;
    }
    const k = rowKey(addCand, addDesig);
    if (musterRows.some((r) => r.key === k)) {
      toast.info("That line item already exists");
      return;
    }
    setExtraRows((prev) => new Set(prev).add(k));
    setManualRosterIds((prev) => new Set(prev).add(addCand));
    const empName = (rosterEmployees ?? []).find((e) => e.id === addCand)?.full_name ?? "";
    const dName =
      contractDesignations.find((d) => d.designationId === addDesig)?.designationName ?? "";
    toast.success(`Added row: ${empName} — ${dName}`);
    setAddCand("");
    setAddDesig("");
  };

  const mobileApp = useMobileApp();
  // Same rule as the "No active contract" screen below: nothing to scan into there.
  const noContract = !contractInfoLoading && Boolean(contractInfo) && !contractInfo?.contractId && (unit as { is_billable?: boolean | null } | null)?.is_billable !== false;
  // Phone taps are saved one after another, each with the sheet as the one before left it: a quick P then OT on the
  // same person can never write an older mark back.
  const phoneSaves = useRef<Promise<unknown>>(Promise.resolve());
  const latestApply = useRef(applyCodeToCells);
  latestApply.current = applyCodeToCells;
  const latestOt = useRef(applyOtToSelection);
  latestOt.current = applyOtToSelection;
  const phoneSaveFailed = useRef(false);
  /** Waits for the taps still being saved; false (and a message) when the last one did not reach the database. */
  const phoneMarksSaved = async () => {
    await phoneSaves.current;
    if (!phoneSaveFailed.current) return true;
    toast.error("The last mark was not saved. Please mark that day again before you send.");
    return false;
  };
  /** Names and marks have really been read: an unread sheet must not look like a finished one. */
  const marksReady = entriesLoaded && Boolean(rosterMapped);
  const approveSheet = async () => {
    if (verifyReportRef.current?.issues.length &&
      !(await confirmAction({
        title: "Have you checked the flagged cells?",
        description: "The last upload flagged possible errors. Compare those cells with the client's sheet before you approve.",
        confirmText: "Yes, approve",
        cancelText: "Go back",
        tone: "warning",
      }))) return;
    transitionSheet.mutate({ status: "approved" });
  };
  const inTurn = (run: () => Promise<unknown>) => {
    setDaySave({ state: "saving", text: "" });
    const job = phoneSaves.current.then(async () => {
      phoneSaveFailed.current = false;
      await run();
      // Let the saved marks reach the page before the next one reads them.
      await new Promise((r) => setTimeout(r, 30));
    });
    phoneSaves.current = job.catch(() => undefined);
    return job;
  };
  useEffect(() => { setDaySave(null); setPhoneFocus(null); }, [periodStart, periodEnd]);
  useEffect(() => {
    if (daySave?.state !== "saved") return;
    const timer = window.setTimeout(() => setDaySave(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [daySave]);
  // ?scan=1 (phone quick action "Scan attendance") opens the scan choices once the sheet can take it.
  const scanOpenedRef = useRef(false);
  useEffect(() => {
    // Wait for the real sheet status (it reads "draft" while loading) and the invoice lock.
    if (!search.scan || scanOpenedRef.current || noContract || contractInfoLoading || !sheetLoaded || invoiceLock === undefined || invoiceLock || !editable || !canUpload) return;
    scanOpenedRef.current = true;
    setUploadOpen(true);
  }, [search.scan, noContract, contractInfoLoading, sheetLoaded, invoiceLock, editable, canUpload]);

  const verifyNotice = (
    <div className="print:hidden empty:hidden">
            {!!missingPeople.length && (
              <button type="button" onClick={() => setVerifyOpen(true)} className="mb-2 min-h-11 w-full rounded-md border border-orange-500/40 bg-orange-500/10 px-3 py-2 text-left text-xs font-medium text-orange-800 dark:text-orange-200">
                {missingPeople.length} {missingPeople.length === 1 ? "person" : "people"} on the sheet {missingPeople.length === 1 ? "is" : "are"} not in our records — tap to see who
              </button>
            )}
            {verifyReport && (
              <button type="button" onClick={() => setVerifyOpen(true)} className={`w-full rounded-md border px-3 py-2 text-left text-xs font-medium ${verifyReport.issues.length ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/30 bg-primary/5 text-foreground"}`}>
                {verifyReport.issues.length ? `⚠ ${verifyReport.issues.length} possible error${verifyReport.issues.length === 1 ? "" : "s"} — tap to review before submitting` : "Please verify the attendance against the sheet before submitting."}
              </button>
            )}
            <Dialog open={verifyOpen} onOpenChange={setVerifyOpen}>
              <DialogContent className="max-w-lg">
                <DialogHeader>
                  <DialogTitle>{verifyReport?.issues.length ? "⚠ Please verify — possible errors found" : "Please verify the attendance"}</DialogTitle>
                  <DialogDescription>
                    {verifyReport?.issues.length
                      ? `Some parts of the uploaded ${verifyReport.source} may not match what was saved. Re-check these against the original, correct any cells, then submit.`
                      : `The uploaded ${verifyReport?.source ?? "sheet"} was read without any problems. Still, please compare the muster with the original once to confirm accuracy before submitting.`}
                  </DialogDescription>
                </DialogHeader>
                {!!verifyReport?.issues.length && (
                  <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
                    {verifyReport.issues.map((it, i) => (
                      <li key={i} className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
                        <div className="text-sm font-semibold text-destructive">⚠ {it.title}</div>
                        <div className="text-xs text-muted-foreground">{it.detail}</div>
                      </li>
                    ))}
                  </ul>
                )}
                <MissingSheetPeople people={missingPeople} roleName={(id) => (id ? allDesigNames.get(id) : undefined)}
                  onCreate={canCreatePerson && canMark ? (p) => setCreating({ missing: p }) : undefined}
                  blocked={invoiceLock ? "This month's invoice is final, so the sheet cannot change." : !editable ? "Open the sheet for changes first." : processingOcr ? "Wait until the sheet is read." : null} />
                <div className="flex justify-end gap-2 pt-2">
                  {!!verifyReport?.issues.length && (
                    <Button variant="outline" onClick={() => { attendanceUploads.markChecked(sheetKey); setVerifyOpen(false); toast.success("Marked as verified"); }}>
                      I've re-checked
                    </Button>
                  )}
                  <Button onClick={() => setVerifyOpen(false)}>Review & edit</Button>
                </div>
              </DialogContent>
            </Dialog>
            <AddPersonDialog open={!!creating} onOpenChange={(o) => !o && setCreating(null)} temporaryReady sheet={createPlace} />
    </div>
  );

  // Attendance requires an active contract for the viewed period. Without one
  // there is nothing to bill or pay against, so the register stays hidden.
  if (!contractInfoLoading && contractInfo && !contractInfo.contractId && (unit as { is_billable?: boolean | null } | null)?.is_billable !== false) {
    return (
      <div className="space-y-3 px-0 py-2 sm:space-y-4 sm:px-6 sm:py-6">
        {verifyNotice}
        <div className="mobile-glass-surface rounded-xl border border-border/60 bg-card/80 p-6 text-center shadow-sm sm:rounded-2xl sm:p-10">
          <p className="font-display text-base font-bold text-foreground sm:text-lg">No active contract</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Attendance can only be recorded for a site with an active contract covering this period.
            Create or renew the contract first, then come back to fill the muster roll.
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link to="/admin/attendance">
              <ChevronLeft className="h-4 w-4" /> Back to Attendance
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  // One muster table (owner 24-Dec): the page and the Compare screen draw this same table — Att row + ED row,
  // same pop-ups, drag selection, PH, edit / delete line — so the two can never look or work differently.
  const selectionBars = (
    <>
      {selectedCells.size > 0 && !isDragging && (
        <div className="sticky top-2 z-20 hidden items-center justify-between gap-3 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm shadow-sm sm:flex print:hidden">
          <div>
            <span className="font-semibold">{selectedCells.size}</span> cell
            {selectedCells.size > 1 ? "s" : ""} selected for{" "}
            <span className="font-semibold">{selectionLabel(Array.from(selectedCells))}</span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={clearSelection}>
              Clear
            </Button>
            <Button size="sm" onClick={openPickerForSelection}>
              Apply attendance
            </Button>
          </div>
        </div>
      )}

      {otSelectedCells.size > 0 && !isOtDragging && (
        <div className="sticky top-2 z-20 hidden items-center justify-between gap-3 rounded-md border border-amber-500/50 bg-amber-50 dark:bg-amber-500/15 px-3 py-2 text-sm shadow-sm sm:flex print:hidden">
          <div>
            <span className="font-semibold">{otSelectedCells.size}</span> ED cell
            {otSelectedCells.size > 1 ? "s" : ""} selected for{" "}
            <span className="font-semibold">{selectionLabel(Array.from(otSelectedCells))}</span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={clearOtSelection}>
              Clear
            </Button>
            <Button size="sm" onClick={openOtPickerForSelection}>
              Set ED hours
            </Button>
          </div>
        </div>
      )}
    </>
  );
  const renderMusterTable = (rows: typeof musterRows, editable: boolean, inCompare = false) => (
          <table className="w-full min-w-[900px] border-collapse border border-slate-400 text-center text-[10px]">
            <thead className="bg-slate-100">
              <tr>
                <th className="border border-slate-400 p-1 align-middle">
                  Sl.
                  <br />
                  No.
                </th>
                <th className="border border-slate-400 p-1 align-middle">Emp ID</th>
                <th className="border border-slate-400 p-1 text-left align-middle">
                  Employee Name
                </th>
                <th className="border border-slate-400 p-1 text-left align-middle">Designation</th>
                <th className="border border-slate-400 p-1 align-middle">DOJ</th>
                <th className="border border-slate-400 p-1 align-middle">Line</th>
                <th className="border border-slate-400 p-1 align-middle" colSpan={dayCount}>
                  Days
                </th>
                <th className="border border-slate-400 p-1 align-middle" rowSpan={2}>
                  P<br />
                  Days
                </th>
                <th
                  className="border border-slate-400 p-1 align-middle"
                  rowSpan={2}
                  title={woAsPresent ? "Week Off — counted as Present days" : woRules.some((r) => r.paid) ? "Week Off — paid for the designations with \"WO paid\" on in the salary structure" : "Week Off — not counted (contract setting off)"}
                >
                  WO
                  <br />
                  Days
                </th>
                <th className="border border-slate-400 p-1 align-middle">
                  ED
                  <br />
                  Days
                </th>
                <th className="border border-slate-400 p-1 align-middle" rowSpan={2}>
                  PH
                  <br />
                  Days
                </th>
                <th
                  className="border border-slate-400 p-1 align-middle"
                  rowSpan={2}
                  title={woAsPresent || woRules.some((r) => r.paid) ? "Total paid days = P + paid WO + ED + PH" : "Total paid days = P + ED + PH"}
                >
                  Total
                  <br />
                  Paid
                  <br />
                  Days
                </th>
              </tr>
              <tr className="bg-slate-50">
                <th className="border border-slate-400 p-1"></th>
                <th className="border border-slate-400 p-1"></th>
                <th className="border border-slate-400 p-1"></th>
                <th className="border border-slate-400 p-1"></th>
                <th className="border border-slate-400 p-1"></th>
                <th className="border border-slate-400 p-1"></th>
                {periodCells.map((cell) => {
                  const isMonthBoundary = cell.dayNum === 1 || cell === periodCells[0];
                  const isFuture = cell.date > todayStr;
                  return (
                    <th
                      key={cell.date}
                      className={cn(
                        "border border-slate-400 p-0.5 text-[9px] font-medium",
                        isMonthBoundary && "border-l-2 border-l-slate-600",
                        isFuture && "bg-slate-200 text-slate-400",
                      )}
                      style={{ minWidth: 18 }}
                      title={cell.date + (isFuture ? " (future)" : "")}
                    >
                      {isMonthBoundary && (
                        <div className="text-[7px] font-bold uppercase leading-none text-slate-600">
                          {MONTH_NAMES[cell.monthIdx]?.slice(0, 3)}
                        </div>
                      )}
                      {cell.dayNum}
                      <div data-weekday className={cn("text-[7px] leading-none", new Date(`${cell.date}T00:00:00Z`).getUTCDay() === 0 && "font-bold text-slate-900")}>{WEEKDAYS[new Date(`${cell.date}T00:00:00Z`).getUTCDay()].slice(0, 2)}</div>
                    </th>
                  );
                })}
                <th className="border border-slate-400 p-1 text-[9px] font-medium">
                  ED
                  <br />
                  Hrs
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={10 + dayCount} className="p-4 text-slate-500">
                    Loading roster…
                  </td>
                </tr>
              ) : rosterError ? (
                <tr>
                  <td colSpan={10 + dayCount} className="p-6 text-red-600">
                    Failed to load mapped employees for this unit.
                  </td>
                </tr>
              ) : musterRows.length === 0 ? (
                <tr>
                  <td colSpan={10 + dayCount} className="p-6 text-slate-500">
                    No active security guards are mapped to this unit.
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={10 + dayCount} className="p-6 text-slate-500">
                    No rows match &ldquo;{musterQuery}&rdquo;.
                  </td>
                </tr>
              ) : (
                rows.flatMap((mr, idx) => {
                  const cellBase = "border border-slate-400 align-middle";
                  const totals = computeTotalsForRow(
                    mr.key,
                    Boolean(mr.otOnly) || Boolean(mr.reliever) || phExcluded.has(String(mr.emp.id)),
                    mr.emp.doj || null,
                  );
                  return [
                    <tr key={mr.key + "-att"} data-open-slot={mr.vacant ? "" : undefined} className={cn(offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) ? "bg-red-50 dark:bg-red-500/10" : nameMismatchByCandidate.has(mr.candidateId) ? "bg-amber-50 dark:bg-amber-500/10" : backOfficeBilledIds.has(mr.candidateId) && "bg-sky-50 dark:bg-sky-500/10")}>
                      <td className={cn(cellBase, "p-1 font-medium", offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) && "bg-red-100 dark:bg-red-500/20")} rowSpan={2}>
                        {idx + 1}
                      </td>
                      <td className={cn(cellBase, "p-1", offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) && "bg-red-100 dark:bg-red-500/20")} rowSpan={2}>
                        {mr.emp.employee_code || "—"}
                      </td>
                      <td className={cn(cellBase, "p-1 text-left", offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) && "bg-red-100 dark:bg-red-500/20")} rowSpan={2}>
                        <div className="flex items-center gap-1.5">
                          {mr.vacant ? (
                            <button
                              type="button"
                              disabled={!editable}
                              onClick={() => {
                                setMapQuery("");
                                setMapSlot({
                                  designationId: mr.designationId,
                                  designationName: mr.designationName,
                                });
                              }}
                              className="flex items-center gap-1 rounded border border-dashed border-slate-300 px-1.5 py-0.5 text-[11px] italic text-slate-400 transition hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                              title={
                                mr.beyondAgreed
                                  ? "Agreed deployment is already filled — you can still deploy more (billing is on actuals)"
                                  : "Search and map an employee to this slot"
                              }
                            >
                              <Search className="h-3 w-3" />
                              {mr.beyondAgreed ? "Add deployment" : "Unassigned"}
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              {nameMismatchByCandidate.has(mr.candidateId) ? (
                                <NameMismatchFlag
                                  info={nameMismatchByCandidate.get(mr.candidateId)!}
                                  canClear={editable}
                                  onClear={clearNameFlag}
                                  onMove={editable && !invoiceLock ? (to) => movePersonAttendance(mr.candidateId, to) : undefined}
                                />
                              ) : null}
                              <EmployeeSitesPopover
                                sheet={guardDutySheets.get(mr.candidateId)}
                                candidateId={mr.candidateId}
                                unitId={unitId}
                                month={pinMonth}
                                fullName={mr.emp.full_name || "—"}
                              >
                                <span>{mr.emp.full_name || "—"}</span>
                              </EmployeeSitesPopover>
                              <GuardDutyChip sheet={guardDutySheets.get(mr.candidateId)} />
                              {!unitIsNonBillable && (backOfficeBilledIds.has(mr.candidateId) || isNonBillableRoleKey(mr.emp.role_key)) ? (
                                <span
                                  className="rounded-full bg-sky-100 px-1.5 py-px text-[10px] font-semibold text-sky-800 print:hidden dark:bg-sky-500/20 dark:text-sky-200"
                                  title={`Usually ${(mr.emp.role_key || "back-office").replace(/_/g, " ")} — covering as ${mr.designationName}: paid and billed like the others on this designation`}
                                >
                                  Covering
                                </span>
                              ) : null}
                              {mr.emp.has_left ? (
                                <span
                                  className="rounded-full bg-muted px-1.5 py-px text-[10px] font-semibold text-muted-foreground print:hidden"
                                  title={mr.emp.left_on ? `Left on ${mr.emp.left_on}: days up to this date are paid and billed` : "Switched off: the saved days are paid and billed"}
                                >
                                  Left
                                </span>
                              ) : null}
                              {(unitHasBothShifts || desigHasBothShifts(mr.designationId)) &&
                                (() => {
                                  const s = parseVariant(mr.variant ?? "0").shift;
                                  return s ? (
                                    <span className="whitespace-nowrap rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-white" title={`${s}-hour duty`}>
                                      {s}h
                                    </span>
                                  ) : null;
                                })()}
                            </span>
                          )}

                          {!mr.vacant && editable && (
                            <span className="inline-flex items-center gap-0.5 print:hidden">
                              <button
                                type="button"
                                title="Edit this line: designation, 8/12 hours, regular or reliever"
                                onClick={() => {
                                  const v = parseVariant(mr.variant);
                                  setEditLine({
                                    key: mr.key,
                                    lineId: mr.lineId ?? null,
                                    candidateId: mr.candidateId,
                                    fullName: mr.emp.full_name,
                                    designationId: mr.designationId,
                                    variant: mr.variant ?? "0",
                                  });
                                  setMapDesig(mr.designationId);
                                  setMapAs("regular");
                                  setMapShift(normShift(Number(v.shift)));
                                  setMapSlot({
                                    designationId: mr.designationId,
                                    designationName: mr.designationName,
                                  });
                                }}
                                className="rounded-full p-0.5 text-slate-400 hover:text-primary"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title={suggestedIds.has(mr.candidateId) ? "Not on this sheet: take the name off (nothing is deleted)" : "Delete this line and its attendance for this period"}
                                onClick={() => (suggestedIds.has(mr.candidateId) ? keepRemoved(new Set([...removedNames, mr.candidateId])) : void deleteMusterLine(mr))}
                                className="rounded-full p-0.5 text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className={cn(
                          cellBase,
                          "p-1 text-left",
                          offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) && "bg-red-100 font-semibold text-red-800 dark:bg-red-500/20 dark:text-red-200",
                        )}
                        rowSpan={2}
                      >
                        {offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) ? (
                          <WhyHint className="ml-0 mr-1" why={whyNotOnContract(mr.designationName, contractDesignations.map((d) => d.designationName))} />
                        ) : null}
                        {mr.designationName || "—"}
                        {mr.reliever && !mr.vacant && (
                          <span
                            className="ml-1 font-semibold text-violet-700"
                            title="Reliever (stand-in) line — tracked as extra duty only"
                          >
                            (R)
                          </span>
                        )}
                        {/* Regular / reliever is automatic (most working days in the month); no manual override. */}
                      </td>

                      <td className={cn(cellBase, "p-1")} rowSpan={2}>
                        {mr.emp.doj ? new Date(mr.emp.doj).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" }) : "—"}
                        {mr.emp.doj && mr.emp.doj > periodStart && !mr.vacant ? <WhyHint why={whyBeforeJoining(new Date(mr.emp.doj).toLocaleDateString("en-GB"))} /> : null}
                      </td>
                      <td className={cn(cellBase, "whitespace-nowrap px-0.5 text-[8px] text-slate-600")}>Regular</td>
                      {periodCells.map((cell) => {
                        const date = cell.date;
                        const isFuture = date > todayStr;
                        const beforeDoj = Boolean(mr.emp.doj) && date < mr.emp.doj;
                        const entry = entryMap.get(`${mr.key}|${date}`);
                        // Reliever / extra-designation lines are extra-duty only:
                        // never editable, never an implicit "A".
                        const edOnlyLine = Boolean(mr.otOnly);
                        const displayCode =
                          mr.vacant
                            ? ""
                            : edOnlyLine
                            ? ""
                            : entry?.code
                              ? entry.code
                              : Number(entry?.ot_hours) > 0
                                ? // Extra-duty-only day (reliever / monthly cap): the hours show in the ED row; no
                                  // invented code here — "ED" is not an attendance code and it is not an absence.
                                  ""
                                : !isFuture && !beforeDoj && !notStarted(mr.candidateId) && !greyOff(mr, date)
                                  ? "A"
                                  : "";
                        const usualOff = !displayCode && !mr.vacant && !edOnlyLine && !(Number(entry?.ot_hours) > 0) && greyOff(mr, date);
                        const codeMeta = displayCode ? codeMap.get(displayCode) : undefined;
                        const isImplicitAbsent = !entry?.code && displayCode === "A";
                        const isSelected = selectedCells.has(`${mr.key}|${date}`);
                        const isUncertain = !entry?.code && uncertainCells.has(`${mr.key}|${date}`);
                        const isBlocked = isFuture || beforeDoj || Boolean(mr.vacant) || edOnlyLine;
                        // Weekly off that the Sunday top-up counts as a Present day: teal W, the total carries it.
                        const sundayAsP =
                          !isBlocked &&
                          (Boolean(sundayCreditByRow.get(mr.key)?.dates.includes(date)) ||
                            (new Date(`${date}T00:00:00Z`).getUTCDay() === 0 &&
                              sundayRuleRoles.has(mr.designationId ?? "") &&
                              String(entry?.code ?? "").trim().toUpperCase() === "P"));
                        return (
                          <td
                            key={`a-${cell.date}`}
                            className={cn(
                              cellBase,
                              "p-0 print:bg-transparent select-none",
                              isFuture && "bg-slate-100 cursor-not-allowed",
                              beforeDoj && "bg-slate-50 cursor-not-allowed",
                              edOnlyLine && "bg-violet-50/60 cursor-not-allowed",
                              !isBlocked && "cursor-pointer",
                              isSelected && "ring-2 ring-primary ring-inset",
                              isUncertain && "ring-2 ring-rose-500 ring-inset bg-rose-50",
                              sundayAsP && "ring-1 ring-teal-500 ring-inset",
                            )}
                            style={{
                              height: 22,
                              minWidth: 18,
                              backgroundColor: isBlocked
                                ? undefined
                                : sundayAsP
                                  ? "#14b8a633"
                                  : codeMeta?.color
                                    ? `${codeMeta.color}22`
                                    : undefined,
                            }}
                            title={
                              sundayAsP
                                ? "Sunday counted as P (Sunday rule) — included in the total"
                                : edOnlyLine
                                ? "Reliever line — extra duty only. Use the ED row below."
                                : beforeDoj
                                  ? `Before joining date (${mr.emp.doj})`
                                  : isFuture
                                    ? "Future date — cannot mark attendance"
                                    : isUncertain
                                      ? "OCR could not read this cell — please mark manually"
                                      : isImplicitAbsent
                                        ? "No attendance recorded — treated as Absent"
                                        : undefined
                            }
                            onMouseDown={(e) => {
                              if (isBlocked) {
                                e.preventDefault();
                                return;
                              }
                              if (!editable) {
                                e.preventDefault();
                                return;
                              }
                              e.preventDefault();
                              const key = `${mr.key}|${date}`;
                              if (e.ctrlKey || e.metaKey) {
                                setSelectedCells((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(key)) next.delete(key);
                                  else next.add(key);
                                  return next;
                                });
                                setSelAnchor({ rowKey: mr.key, date });
                                return;
                              }
                              if (e.shiftKey && selAnchor) {
                                setSelectedCells(
                                  buildRect(selAnchor, { rowKey: mr.key, date }, attCellBlocked, rows),
                                );
                                return;
                              }
                              setSelAnchor({ rowKey: mr.key, date });
                              setIsDragging(true);
                              setSelectedCells(new Set([key]));
                            }}
                            onMouseEnter={() => {
                              if (!isDragging || !selAnchor) return;
                              setSelectedCells(
                                buildRect(selAnchor, { rowKey: mr.key, date }, attCellBlocked, rows),
                              );
                            }}
                            onClick={(e) => {
                              if (e.ctrlKey || e.metaKey) e.preventDefault();
                            }}
                          >
                            <div
                              className={cn(
                                "h-full w-full px-0 text-[10px] font-semibold leading-none flex items-center justify-center",
                                isImplicitAbsent && "opacity-60",
                              )}
                              style={{ color: sundayAsP ? "#0f766e" : codeMeta?.color }}
                            >
                              {usualOff ? <span data-grey-off className="text-[9px] font-medium text-slate-400" title="Usual weekly off, not marked yet">WO</span> : displayCode}
                            </div>
                          </td>
                        );
                      })}

                      <td className={cn(cellBase, "p-1 font-semibold")} rowSpan={2}>
                        {totals.pDays}
                      </td>
                      <td
                        className={cn(cellBase, "p-1 font-semibold", !totals.paidWoDays && "opacity-50")}
                        rowSpan={2}
                        title={totals.paidWoDays ? "Week Off is paid (contract setting)" : "Week Off not paid for this contract"}
                      >
                        {totals.woDays}
                      </td>
                      <td className={cn(cellBase, "p-1 font-semibold")}>{totals.otHours}</td>
                      <td className={cn(cellBase, "p-1 font-semibold")} rowSpan={2}>
                        {totals.phDays}
                      </td>
                      <td
                        className={cn(cellBase, "p-1 font-semibold", totals.notCounted > 0 ? "bg-amber-50 dark:bg-amber-500/10" : "")}
                        rowSpan={2}
                        title={totals.sundayCredit && !totals.notCounted ? `Includes the weekly off counted as P (teal W): ${(sundayCreditByRow.get(mr.key)?.dates ?? []).join(", ")}` : undefined}
                      >
                        {totals.tDays}
                        {ruleNotesByRow.get(mr.key)?.some((x) => !x.startsWith("OT marked")) ? (
                          <WhyHint why={{ title: "The duty rules changed this row", why: ruleNotesByRow.get(mr.key) ?? [], fix: "Nothing to do if the marks are correct.", tone: "info" }} />
                        ) : null}
                        {totals.notCounted > 0 ? (
                          <span
                            className="block text-[10px] font-medium text-amber-700 dark:text-amber-300"
                            title={`Above the post's working days — paid and billed as Extra Duty (OT): ${(sundayCreditByRow.get(mr.key)?.notCountedDates ?? []).join(", ")}`}
                          >
                            {totals.notCounted} as OT
                          </span>
                        ) : totals.notCounted < 0 ? (
                          <span
                            className="block text-[10px] font-medium text-teal-700 dark:text-teal-300"
                            title="Extra Duty inside the post's working days — paid and billed as Present days"
                          >
                            {-totals.notCounted} OT as P
                          </span>
                        ) : null}
                      </td>
                    </tr>,
                    <tr key={mr.key + "-ot"} data-open-slot={mr.vacant ? "" : undefined} className={cn(nameMismatchByCandidate.has(mr.candidateId) && !offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) && "bg-amber-50 dark:bg-amber-500/10")}>
                      <td className={cn(cellBase, "whitespace-nowrap px-0.5 text-[8px] text-slate-600")}>OT/ED</td>
                      {periodCells.map((cell) => {
                        const date = cell.date;
                        const isFuture = date > todayStr;
                        const beforeDoj = Boolean(mr.emp.doj) && date < mr.emp.doj;
                        const isBlocked = isFuture || beforeDoj || Boolean(mr.vacant);
                        const entry = entryMap.get(`${mr.key}|${date}`);
                        const rowShift = rowShiftHours(mr.key);
                        const otDaysCell = Number(entry?.ot_hours) || 0;
                        // Stored value is ED *days*; the grid shows clock hours
                        // to 2 decimals so 1h 35m reads 1.58, never snapped.
                        const hrs = Math.round(otDaysCell * rowShift * 100) / 100;

                        const isSelected = otSelectedCells.has(`${mr.key}|${date}`);
                        return (
                          <td
                            key={`o-${cell.date}`}
                            className={cn(
                              cellBase,
                              "p-0 select-none transition-colors",
                              isFuture && "bg-slate-100 cursor-not-allowed",
                              beforeDoj && "bg-slate-50 cursor-not-allowed",
                              !isBlocked && "cursor-pointer",
                              hrs > 0 && !isBlocked && "bg-amber-50",
                              isSelected && "ring-2 ring-amber-500 ring-inset bg-amber-100",
                            )}
                            style={{ height: 22, minWidth: 18 }}
                            onMouseDown={(e) => {
                              if (isBlocked || !editable) {
                                e.preventDefault();
                                return;
                              }
                              e.preventDefault();
                              const key = `${mr.key}|${date}`;
                              if (e.ctrlKey || e.metaKey) {
                                setOtSelectedCells((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(key)) next.delete(key);
                                  else next.add(key);
                                  return next;
                                });
                                setOtSelAnchor({ rowKey: mr.key, date });
                                return;
                              }
                              if (e.shiftKey && otSelAnchor) {
                                setOtSelectedCells(
                                  buildRect(otSelAnchor, { rowKey: mr.key, date }, otCellBlocked, rows),
                                );
                                return;
                              }
                              setOtSelAnchor({ rowKey: mr.key, date });
                              setIsOtDragging(true);
                              setOtSelectedCells(new Set([key]));
                            }}
                            onMouseEnter={() => {
                              if (!isOtDragging || !otSelAnchor) return;
                              setOtSelectedCells(
                                buildRect(otSelAnchor, { rowKey: mr.key, date }, otCellBlocked, rows),
                              );
                            }}
                            onClick={(e) => {
                              if (e.ctrlKey || e.metaKey) e.preventDefault();
                            }}
                            title={
                              beforeDoj
                                ? `Before joining date (${mr.emp.doj})`
                                : isFuture
                                  ? "Future date — cannot mark extra duty"
                                  : `ED for ${date}${hrs > 0 ? ` · ${formatEdDuration(hrs)}` : ""}`
                            }
                          >
                            {(() => {
                              const phEligible =
                                phEnabled &&
                                mr.isPrimary &&
                                !phExcluded.has(String(mr.emp.id)) &&
                                holidayByDate.has(date) &&
                                Boolean(entry) &&
                                (!mr.emp.doj || date >= mr.emp.doj);
                              const phOffHere = phDayOff.has(`${mr.emp.id}|${date}`);
                              const showPh = phEligible;
                              return (
                                <div className="flex h-full w-full flex-col items-center justify-center leading-none">
                                  {hrs > 0 && (
                                    <span className="text-[10px] font-semibold text-amber-700">
                                      {hrs}
                                    </span>
                                  )}
                                  {showPh && (
                                    <button
                                      type="button"
                                      disabled={!canMark || phDayToggle.isPending}
                                      title={phOffHere ? "PH is off for this date — tap to add it back" : "Tap to remove PH for this date"}
                                      onMouseDown={(ev) => ev.stopPropagation()}
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        ev.preventDefault();
                                        phDayToggle.mutate({ candidateId: String(mr.emp.id), date, off: !phOffHere });
                                      }}
                                      className={cn(
                                        "rounded px-0.5 text-[8px] font-bold",
                                        phOffHere ? "text-muted-foreground line-through opacity-60" : "text-emerald-600",
                                      )}
                                    >
                                      {phMultiplier > 1 ? `PH×${phMultiplier}` : "PH"}
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                        );
                      })}
                      <td className={cn(cellBase, "p-1 font-semibold")}>
                        {Math.round(
                          totals.otDays *
                            rowShiftHours(mr.key) *
                            100,
                        ) / 100}
                      </td>
                    </tr>,
                  ];
                })
              )}
              {!isLoading &&
                !rosterError &&
                rows.length > 0 &&
                (() => {
                  const grand = rows.reduce(
                    (acc, mr) => {
                      const t = computeTotalsForRow(
                        mr.key,
                        Boolean(mr.otOnly) || Boolean(mr.reliever) || phExcluded.has(String(mr.emp.id)),
                        mr.emp.doj || null,
                      );
                      acc.pDays += t.pDays;
                      acc.woDays += t.woDays;
                      acc.otHours += t.otHours;
                      acc.phDays += t.phDays;
                      acc.tDays += t.tDays;
                      return acc;
                    },
                    { pDays: 0, woDays: 0, otHours: 0, phDays: 0, tDays: 0 },
                  );
                  const r2 = (n: number) => Math.round(n * 100) / 100;
                  return (
                    <tr className="bg-slate-100 font-bold">
                      <td className="border border-slate-400 p-1 text-right" colSpan={6 + dayCount}>
                        Grand Total
                      </td>
                      <td className="border border-slate-400 p-1">{r2(grand.pDays)}</td>
                      <td className={cn("border border-slate-400 p-1", !woAsPresent && !woRules.some((r) => r.paid) && "opacity-50")}>{r2(grand.woDays)}</td>
                      <td className="border border-slate-400 p-1">{roundDutyDays(grand.otHours)}</td>
                      <td className="border border-slate-400 p-1">{r2(grand.phDays)}</td>
                      <td className="border border-slate-400 p-1">{roundDutyDays(grand.tDays)}</td>
                    </tr>
                  );
                })()}
            </tbody>
            {inCompare && rows.length > 0 ? (
              <tfoot>
                <tr className="bg-slate-100 font-semibold">
                  <td className="border border-slate-400 p-1 text-right" colSpan={6}>Day total (P + ED)</td>
                  {periodCells.map((c) => {
                    const sum = rows.reduce((n, mr) => {
                      const en = entryMap.get(`${mr.key}|${c.date}`);
                      const code = mr.otOnly ? "" : (en?.code ?? "");
                      return n + (code === "P" ? 1 : code === "HD" ? 0.5 : 0) + (Number(en?.ot_hours) || 0);
                    }, 0);
                    return <td key={c.date} className="border border-slate-400 p-0.5">{sum ? Math.round(sum * 100) / 100 : ""}</td>;
                  })}
                  <td className="border border-slate-400" colSpan={5} />
                </tr>
              </tfoot>
            ) : null}
          </table>
  );
  const renderCompareGrid = (keys: string[]) => {
    const byKey = new Map(musterRows.map((r) => [r.key, r]));
    return (
      <>
        {selectionBars}
        <div data-compare-grid className="paper-light min-w-max bg-white p-1 text-slate-900">
          {renderMusterTable(keys.flatMap((k) => byKey.get(k) ?? []), compareEditable, true)}
        </div>
      </>
    );
  };

  const phoneHead = (() => {
    if (!phone) return null;
    const periods: SheetPeriod[] = [];
    for (let back = 0; back < 12; back++) {
      const at = shiftPayrollAnchor(running.year, running.monthIdx, -back);
      const dates = back === 0 ? running : payrollPeriodForMonth(at.year, at.monthIdx, sheetWindow, now);
      if (contractStartDate && dates.end < contractStartDate) break;
      periods.push({ start: dates.start, end: dates.end, year: at.year, monthIdx: at.monthIdx, note: back === 0 ? "now" : undefined });
    }
    const send = async () => {
      if (!marksReady) return;
      // Marks tapped a moment ago must be saved before the sheet locks.
      if (!(await phoneMarksSaved())) return;
      const blank = periodCells
        .filter((c) => c.date <= todayStr)
        .reduce((n, c) => n + musterRows.filter((r) => {
          const e = entryMap.get(`${r.key}|${c.date}`);
          return !r.vacant && !r.otOnly && (!r.emp.doj || c.date >= r.emp.doj) && !e?.code && !(Number(e?.ot_hours) > 0);
        }).length, 0);
      const ok = await confirm({
        title: "Send for approval?",
        description: [
          `${unit?.name ?? "This site"}, ${dateRangeLabel(periodStart, periodEnd)}.`,
          periodEnd > todayStr ? "This period is not finished yet." : "",
          blank ? `${blank} ${blank === 1 ? "day is" : "days are"} not marked and will count as absent.` : "Every day is marked.",
          "After sending you cannot change it.",
        ].filter(Boolean).join(" "),
        confirmText: "Send",
      } as never);
      if (ok && (await phoneMarksSaved())) transitionSheet.mutate({ status: "submitted" });
    };
    return (
      <PhoneSheetHead
        site={unit?.name || unit?.code || "Attendance"}
        sub={[unit?.code, unit?.customer_name].filter(Boolean).join(" · ")}
        periods={periods}
        start={periodStart}
        end={periodEnd}
        onPeriod={(x) => showPeriod(x.year, x.monthIdx, x)}
        onToday={todayStr < periodStart || todayStr > periodEnd ? () => showPeriod(running.year, running.monthIdx, running) : undefined}
        scan={editable && canUpload ? { onClick: () => setUploadOpen(true) } : undefined}
        onPreview={() => setPreviewOpen(true)}
        submit={(status === "draft" || status === "rejected") && canSubmit ? { onClick: () => void send(), busy: transitionSheet.isPending || !marksReady, ready: periodEnd <= todayStr } : undefined}
      />
    );
  })();

  return (
    <div className={cn(phone ? "flex flex-col gap-3 py-2" : "space-y-3 px-0 py-2 sm:space-y-4 sm:px-6 sm:py-6")} data-attendance-sheet>
      {phoneHead}
      <PeriodStepBar unitId={periodUnitId} start={periodStart} end={periodEnd} current="attendance" billed={!unitIsNonBillable} />
      {/* On a phone the top is PhoneSheetHead; the buttons used now and then sit under the guards. */}
      <div className={cn("print:hidden", phone ? "order-1" : "mobile-glass-surface rounded-xl border border-border/60 bg-card/80 p-2.5 shadow-sm sm:rounded-2xl sm:p-4")}>
        {phone ? null : <>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 sm:flex sm:flex-wrap sm:justify-between">
          <Link
            to="/admin/attendance"
            search={(unitIsNonBillable ? { own: true } : {}) as never}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </Link>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 sm:flex sm:gap-2">
            <Select value={String(monthIdx)} onValueChange={(v) => pickMonth(year, Number(v))}>
              <SelectTrigger className="h-10 min-w-0 w-full rounded-xl text-sm sm:w-[110px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTH_NAMES.map((m, i) => {
                  if (contractStartDate && !isOldOne(year, i)) {
                    const [sy, sm] = contractStartDate.split("-").map(Number);
                    if (year < sy || (year === sy && i < sm - 1)) return null;
                  }
                  // Up to the running period; the month on screen always keeps its name.
                  if (i !== monthIdx && (year > running.year || (year === running.year && i > running.monthIdx))) return null;
                  return (
                    <SelectItem key={m} value={String(i)}>
                      {m}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            <Select value={String(year)} onValueChange={(v) => pickMonth(Number(v), monthIdx)}>
              <SelectTrigger className="h-10 w-[92px] shrink-0 whitespace-nowrap rounded-xl text-sm sm:w-[86px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([...oldMonths.map((o) => o.y), year - 2, year - 1, year, year + 1])].sort((a, b) => a - b).map((y) => {
                  if (contractStartDate && !oldMonths.some((o) => o.y === y)) {
                    const sy = Number(contractStartDate.split("-")[0]);
                    if (y < sy) return null;
                  }
                  if (y !== year && y > running.year) return null;
                  return (
                    <SelectItem key={y} value={String(y)}>
                      {y}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        </div>

        {(() => {
          const last = shiftPayrollAnchor(running.year, running.monthIdx, -1);
          const lastDates = payrollPeriodForMonth(last.year, last.monthIdx, sheetWindow, now);
          const onLast = periodStart === lastDates.start && periodEnd === lastDates.end;
          const onRunning = periodStart === running.start && periodEnd === running.end;
          if (running.monthIdx === now.getMonth() || (!onLast && !onRunning)) return null;
          return (
            <div role="group" aria-label="Which period" className="mt-2 grid grid-cols-2 gap-1 rounded-full bg-secondary p-1 sm:inline-grid">
              {[
                { on: onLast, title: "Finished", dates: lastDates, go: () => showPeriod(last.year, last.monthIdx, lastDates) },
                { on: onRunning, title: "Running", dates: running, go: () => showPeriod(running.year, running.monthIdx, running) },
              ].map((p) => (
                <button key={p.title} type="button" aria-pressed={p.on} data-no-confirm="true" onClick={p.go}
                  className={cn("min-h-10 rounded-full px-3 text-xs font-medium sm:text-sm", p.on ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>
                  {p.title} · {dateRangeLabel(p.dates.start, p.dates.end)}
                </button>
              ))}
            </div>
          );
        })()}
        </>}
        <div className="mt-2 grid grid-cols-6 items-center gap-2 sm:mt-3 sm:grid-cols-[minmax(0,1fr)] sm:[grid-auto-columns:auto] sm:grid-flow-col">
          <Button
            onClick={() => {
              setUploadOpen(true);
            }}
            disabled={!editable || !canUpload}
            title={!canUpload ? "You do not have permission to upload attendance" : editable ? "Scan or upload the attendance sheet — it fills the muster and is kept as the attendance card" : "Sheet locked"}
            className={cn("col-span-6 h-10 min-w-0 rounded-full px-3 text-sm shadow-sm sm:col-span-1 sm:rounded-xl", phone && "hidden")}
          >
            <ScanLine className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate">Scan attendance</span>
          </Button>
          <Button
            variant={phEnabled ? "default" : "outline"}
            disabled={!canMark || phToggle.isPending}
            title={phEnabled ? "Public holiday credit is ON for this client — tap to turn off" : "Public holiday credit is OFF for this client — tap to turn on"}
            onClick={() => phToggle.mutate(!phEnabled)}
            className={cn("col-span-3 h-10 min-w-0 rounded-full px-3 text-sm shadow-sm max-sm:order-3 sm:col-span-1", phone && !toolsOpen && "hidden")}
          >
            <span className="truncate">PH: {phEnabled ? "On" : "Off"}</span>
          </Button>
          <Button
            variant="outline"
            disabled={!canMark || !phEnabled}
            title="Turn public holiday credit off or on for individual employees"
            onClick={() => setPhEmpOpen(true)}
            className={cn("col-span-3 h-10 min-w-0 rounded-full px-3 text-sm shadow-sm max-sm:order-3 sm:col-span-1", phone && !toolsOpen && "hidden")}
          >
            <span className="truncate">PH by employee{phExcluded.size ? ` (${phExcluded.size} off)` : ""}</span>
          </Button>
          <Dialog open={phEmpOpen} onOpenChange={setPhEmpOpen}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>PH by employee</DialogTitle>
                <DialogDescription>Untick an employee to stop public holiday credit for them at this client.</DialogDescription>
              </DialogHeader>
              <div className="max-h-[60vh] space-y-1 overflow-y-auto">
                {Array.from(
                  new Map(musterRows.filter((r) => r.emp?.id).map((r) => [String(r.emp.id), r.emp])).values(),
                ).map((emp) => {
                  const id = String(emp.id);
                  const on = !phExcluded.has(id);
                  return (
                    <label key={id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted">
                      <Checkbox
                        checked={on}
                        disabled={phEmpToggle.isPending}
                        onCheckedChange={(v) => phEmpToggle.mutate({ candidateId: id, exclude: !v })}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {emp.employee_code ? `${emp.employee_code} · ` : ""}
                        {emp.full_name}
                      </span>
                      <span className="text-xs text-muted-foreground">{on ? "PH on" : "PH off"}</span>
                    </label>
                  );
                })}
              </div>
            </DialogContent>
          </Dialog>
          <Button
            variant="outline"
            disabled={!editable}
            onClick={() => {
              setMapQuery("");
              setMapAs("regular");
              setMapSlot({ designationId: null, designationName: "" });
            }}
            className="col-span-4 h-10 min-w-0 shrink-0 rounded-full max-sm:order-1 sm:col-span-1 sm:rounded-xl"
          >
            <Plus className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate">Add employee</span>
          </Button>
          {/* Phones: only what is used every day stays out; the rest opens here, delete with its name on it. */}
          <Button variant="outline" aria-expanded={toolsOpen} onClick={() => setToolsOpen((o) => !o)} className={cn("col-span-2 h-10 min-w-0 rounded-full max-sm:order-2", !phone && "hidden")}>
            {toolsOpen ? "Less" : "More"} <ChevronDown className={cn("ml-1 h-4 w-4 transition-transform", toolsOpen && "rotate-180")} />
          </Button>
          <Button
            variant="outline"
            onClick={handleExportAttendance}
            disabled={isLoading}
            title="Export or print — PDF with the proof sheet, PDF, Excel or Print"
            className={cn("h-10 min-w-0 shrink-0 rounded-full max-sm:order-3 sm:col-span-1 sm:rounded-xl", editable ? "col-span-3" : "col-span-6", phone && !toolsOpen && "hidden")}
          >
            <Download className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate">Export</span>
          </Button>
          {/* A locked sheet shows no delete control at all (owner 16-Dec: no dead buttons). */}
          {editable && <Button
            variant="outline"
            onClick={handleClearAll}
            disabled={!editable || clearingAll}
            title={editable ? "Delete every attendance entry on this sheet" : "Sheet locked"}
            style={{ ["--row-action" as string]: "var(--destructive)" }}
            className={cn("col-span-3 h-10 w-full shrink-0 rounded-full text-destructive hover:text-destructive max-sm:order-3 sm:col-span-1 sm:w-10 sm:rounded-xl sm:px-0", phone && !toolsOpen && "hidden")}
          >
            {clearingAll ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            <span className="ml-2 truncate sm:hidden">Delete all</span>
          </Button>}
        </div>
      </div>

      {verifyNotice}

      {/* Upload Attendance dialog */}
      <Dialog
        open={uploadOpen}
        onOpenChange={(o) => {
          if (!o && skipUploadResetRef.current) {
            skipUploadResetRef.current = false;
            setUploadOpen(false);
            return;
          }
          setUploadOpen(o);
          if (!o) {
            setUploadFile(null);
            setUploadPreview(null);
            setUploadImages([]);
            setUploadKind(null);
            setDialogJobId(null);
            pickRef.current += 1;
            setPreparingScan(false);
          }
        }}
      >
        <DialogContent className="max-w-2xl sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Scan attendance sheet</DialogTitle>
            <DialogDescription>
              Photos (several at once), PDF, Excel or CSV. Unclear cells are left blank and marked in
              red. The sheet is kept as this period's attendance card — scanning again replaces it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              accept="image/*,application/pdf,.pdf,.xlsx,.xls,.xlsm,.csv,.ods"
              className="hidden"
              onChange={(e) => {
                onPickUploadFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            {!uploadFile && activeJob ? null : !uploadFile ? (
              <div className="space-y-2">
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    data-scan-option="upload"
                    onClick={() => uploadInputRef.current?.click()}
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-muted/30 px-4 py-8 text-sm text-muted-foreground transition hover:border-primary hover:text-primary"
                  >
                    <Upload className="h-7 w-7" />
                    <span className="text-base font-semibold text-foreground">Upload file</span>
                    <span className="text-center text-xs">
                      Photos (JPG, PNG, HEIC — several at once), PDF, Excel (XLSX, XLS) or CSV
                    </span>
                  </button>
                  <button
                    type="button"
                    data-scan-option="camera"
                    onClick={openCameraScan}
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-muted/30 px-4 py-8 text-sm text-muted-foreground transition hover:border-primary hover:text-primary"
                  >
                    <Camera className="h-7 w-7" />
                    <span className="text-base font-semibold text-foreground">Open camera</span>
                    <span className="text-center text-xs">Photograph the sheet page by page</span>
                  </button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Every photo is automatically straightened, cropped to the sheet and sharpened
                  before it is read.
                </p>
              </div>
            ) : uploadKind === "image" && uploadPreview ? (
              <div className="space-y-2">
                {preparingScan ? (
                  <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Scanning and cleaning the
                    photos…
                  </div>
                ) : null}
                {uploadImages.length > 1 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {uploadImages.map((img, i) => (
                      <div
                        key={`${img.name}-${i}`}
                        className="overflow-hidden rounded-lg border border-border bg-muted/20"
                      >
                        <img
                          src={useCleaned ? img.dataUrl : img.originalDataUrl}
                          alt={img.name}
                          className="h-28 w-full object-cover"
                        />
                        <div className="truncate px-2 py-1 text-[10px] text-muted-foreground">
                          {i + 1}. {img.name}
                        </div>
                        {img.quality ? (
                          <div
                            className={cn(
                              "border-t px-2 py-1 text-[10px]",
                              qualityTone(img.quality.verdict),
                            )}
                          >
                            {img.quality.verdict === "good" ? "Clear" : img.quality.hint}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-border bg-muted/20">
                    <img
                      src={
                        useCleaned
                          ? (uploadImages[0]?.dataUrl ?? uploadPreview)
                          : (uploadImages[0]?.originalDataUrl ?? uploadPreview)
                      }
                      alt="Attendance preview"
                      className="max-h-80 w-full object-contain"
                    />
                  </div>
                )}
                {uploadImages[0]?.quality && uploadImages.length === 1 ? (
                  <div
                    className={cn(
                      "rounded-md border px-3 py-2 text-xs",
                      qualityTone(uploadImages[0]!.quality!.verdict),
                    )}
                  >
                    {uploadImages[0]!.cropped
                      ? "Sheet detected, straightened and cleaned. "
                      : "Cleaned — sheet edges were not detected. "}
                    {uploadImages[0]!.quality!.verdict === "good"
                      ? "Quality looks good."
                      : `${uploadImages[0]!.quality!.hint}. Retake for a more accurate read.`}
                  </div>
                ) : null}
                {uploadImages.length ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={useCleaned}
                      disabled={processingOcr}
                      onChange={(e) => {
                        setUseCleaned(e.target.checked);
                        setDialogJobId(null);
                      }}
                    />
                    Use the cleaned scan (uncheck to read the original photo)
                  </label>
                ) : null}
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5" />
                    {uploadImages.length > 1
                      ? `${uploadImages.length} photos selected`
                      : uploadFile.name}
                  </span>
                  {!processingOcr && <span className="flex items-center gap-3">
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={openCameraScan}
                    >
                      Scan with camera
                    </button>
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={() => uploadInputRef.current?.click()}
                    >
                      Choose different files
                    </button>
                  </span>}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/20 px-4 py-6">
                  <FileSpreadsheet className="h-8 w-8 text-emerald-600" />
                  <div className="flex-1 min-w-0">
                    <div className="truncate text-sm font-medium">{uploadFile.name}</div>
                    <div className="text-xs text-muted-foreground">
                      Excel/CSV · matched by employee name or code · dates from header row
                    </div>
                  </div>
                </div>
                {!processingOcr && <div className="flex items-center justify-end text-xs">
                  <button
                    type="button"
                    className="text-primary hover:underline"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    Choose a different file
                  </button>
                </div>}
              </div>
            )}
            {activeJob && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                <UploadProgress job={activeJob} />
                <p className="text-[11px] text-muted-foreground">
                  You can minimise this and open another site. Reading continues, and the uploads box shows every site.
                </p>
              </div>
            )}
            {dialogJob?.status === "failed" && (
              <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {dialogJob.error}
              </div>
            )}
            {ocrSummary && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 dark:bg-emerald-500/15 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                {ocrSummary}
                {uploadResult?.issues.length ? (
                  <button type="button" className="mt-1 block font-semibold underline underline-offset-2" onClick={() => { setUploadOpen(false); setVerifyOpen(true); }}>
                    Review {uploadResult.issues.length} point{uploadResult.issues.length === 1 ? "" : "s"} to check
                  </button>
                ) : null}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Codes: {codes.map((c) => c.code).join(", ") || "—"} · {dateRangeLabel(periodStart, periodEnd)}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button variant={processingOcr ? "default" : "ghost"} onClick={() => setUploadOpen(false)}>
              {processingOcr ? "Minimise" : "Close"}
            </Button>
            {uploadFile && !uploadReadyToContinue && !processingOcr && !preparingScan ? (
              <Button
                type="button"
                variant="outline"
                title="Keep this file as the attendance card without filling the muster"
                disabled={keepingCard}
                onClick={async () => {
                  if (await keepScanAsCard()) {
                    setUploadOpen(false);
                    void checkNamesWithCard();
                  }
                }}
              >
                {keepingCard ? "Attaching…" : "Attach as card only"}
              </Button>
            ) : null}
            {!processingOcr && <Button
              type="button"
              onClick={processUpload}
              disabled={(!uploadFile && !uploadReadyToContinue && !dialogJob?.canRetry) || preparingScan}
              className={cn(
                uploadReadyToContinue &&
                  "bg-primary text-primary-foreground opacity-100 hover:bg-primary/90",
              )}
            >
              {uploadReadyToContinue ? (
                "Continue"
              ) : dialogJob?.canRetry ? (
                "Try again"
              ) : uploadKind === "excel" ? (
                "Import"
              ) : uploadImages.length > 1 ? (
                `Read ${uploadImages.length} sheets`
              ) : (
                "Read sheet"
              )}
            </Button>}
          </div>
        </DialogContent>
      </Dialog>

      <DocumentScanCamera
        open={cameraOpen}
        onOpenChange={(o) => {
          setCameraOpen(o);
          // Cancelling the camera must bring the upload dialog back, never drop
          // the person on the attendance screen with nothing to do.
          if (!o) setUploadOpen(true);
        }}
        onCapture={onCameraCapture}
      />

      {/* Approval workflow. A plain draft on a phone needs none of it: its Submit is at the top. */}
      <div className={cn("flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/60 bg-card p-2.5 sm:gap-3 sm:p-3 print:hidden", phone && status === "draft" && currentVersion <= 1 && "hidden")}>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <span className="hidden text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground sm:inline">
            Status
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
              status === "draft" && "bg-slate-100 dark:bg-slate-500/15 text-slate-700 dark:text-slate-200",
              status === "submitted" && "bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-200",
              status === "approved" && "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
              status === "rejected" && "bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-200",
            )}
          >
            {status === "draft" && "Draft"}
            {status === "submitted" && "Submitted — awaiting approval"}
            {status === "approved" && (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {payrollProcessed ? "Approved — payroll processed" : "Approved"}
              </>
            )}

            {status === "rejected" && (
              <>
                <XCircle className="h-3.5 w-3.5" /> Rejected
              </>
            )}
          </span>
          {currentVersion > 1 && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 dark:bg-indigo-500/15 px-3 py-1 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
              <HistoryIcon className="h-3.5 w-3.5" /> Revised copy {currentVersion}
              {amendmentOpen && " — amendment open"}
              {amendmentSubmitted && " — awaiting approval"}
              {amendmentApproved && " — approved, pending payroll"}
              {amendment === "processed" && " — payroll posted"}
            </span>
          )}

          {status === "rejected" && sheet?.rejection_reason && (
            <span className="text-xs text-rose-700">Reason: {sheet.rejection_reason}</span>
          )}
          {status === "rejected" && sheet?.review_proof_url && (
            <button
              type="button"
              className="text-xs font-semibold text-rose-700 underline underline-offset-2"
              onClick={async () => {
                const { data, error } = await supabase.storage
                  .from("attendance-review-proofs")
                  .createSignedUrl(sheet.review_proof_url as string, 300);
                if (error || !data?.signedUrl) {
                  toast.error("Could not open proof image");
                  return;
                }
                window.open(data.signedUrl, "_blank", "noopener,noreferrer");
              }}
            >
              View HR proof image
            </button>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:shrink-0 sm:gap-2">
          {(status === "draft" || status === "rejected") && canSubmit && !phone && (
            <Button
              size="sm"
              onClick={() => transitionSheet.mutate({ status: "submitted" })}
              disabled={transitionSheet.isPending || !marksReady}
            >
              <Send className="mr-1.5 h-4 w-4" /> Submit for Approval
            </Button>
          )}
          {status === "submitted" && canApprove && (
            <>
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700"
                onClick={() => void approveSheet()}
                disabled={transitionSheet.isPending}
              >
                <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setRejectOpen(true)}
                disabled={transitionSheet.isPending}
              >
                <XCircle className="mr-1.5 h-4 w-4" /> Reject
              </Button>
            </>
          )}
          {status === "submitted" && !canApprove && (
            <span className="text-xs text-muted-foreground">Awaiting approver action</span>
          )}
          {status === "approved" && !amendmentActive && (
            <>
              {invoiceLock ? (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
                  <Lock className="h-3.5 w-3.5" /> Locked by invoice {invoiceLock}
                </span>
              ) : !payrollProcessed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Approved — payroll &amp; invoice updated
                </span>
              ) : null}
              {!payrollProcessed && (canReopen || canMark) ? (
                <ReopenRequest target="attendance" unitId={unitId} start={periodStart} end={periodEnd} invoiceNo={invoiceLock} />
              ) : null}
            </>
          )}
          {status === "approved" && !amendmentOpen && !amendmentSubmitted && (
            <CorrectionButton unitId={periodUnitId} start={periodStart} end={periodEnd} siteLabel={[unit?.code, unit?.name].filter(Boolean).join(" ")} />
          )}
          {/* Payroll already paid this period — amend instead of reopen. */}
          {status === "approved" && payrollProcessed && !amendmentActive && canAmend && leadershipDecides && !invoiceLock && (
            <Button size="sm" variant="outline" onClick={() => setAmendOpen(true)}>
              <GitCompare className="mr-1.5 h-4 w-4" /> Amend attendance (v{currentVersion + 1})
            </Button>
          )}
          {amendmentOpen && canSubmit && (
            <Button
              size="sm"
              onClick={() => moveAmendment.mutate("submitted")}
              disabled={moveAmendment.isPending}
              title={amendmentDiff.length === 0 ? "No cells changed: payroll will adjust only PF / ESIC / PT / LWF corrections, never wages" : undefined}
            >
              <Send className="mr-1.5 h-4 w-4" /> Submit v{currentVersion} for approval
            </Button>
          )}
          {amendmentSubmitted && canApprove && leadershipDecides && (
            <Button
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700"
              onClick={() => moveAmendment.mutate("approved")}
              disabled={moveAmendment.isPending}
            >
              <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve v{currentVersion}
            </Button>
          )}
          {amendmentSubmitted && !(canApprove && leadershipDecides) && (
            <span className="text-xs text-muted-foreground">
              Revised copy sent — waiting for leadership
            </span>
          )}
          {amendmentApproved && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 dark:bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
              <CheckCircle2 className="h-3.5 w-3.5" /> Approved — process the payroll difference
            </span>
          )}
        </div>
      </div>

      {!editable && !phone && (
        <div className="rounded-lg border border-amber-300/60 bg-amber-50 dark:bg-amber-500/15 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 print:hidden">
          <span className="sm:hidden">
            {status === "approved" ? "Approved and locked." : "Submitted and locked."}
          </span>
          <span className="hidden sm:inline">
            This attendance sheet is {status === "approved" ? "approved" : "submitted"} and locked
            for editing.{" "}
          </span>{" "}
          <span className="hidden sm:inline">
            {status === "submitted"
              ? "Reject it to allow further edits."
              : invoiceLock
                ? `Invoice ${invoiceLock} is generated for this period. If the client sent corrected attendance, use “Client sent a correction” above. To open everything instead, use Reopen with a reason.`
              : payrollProcessed
                ? "Payroll for this period is processed — start an amendment to correct it; the paid sheet is kept as a version."
                : "To change it, use the reopen button above and give a reason."}
          </span>
        </div>
      )}
      {status === "submitted" && canApprove && (
        <div className="rounded-md border border-sky-300/60 bg-sky-50 dark:bg-sky-500/15 px-3 py-2 text-xs text-sky-800 dark:text-sky-200 print:hidden">
          You can edit this attendance in place, or reject with a note so the submitter can fix it.
        </div>
      )}
      {amendmentActive && (
        <div className="rounded-md border border-indigo-300/60 bg-indigo-50 dark:bg-indigo-500/15 px-3 py-2 text-xs text-indigo-900 dark:text-indigo-200 print:hidden">
          <b>Amendment version {currentVersion}.</b>{" "}
          {amendmentOpen
            ? "Edit the muster roll below. Version " +
              (currentVersion - 1) +
              " stays archived exactly as it was paid. Submit once the corrections are in."
            : amendmentSubmitted
              ? "Submitted for approval. Approving it unlocks the payroll difference."
              : "Approved. Open Payroll for this unit and process the difference — only affected employees get an arrears or recovery line."}
          {previousVersion?.reason ? <> Reason: {previousVersion.reason}</> : null}
        </div>
      )}

      <AlertDialog open={!!offContractMsg} onOpenChange={(o) => !o && setOffContractMsg(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{noPostMsg ? "Some people have no post" : <>This designation isn&apos;t on the contract</>}</AlertDialogTitle>
            <AlertDialogDescription>
              {noPostMsg ? (
                <>{offContractMsg} Choose a post for each of them in the red box on this page, then submit again.</>
              ) : (
                <>
                  {offContractMsg} Attendance on a designation the contract doesn&apos;t have can&apos;t be billed, so it can&apos;t be saved.
                  Choose one of the contract designations for this person, or add the designation with its rate to the contract first.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setOffContractMsg(null)}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className={cn("empty:hidden", phone ? "order-2 space-y-3" : "space-y-3 sm:space-y-4")}>
      {hiddenAttendance.length > 0 ? (
        <div className="rounded-xl border border-red-400 bg-red-50 p-3 text-xs text-red-900 dark:border-red-500/50 dark:bg-red-500/10 dark:text-red-200" data-testid="hidden-attendance-warning">
          <div className="font-semibold">
            Attendance is saved at this site for {hiddenAttendance.length} person(s) whose days below don&apos;t count, so they are not paid and not billed. If the days are real, correct the leaving date or map the employee to this site:
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {hiddenAttendance.map((h) => (
              <li key={h.id}>
                <span className="inline-flex flex-wrap items-center gap-1">
                  {nameMismatchByCandidate.has(h.id) ? (
                    <NameMismatchFlag
                      info={nameMismatchByCandidate.get(h.id)!}
                      canClear={editable}
                      onClear={clearNameFlag}
                      onMove={editable && !invoiceLock ? (to) => movePersonAttendance(h.id, to) : undefined}
                    />
                  ) : null}
                  {h.name} — {h.days} day{h.days === 1 ? "" : "s"} ({h.why})
                  {nameMismatchByCandidate.has(h.id) ? (
                    <b>· the sheet says “{nameMismatchByCandidate.get(h.id)!.sheet_name}”</b>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {backOfficeLines.length > 0 ? (
        <details open={!mobileApp} className="group rounded-xl border border-sky-300/70 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200" data-testid="back-office-billed-warning">
          <summary className="cursor-pointer list-none font-semibold [&::-webkit-details-marker]:hidden">
            {backOfficeLines.length} back-office person(s) covered a duty here. They are paid and billed like the others on that role (rows marked &quot;Covering&quot;) — make sure the attendance card shows them:
            <span className="ml-1 font-normal underline group-open:hidden">Show</span>
          </summary>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {backOfficeLines.map((b) => (
              <li key={b.id}>{b.name} — usually {b.role.replace(/_/g, " ")}, {b.days} day{b.days === 1 ? "" : "s"}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {([
        { rows: noPostLines, text: `${noPostLines.length === 1 ? "1 person has" : `${noPostLines.length} people have`} attendance without a post, so it cannot be billed and the sheet cannot be submitted or approved. Choose the post for each:`, action: "Set post", busy: "Saving…" },
        { rows: offContractLines, text: `${offContractLines.length} line(s) are on a designation this site's contract doesn't have, so they would bill 0. Move each to a contract designation:`, action: "Move", busy: "Moving…" },
      ] as const).map((g) => g.rows.length > 0 ? (
        <div key={g.action} className="rounded-xl border border-red-300/70 bg-red-50 p-3 text-xs text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200">
          <div className="font-semibold">
            {g.text}
          </div>
          <div className="mt-2 space-y-1.5">
            {g.rows.map((line) => (
              <div key={line.key} className="flex flex-wrap items-center gap-2">
                <span className="min-w-[220px]">{line.name} — <span className="font-semibold">{line.designationName}</span> ({line.days} day{line.days === 1 ? "" : "s"})</span>
                <span>→</span>
                <Select value={moveTarget[line.key] ?? ""} onValueChange={(v) => setMoveTarget((m) => ({ ...m, [line.key]: v }))} disabled={!editable}>
                  <SelectTrigger className="h-7 w-[220px] bg-background text-xs"><SelectValue placeholder="Contract designation" /></SelectTrigger>
                  <SelectContent>
                    {contractDesignations.map((d) => (
                      <SelectItem key={d.designationId} value={d.designationId}>{d.designationName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!editable || !moveTarget[line.key] || movingKey === line.key} onClick={() => void moveOffContractLine(line)}>
                  {movingKey === line.key ? g.busy : g.action}
                </Button>
              </div>
            ))}
          </div>
          {!editable ? <div className="mt-1.5 text-[11px]">Reopen the sheet to move these lines.</div> : null}
        </div>
      ) : null)}

      {periodUnitId ? <TempIdNotice unitId={unitId} periodStart={periodStart} periodEnd={periodEnd} /> : null}

      {/* Attendance card: the client card this sheet was checked against */}
      {periodUnitId ? (
        <AttendanceCardSection
          unitId={unitId}
          periodStart={periodStart}
          periodEnd={periodEnd}
          compareSheet={compareSheet}
          onSetCode={compareEditable ? compareSetCode : undefined}
          onSetEd={compareEditable ? compareSetEd : undefined}
          renderCompareGrid={renderCompareGrid}
          onCheckNames={canUpload ? checkNamesWithCard : undefined}
          editable={editable && !invoiceLock}
          uploadBlocked={blockedByUpload}
          onAddEmployee={
            compareEditable
              ? () => {
                  setMapQuery("");
                  setMapSlot({ designationId: null, designationName: "" });
                }
              : undefined
          }
        />
      ) : null}

      {periodUnitId ? <CorrectionHistory unitId={unitId} start={periodStart} end={periodEnd} /> : null}

      {/* Version history + change log */}
      {(versions.length > 0 || amendmentActive) && (
        <div className="rounded-xl border border-border/60 bg-card p-2.5 print:hidden sm:p-3">
          <div className="mb-2 flex items-center gap-2">
            <HistoryIcon className="h-4 w-4 text-muted-foreground" />
            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Muster roll versions
            </span>
          </div>
          <div className="scrollbar-hide flex gap-2 overflow-x-auto text-xs">
            {versions.map((v) => (
              <span key={v.id} className="shrink-0 whitespace-nowrap rounded-full border border-border/60 px-2.5 py-1">
                v{v.version} · archived {formatDate(v.created_at)} ·{" "}
                {v.snapshot?.length ?? 0} entries
              </span>
            ))}
            <span className="shrink-0 whitespace-nowrap rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 font-semibold text-primary">
              v{currentVersion} · live
            </span>
          </div>

          {previousVersion && (
            <div className="mt-3">
              <div className="mb-1.5 text-xs font-semibold text-foreground">
                Changes in v{currentVersion} vs v{previousVersion.version}
              </div>
              {amendmentDiff.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No cell changes yet — edit a cell to record an amendment. Submitted as it is, this version is a
                  statutory-only correction: payroll adjusts only PF / ESIC / PT / LWF that changed, never wages.
                </p>
              ) : (
                <div className="max-h-48 overflow-auto rounded-lg border border-border/60 sm:max-h-64">
                  <table className="min-w-[360px] w-full text-xs">
                    <thead className="bg-muted/60">
                      <tr>
                        <th className="px-2 py-1.5 text-left font-semibold">Employee</th>
                        <th className="px-2 py-1.5 text-left font-semibold">Date</th>
                        <th className="px-2 py-1.5 text-left font-semibold">
                          v{previousVersion.version}
                        </th>
                        <th className="px-2 py-1.5 text-left font-semibold">v{currentVersion}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {amendmentDiff.map((d) => {
                        const row = musterRows.find((r) => r.candidateId === d.candidateId);
                        const label = row
                          ? `${row.emp.employee_code || "—"} · ${row.emp.full_name}`
                          : d.candidateId.slice(0, 8);
                        return (
                          <tr
                            key={`${d.candidateId}-${d.date}-${d.designationId ?? ""}`}
                            className="border-t border-border/50"
                          >
                            <td className="px-2 py-1.5">{label}</td>
                            <td className="px-2 py-1.5">{d.date}</td>
                            <td className="px-2 py-1.5 text-rose-700">
                              {d.beforeCode || "—"}
                              {d.beforeEd ? ` +${d.beforeEd} ED` : ""}
                            </td>
                            <td className="px-2 py-1.5 font-semibold text-emerald-700">
                              {d.afterCode || "—"}
                              {d.afterEd ? ` +${d.afterEd} ED` : ""}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      </div>

      <Dialog
        open={amendOpen}
        onOpenChange={(o) => {
          setAmendOpen(o);
          if (!o) setAmendReason("");
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Amend approved attendance</DialogTitle>
            <DialogDescription>
              Payroll for this period is already processed. The current muster roll will be archived
              as version {currentVersion} and a new editable version {currentVersion + 1} will open.
              Nothing that was already paid is deleted — payroll will later post only the difference
              for affected employees.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={amendReason}
            onChange={(e) => setAmendReason(e.target.value)}
            rows={3}
            placeholder="Why is this being amended? (e.g. EMP-192 was paid for 26 days but was absent on 12 July)"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAmendOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => startAmendment.mutate()} disabled={startAmendment.isPending}>
              {startAmendment.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <GitCompare className="mr-1.5 h-4 w-4" />
              )}
              Start version {currentVersion + 1}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={rejectOpen}
        onOpenChange={(o) => {
          setRejectOpen(o);
          if (!o) {
            setRejectReason("");
            setRejectProof(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject attendance</DialogTitle>
            <DialogDescription>
              Give a clear reason and optionally attach a proof image (photo of physical register,
              WhatsApp screenshot, etc.).
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Reason for rejection (min 5 characters)…"
            rows={4}
          />
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">
              Proof image (optional)
            </label>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => setRejectProof(e.target.files?.[0] ?? null)}
              className="block w-full text-xs file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold hover:file:bg-secondary/80"
            />
            {rejectProof && (
              <div className="text-[11px] text-muted-foreground">
                {rejectProof.name} ({Math.round(rejectProof.size / 1024)} KB)
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              onClick={() => setRejectOpen(false)}
              disabled={uploadingProof || transitionSheet.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={uploadingProof || transitionSheet.isPending}
              onClick={() => {
                if (rejectReason.trim().length < 5) {
                  toast.error("Reason must be at least 5 characters");
                  return;
                }
                transitionSheet.mutate(
                  { status: "rejected", reason: rejectReason.trim(), proofFile: rejectProof },
                  {
                    onSuccess: () => {
                      setRejectOpen(false);
                      setRejectReason("");
                      setRejectProof(null);
                    },
                  },
                );
              }}
            >
              {uploadingProof || transitionSheet.isPending ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Rejecting…
                </>
              ) : (
                "Reject"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <div className={cn("flex items-center gap-2 print:hidden", phone && musterRows.length < 9 && "hidden")}>
        <div className="flex min-w-0 flex-1 basis-full items-center gap-2 rounded-md border border-border/70 bg-card px-3 py-2 sm:basis-auto sm:min-w-[260px]">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={musterQuery}
            onChange={(e) => setMusterQuery(e.target.value)}
            placeholder="Search employees…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {musterQuery && (
            <button
              type="button"
              onClick={() => setMusterQuery("")}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Clear
            </button>
          )}
          {musterQuery && (
            <span className="text-[11px] text-muted-foreground">
              {visibleMusterRows.length}/{musterRows.length}
            </span>
          )}
        </div>
        <div className={cn("rounded-md border border-dashed border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground", phone && "hidden")}>
          {editable ? "Click or drag to mark attendance. Add another designation below when needed." : "This sheet is locked, so marks cannot be changed."}
        </div>
      </div>

      {/* Add line item panel: only while the sheet can be changed, so a locked sheet starts with the muster. */}
      <div className={cn("rounded-xl border border-border/70 bg-card p-3 print:hidden", (phone || !editable) && "hidden")}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex w-full min-w-0 flex-col gap-1 sm:w-auto">
            <label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Employee
            </label>
            <Select value={addCand} onValueChange={setAddCand}>
              <SelectTrigger className="w-full sm:w-[220px]">
                <SelectValue placeholder="Employee" />
              </SelectTrigger>
              <SelectContent>
                {(rosterEmployees ?? []).map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.full_name || e.employee_code || e.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex w-full min-w-0 flex-col gap-1 sm:w-auto">
            <label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Additional designation
            </label>
            <Select value={addDesig} onValueChange={setAddDesig} disabled={!addCand}>
              <SelectTrigger className="w-full sm:w-[260px]">
                <SelectValue placeholder="Designation" />
              </SelectTrigger>
              <SelectContent>
                {contractDesignations.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-muted-foreground">
                    No designations on this contract.
                  </div>
                ) : (
                  contractDesignations.map((d) => {
                    const used =
                      !!addCand &&
                      musterRows.some(
                        (r) => r.candidateId === addCand && r.designationId === d.designationId,
                      );
                    return (
                      <SelectItem key={d.designationId} value={d.designationId}>
                        {d.designationName}
                        {used ? " (already added)" : ""}
                      </SelectItem>
                    );
                  })
                )}
              </SelectContent>
            </Select>
          </div>
          <Button
            size="sm"
            onClick={handleAddLineItem}
            disabled={!editable || !addCand || !addDesig}
          >
            <Plus className="mr-1.5 h-4 w-4" /> Add designation
          </Button>
          <div className="ml-auto text-[11px] text-muted-foreground">
            {contractDesignations.length === 0
              ? "No contract resources mapped — add designations on the contract first."
              : `${contractDesignations.length} ${contractDesignations.length === 1 ? "designation" : "designations"} on contract`}
          </div>
        </div>
      </div>

      {phone ? (
        <section className="print:hidden" aria-label="Mark attendance">
          <PhoneSheet
            days={compareSheet.dates}
            date={mobileDate}
            todayStr={todayStr}
            editable={editable}
            loading={isLoading}
            save={daySave}
            focus={phoneFocus}
            picking={pickerOpen || otPickerOpen}
            rows={visibleMusterRows.map((mr) =>
              mr.vacant
                ? { key: mr.key, name: "", employeeCode: "", designation: mr.designationName, doj: "", otOnly: false, reliever: false, vacant: true }
                : {
                    key: mr.key,
                    name: mr.emp.full_name,
                    employeeCode: mr.emp.employee_code,
                    designation: mr.designationName,
                    doj: mr.emp.doj || "",
                    otOnly: Boolean(mr.otOnly),
                    reliever: Boolean(mr.reliever),
                    totals: phoneTotals.get(mr.key),
                    greySundays: takesNames,
                    nameFlag: nameMismatchByCandidate.has(mr.candidateId) ? (
                      <NameMismatchFlag
                        info={nameMismatchByCandidate.get(mr.candidateId)!}
                        canClear={editable}
                        onClear={clearNameFlag}
                        onMove={editable && !invoiceLock ? (to) => movePersonAttendance(mr.candidateId, to) : undefined}
                      />
                    ) : undefined,
                  },
            )}
            colorOf={(code) => codeMap.get(code)?.color}
            codeAt={(key, date) => entryMap.get(`${key}|${date}`)?.code || ""}
            otAt={(key, date) => otHours(Number(entryMap.get(`${key}|${date}`)?.ot_hours) || 0, rowShiftHours(key))}
            onPresent={(cells) => inTurn(() => latestApply.current(cells, "P"))}
            onPickMark={(cells) => { setPickerCells(cells); setPickerOpen(true); }}
            onPickOt={(cells) => { setOtPickerCells(cells); setOtPickerOpen(true); }}
            onVacant={(key) => {
              const mr = visibleMusterRows.find((r) => r.key === key);
              if (!mr || !editable) return;
              setMapQuery("");
              setMapSlot({ designationId: mr.designationId, designationName: mr.designationName });
            }}
          />
          <MonthPreview
            open={previewOpen}
            onClose={() => setPreviewOpen(false)}
            title={unit?.name || unit?.code || "Attendance"}
            subtitle={dateRangeLabel(periodStart, periodEnd)}
            dates={compareSheet.dates}
            rows={compareSheet.rows}
            colorOf={(code) => codeMap.get(code)?.color}
            hoursOf={(key, duties) => otHours(duties, rowShiftHours(key))}
            todayStr={todayStr}
            date={mobileDate}
            onPick={(date, key) => { setPhoneFocus({ row: key ?? null, date }); setPreviewOpen(false); }}
          />
        </section>
      ) : null}

      {suggestedIds.size > 0 || removedNames.size > 0 ? (
        <div className={cn("flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-sm print:hidden", phone && "order-1")} data-suggested-names>
          <span>
            {suggestedIds.size > 0 ? `${suggestedIds.size} ${suggestedIds.size === 1 ? "name" : "names"} listed from last month's duties. Nothing is saved until you mark a day.` : "Names from last month were taken off this sheet."}
          </span>
          <span className="flex gap-2">
            {removedNames.size > 0 && <Button size="sm" variant="ghost" onClick={() => keepRemoved(new Set())}>Put back {removedNames.size}</Button>}
            <Button size="sm" variant="outline" onClick={() => setBlankOpen(true)}>Print blank sheet</Button>
          </span>
        </div>
      ) : null}
      {blankOpen && (
        <BlankMusterDialog open={blankOpen} onOpenChange={setBlankOpen} unitId={unitId} client={[unit?.name || unit?.customer_name, unit?.code].filter(Boolean).join(" - ")} address={principalAddress || ""} provider={SERVICE_PROVIDER} periods={blankPeriods} removed={removedNames} />
      )}

      {selectionBars}

      {/* Muster Roll Sheet */}
      <div
        id="form-xvi-print"
        className={cn("paper-light rounded-xl border border-border/60 bg-white p-3 text-[11px] text-slate-900 shadow-sm print:block print:rounded-none print:border-0 print:shadow-none sm:p-6", phone && "hidden")}
      >
        <div className="text-center">
          <div className="text-base font-bold">Form XVI</div>
          <div className="text-[10px] italic">[ See Rule 78 (1) (a) (i) ]</div>
          <div className="mt-1 text-sm font-bold tracking-wide">MUSTER ROLL{currentVersion > 1 ? ` (REVISED COPY ${currentVersion})` : ""}</div>
        </div>

        {/* Mobile: stacked meta cards to prevent overflow */}
        <div className="mt-3 grid grid-cols-1 gap-2 sm:hidden">
          <div className="rounded-md border border-slate-300 p-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Service Provider
            </div>
            <div className="mt-1 font-bold break-words">{SERVICE_PROVIDER.name}</div>
            <div className="text-slate-700 break-words">{SERVICE_PROVIDER.address}</div>
          </div>
          <div className="rounded-md border border-slate-300 p-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Principal Employer
            </div>
            <div className="mt-1 font-bold break-words">{principalEmployer || "—"}</div>
            {principalAddress && (
              <div className="text-slate-700 break-words">{principalAddress}</div>
            )}
            <div className="mt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Month
            </div>
            <div className="font-semibold">{monthLabel}</div>
            <div className="text-slate-700 break-words">Period: {periodLabel}</div>
            <div className="text-[10px] text-slate-500 break-words">{windowLabel}</div>
          </div>
        </div>
        {/* Tablet/desktop: original two-column table */}
        <table className="mt-3 hidden w-full border border-slate-400 text-[11px] sm:table">
          <tbody>
            <tr>
              <td className="w-1/2 border border-slate-400 p-2 align-top">
                <div className="font-semibold">Name And Address Of Service Provider :</div>
                <div className="mt-1 font-bold">{SERVICE_PROVIDER.name}</div>
                <div className="text-slate-700">{SERVICE_PROVIDER.address}</div>
              </td>
              <td className="w-1/2 border border-slate-400 p-2 align-top">
                <div className="font-semibold">Name and Address of Principal Employer :</div>
                <div className="mt-1 font-bold">{principalEmployer || "—"}</div>
                {principalAddress && <div className="text-slate-700">{principalAddress}</div>}
                <div className="mt-3 font-semibold">For the month of {monthLabel}</div>
                <div className="text-slate-700">Period: {periodLabel}</div>
                <div className="text-[10px] text-slate-500">{windowLabel}</div>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="mt-2 text-[10px] font-medium uppercase tracking-wider text-slate-500 sm:hidden">
          Swipe horizontally to view all days →
        </div>
        <div
          className="mt-2 -mx-3 min-w-0 w-full overflow-x-auto overscroll-x-contain rounded-md border border-slate-300 sm:-mx-4 sm:w-[calc(100%+2rem)] sm:rounded-none sm:border-0 print:mx-0 print:w-full"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          {renderMusterTable(visibleMusterRows, editable)}
        </div>

        <div className="mt-3 text-[10px] leading-relaxed text-slate-700" data-muster-legend>
          <div className="font-semibold">{MUSTER_LEGEND.join("  |  ")}</div>
          <div>{MUSTER_LINES_NOTE}</div>
          {takesNames && <div>Grey WO = Sunday, not marked yet. It is not saved or counted until you mark the day.</div>}
        </div>
        <div className="mt-1 hidden text-[10px] text-slate-600 sm:block">
          Hours are turned into extra-duty days at the contract's duty length. Each employee and post is a separate payroll line.
        </div>
      </div>
      {/* Duties by role: floats over the muster on computers, plain chips on phones */}
      {!isLoading && <RoleScoreboard rows={compareSheet.rows} />}
      {phone && !isLoading && <RoleScoreChips rows={compareSheet.rows} className="order-3 print:hidden" />}

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent
          className="!max-w-none rounded-t-[24px] px-3 pb-[max(1rem,var(--safe-bottom))] pt-2 sm:!max-w-sm sm:rounded-xl sm:p-6"
          onKeyDown={(e) => {
            // Keys work here too: P A W(O) H(D) L, Delete clears.
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const k = e.key.toLowerCase();
            const code = k === "delete" || k === "backspace" ? "" : MARK_KEYS[k];
            if (code === undefined || (code && !codes.some((c) => c.code === code))) return;
            e.preventDefault();
            void applyCodeToSelection(code);
          }}
        >
          <div className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/30 sm:hidden" />
          <DialogHeader className="pt-1 sm:pt-0">
            <DialogTitle>Mark attendance</DialogTitle>
            <DialogDescription className="line-clamp-2 pr-2">
              {pickerCells.length} cell{pickerCells.length > 1 ? "s" : ""} selected
              {pickerCells.length ? ` for ${selectionLabel(pickerCells)}` : ""}
            </DialogDescription>
            {phone && pickerCells.length ? (
              <p className="truncate text-left text-sm text-muted-foreground">
                {groupCells(pickerCells).size === 1 ? findRow(splitCellKey(pickerCells[0]).rowKey)?.emp.full_name : selectionLabel(pickerCells)} · {pickerCells.length === 1 ? formatPretty(splitCellKey(pickerCells[0]).date) : `${pickerCells.length} days`}
              </p>
            ) : null}
          </DialogHeader>
          <div className="grid grid-cols-4 gap-2">
            {(phone ? everydayFirst(codes) : codes).map((c) => (
              <Button
                key={c.id}
                type="button"
                variant="outline"
                onClick={() => applyCodeToSelection(c.code)}
                className={cn("rounded-xl px-1 text-sm font-medium", phone ? "h-16 flex-col gap-0.5" : "h-12 px-2")}
                style={{ color: c.color }}
                title={c.label}
              >
                {phone ? <span className="text-lg font-bold leading-none">{c.code}</span> : c.code}
                {phone ? <span className="line-clamp-2 max-w-full whitespace-normal break-words text-center text-[11px] font-normal leading-tight text-muted-foreground">{PHONE_CODE_LABEL[c.code] ?? c.label}</span> : null}
              </Button>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => applyCodeToSelection("")}
            className="mt-1 h-10 w-full rounded-xl text-sm font-medium text-muted-foreground"
          >
            Remove mark
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(mapSlot)}
        onOpenChange={(o) => {
          if (!o) {
            setMapSlot(null);
            setEditLine(null);
            setMapQuery("");
            resetQuick();
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editLine ? `Edit line — ${editLine.fullName}` : "Add employee to this sheet"}
            </DialogTitle>
            <DialogDescription>
              {editLine ? "Designation" : "Search by employee ID or name"}
              {mapSlot?.designationId ? (
                <>
                  {" "}for <span className="font-medium">{mapSlot?.designationName}</span>
                </>
              ) : null}
              . Radiant decides regular or OT from the duties.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">
            The client with the most duties this month is the regular one. Duties count as regular until the month&apos;s number (26, 27…) is full, then as OT.
            <label className="mt-2 flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
              <Checkbox checked={mapAs === "reliever"} disabled={Boolean(editLine) && !choiceQ.isSuccess} onCheckedChange={(v) => setMapAs(v ? "reliever" : "regular")} />
              Always OT at this client (extra or night guard)
            </label>
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium text-muted-foreground">Designation</div>
            <UnitDesignationSelect unitId={unitId} value={mapDesig} onChange={setMapDesig} />
          </div>
          {desigHasBothShifts(mapDesig) ? (
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">Duty length (sets the billing rate)</div>
              <div className="grid grid-cols-2 gap-2">
                {offeredShifts(mapDesig).map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setMapShift(h)}
                    className={cn(
                      "rounded-md border px-3 py-2 text-left text-sm transition",
                      mapShift === h
                        ? "border-primary bg-primary/10 font-semibold text-primary"
                        : "border-border hover:bg-muted",
                    )}
                  >
                    {h} hours
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {editLine ? (
            <Button
              type="button"
              disabled={mapSaving || !mapDesig || !choiceQ.isSuccess}
              onClick={() =>
                mapEmployeeToSlot({
                  id: editLine.candidateId,
                  full_name: editLine.fullName,
                  designation_id: editLine.designationId,
                })
              }
            >
              {mapSaving ? "Saving…" : "Save changes"}
            </Button>
          ) : null}
          {editLine && !invoiceLock ? (
            changingPerson ? (
              <MoveAttendanceBox
                label={`Give all of ${editLine.fullName}'s attendance on this sheet to:`}
                onMove={(to) => movePersonAttendance(editLine.candidateId, to)}
                onCancel={() => setChangingPerson(false)}
                onDone={() => {
                  setMapSlot(null);
                  setEditLine(null);
                }}
              />
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={mapSaving || !(entries ?? []).some((e) => e.candidate_id === editLine.candidateId)}
                title="The attendance stays the same, only the person changes"
                onClick={() => setChangingPerson(true)}
              >
                Change employee
              </Button>
            )
          ) : null}
          {editLine ? null : (
          <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              value={mapQuery}
              onChange={(e) => setMapQuery(e.target.value)}
              placeholder="Name, employee ID or mobile…"
              className="h-10 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm outline-none focus:border-primary"
            />
          </div>
          <div className="max-h-[45vh] space-y-1 overflow-y-auto">
            {mapSearch.length < 2 ? (
              <p className="p-3 text-xs text-muted-foreground">Enter 2 or more characters.</p>
            ) : mapSearching ? (
              <p className="p-3 text-xs text-muted-foreground">Searching…</p>
            ) : mapFailed ? (
              <p className="p-3 text-xs text-destructive">Search did not load. Please try again.</p>
            ) : (mapResults ?? []).length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">Nobody found with this name, ID or mobile.</p>
            ) : (
              (mapResults ?? []).map((c) => {
                const already = rosterIds.has(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={mapSaving}
                    onClick={() => mapEmployeeToSlot(c)}
                    className="flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-left transition hover:border-primary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{c.full_name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {c.employee_code} · {c.designation} · DOJ {c.doj || "—"}
                        {c.backOfficeRole ? ` · usually ${c.backOfficeRole} — will cover as the designation chosen above` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] font-medium text-primary">
                      {already
                        ? "Add another line"
                        : mapAs === "regular" ? "Add" : "Add as always OT"}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          {canCreatePerson && canMark && mapSearch.length >= 2 && !mapSearching && !mapFailed ? (
            <Button type="button" variant={(mapResults ?? []).length ? "outline" : "default"} className="h-11 w-full rounded-full" disabled={mapSaving}
              onClick={() => setCreating({ query: mapQuery.trim() })}>
              {(mapResults ?? []).length ? "Not in this list? Create employee" : "Create employee"}
            </Button>
          ) : null}
          {canQuickCreate ? (
            quickOpen ? (
              <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
                <div className="text-sm font-semibold">Create new employee</div>
                <p className="text-[11px] text-muted-foreground">
                  Super Admin only. Personal details can be filled in later from the Employees page.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">Employee ID</span>
                    <input
                      value={quickCode}
                      onChange={(e) => setQuickCode(e.target.value)}
                      placeholder="e.g. 49960"
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">Name</span>
                    <input
                      value={quickName}
                      onChange={(e) => setQuickName(e.target.value)}
                      placeholder="Full name"
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">Start date</span>
                    <input
                      type="date"
                      value={quickStart}
                      onChange={(e) => setQuickStart(e.target.value)}
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">End date (optional)</span>
                    <input
                      type="date"
                      value={quickEnd}
                      min={quickStart || undefined}
                      onChange={(e) => setQuickEnd(e.target.value)}
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                    />
                  </label>
                </div>
                {quickLookupBusy && quickMatches.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">Checking existing employees…</p>
                ) : null}
                {quickMatches.length > 0 ? (
                  <div className="space-y-1.5 rounded-md border border-destructive/40 bg-destructive/5 p-2">
                    <div className="text-xs font-semibold">
                      {quickIdTaken ? "This employee ID already exists in the system" : "Similar names already exist in the system"}
                    </div>
                    {quickMatches.map((m) => {
                      const active = isActiveMatch(m);
                      return (
                        <div key={m.id} data-panel className="flex items-center gap-2 rounded-md bg-background px-2 py-1.5">
                          <div className="min-w-0 flex-1 text-xs">
                            <div className="truncate font-medium">
                              {m.employee_code ?? "—"} · {m.full_name ?? "—"}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              <span className={active ? "font-semibold text-primary" : "font-semibold text-destructive"}>
                                {active ? "Active" : "Inactive"}
                              </span>
                              {!active && m.offboarded_at
                                ? ` · left ${formatDate(m.offboarded_at)}`
                                : ""}
                              {m.unit_name ? ` · ${m.unit_name}` : ""}
                            </div>
                          </div>
                          <div data-col="actions" className="shrink-0">
                            {active ? (
                              <Button type="button" size="sm" variant="outline" className="rounded-full" disabled={mapSaving} onClick={() => quickAddExisting(m)}>
                                Add to sheet
                              </Button>
                            ) : (
                              <Button type="button" size="sm" className="rounded-full" disabled={mapSaving || !quickStart} onClick={() => quickReactivateEmployee(m)}>
                                Make active & add
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    <p className="text-[11px] text-muted-foreground">
                      "Make active & add" uses the start and end dates above as the new joining and leaving dates.
                    </p>
                  </div>
                ) : null}
                <div className="flex gap-2">
                  <Button type="button" variant="outline" className="flex-1 rounded-full" onClick={resetQuick} disabled={mapSaving}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    className="flex-1 rounded-full"
                    disabled={mapSaving || quickIdTaken || !quickCode.trim() || !quickName.trim() || !quickStart}
                    onClick={quickCreateEmployee}
                  >
                    {mapSaving ? "Saving…" : quickIdTaken ? "ID already used" : mapAs === "regular" ? "Create & add" : "Create & add as always OT"}
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full rounded-full" onClick={openQuickCreate}>
                + Create with a known employee ID
              </Button>
            )
          ) : null}
          </>
          )}
        </DialogContent>
      </Dialog>

      {phone ? (
        <OtSheet
          open={otPickerOpen}
          onOpenChange={setOtPickerOpen}
          who={otPickerCells.length === 1 ? (findRow(splitCellKey(otPickerCells[0]).rowKey)?.emp.full_name ?? "") : selectionLabel(otPickerCells)}
          shift={rowShiftHours(otPickerCells[0] ? splitCellKey(otPickerCells[0]).rowKey : null)}
          current={Number(entryMap.get(otPickerCells[0] ?? "")?.ot_hours) || 0}
          onApply={(amount, unit) => { const cells = otPickerCells; setOtPickerOpen(false); void inTurn(() => latestOt.current(amount, unit, cells)); }}
        />
      ) : null}
      <Dialog open={otPickerOpen && !phone} onOpenChange={setOtPickerOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Set ED hours</DialogTitle>
            <DialogDescription>
              Choose ED hours. {otPickerCells.length} cell{otPickerCells.length > 1 ? "s" : ""}{" "}
              selected
              {otPickerCells.length ? ` for ${selectionLabel(otPickerCells)}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[45vh] grid-cols-3 gap-2 overflow-y-auto pr-1 min-[380px]:grid-cols-4">
            {Array.from({ length: 32 }, (_, index) => (index + 1) / 2).map((n) => {
              const shift = rowShiftHours(
                otPickerCells[0] ? splitCellKey(otPickerCells[0]).rowKey : null,
              );
              const days = Math.round((n / shift) * 100) / 100;
              return (
                <Button
                  key={n}
                  type="button"
                  variant="outline"
                  onClick={() => applyOtToSelection(n)}
                  title={`${n}h = ${days} ED day${days === 1 ? "" : "s"}`}
                  className="h-11 rounded-lg bg-secondary px-2 text-sm font-medium leading-tight text-secondary-foreground"
                >
                  {n}h
                  <span className="block text-[9px] font-medium text-muted-foreground">
                    {days}d
                  </span>
                </Button>
              );
            })}
          </div>
          <div className="mt-3 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Custom time
              </div>
              <button
                type="button"
                onClick={toggleOtVoiceInput}
                aria-label={otListening ? "Stop voice input" : "Speak the ED duration"}
                title={otListening ? "Stop listening" : "Speak e.g. \"1 hour 30 minutes\""}
                className={
                  otListening
                    ? "inline-flex h-9 items-center gap-1.5 rounded-full bg-destructive px-3 text-xs font-semibold text-destructive-foreground shadow-sm"
                    : "inline-flex h-9 items-center gap-1.5 rounded-full bg-secondary px-3 text-xs font-medium text-secondary-foreground shadow-sm"
                }
              >
                {otListening ? (
                  <Square className="h-3.5 w-3.5" />
                ) : (
                  <Mic className="h-3.5 w-3.5" />
                )}
                {otListening ? "Stop" : "Speak"}
              </button>
            </div>
            {otListening ? (
              <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-destructive" />
                </span>
                Listening… say e.g. "1 hour 30 minutes"
              </div>
            ) : null}
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={48}
                inputMode="numeric"
                value={otCustomHours}
                onChange={(e) => setOtCustomHours(e.target.value)}
                placeholder="0"
                className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
              />
              <span className="shrink-0 text-xs text-muted-foreground">hrs</span>
              <input
                type="number"
                min={0}
                max={59}
                inputMode="numeric"
                value={otCustomMinutes}
                onChange={(e) => setOtCustomMinutes(e.target.value)}
                placeholder="0"
                className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary"
              />
              <span className="shrink-0 text-xs text-muted-foreground">min</span>
            </div>
            <Button
              type="button"
              className="mt-2 h-10 w-full rounded-lg text-sm font-medium"
              disabled={
                (Number(otCustomHours) || 0) <= 0 && (Number(otCustomMinutes) || 0) <= 0
              }
              onClick={() => {
                const h = Math.max(0, Math.min(48, Math.floor(Number(otCustomHours) || 0)));
                const m = Math.max(0, Math.min(59, Math.floor(Number(otCustomMinutes) || 0)));
                const total = h + m / 60;
                if (total <= 0) return;
                // Exact minutes (1h 20m = 1.3333 h): duty days round once, to 4 decimals, when saved.
                applyOtToSelection(total);
                setOtCustomHours("");
                setOtCustomMinutes("");
              }}
            >
              Apply custom ED
            </Button>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => applyOtToSelection(0)}
            className="mt-2 h-10 w-full rounded-lg text-sm font-medium text-muted-foreground"
          >
            Clear ED
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
