import { PeriodStepBar } from "@/components/PeriodStepBar";
import { codesWithPhValue, topUpBaseFor, topUpWithRoles, type TopUpCode, type TopUpEntry, type TopUpRole } from "@/lib/weekly-off-top-up";
import { celebrateApproval } from "@/components/celebration/ApprovalCelebration";
import { isDutyHours, normShift } from "@/lib/shift-resources";
import { computeAttendanceTotals, type AttendanceCodeLike, type AttendanceEntryLike } from "@/lib/payroll-calc";
import { TempIdNotice } from "@/components/TempIdNotice";
import { useUnitDesignations } from "@/lib/unit-designations";
import { roundDutyDays } from "@/lib/duty-days";
import { mergeAttendanceHourRows } from "@/lib/attendance-excel-rows";
import {
  clearNameMismatch,
  fetchNameMismatches,
  nameMismatchQueryKey,
  saveNameChecks,
  type NameCheck,
} from "@/lib/attendance-name-check";
import { chunkByRowBudget, crossLaneDuplicates, runInLanes, sharedTokenLanes } from "@/lib/attendance-import-batch";
import { mapPool } from "@/lib/supabase-batch";
import { UnitDesignationSelect } from "@/components/UnitDesignationSelect";
import { EmployeeSitesPopover } from "@/components/EmployeeSitesPopover";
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
import { useConfirm } from "@/components/ConfirmProvider";
import { ReopenRequest } from "@/components/ReopenRequest";
import { toast as sonnerToast } from "sonner";
import { resolveContractDesignation } from "@/lib/designation-match";
import { AlertDialog, AlertDialogAction, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { errorText } from "@/lib/form-copy";

/** Keyboard shortcuts in the "Mark attendance" pop-up. */
const MARK_KEYS: Record<string, string> = { p: "P", a: "A", w: "WO", h: "HD", l: "L" };
// A save refused by the database because the role is not on the site's contract opens a pop-up instead of a small toast.
const OFF_CONTRACT_EVENT = "radiant:off-contract-role";
const toast = Object.assign((...args: Parameters<typeof sonnerToast>) => sonnerToast(...args), sonnerToast, {
  error: (message: Parameters<typeof sonnerToast.error>[0], opts?: Parameters<typeof sonnerToast.error>[1]) => {
    const text = typeof message === "string" ? message : "";
    if (text.includes("OFF_CONTRACT_ROLE")) {
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OFF_CONTRACT_EVENT, { detail: text.replace(/^.*OFF_CONTRACT_ROLE:\s*/, "") }));
      return "";
    }
    return sonnerToast.error(message, opts);
  },
}) as typeof sonnerToast;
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
import * as XLSX from "xlsx";
import { requestExport } from "@/lib/csv-export";
import { supabase } from "@/integrations/supabase/client";
import { getReference } from "@/lib/reference-data";
import { logActivity } from "@/lib/activity-log";
import { withNetworkRetry, networkErrorMessage } from "@/lib/net-retry";
import { notifyApprovers, notifyUser } from "@/lib/notifications";
import { extractAttendanceViaApi, extractMigrationSheetViaApi } from "@/lib/sheet-ocr-api";
import type { MigrationSheetDay } from "@/lib/sheet-ocr-types";
import { scanDocument, qualityTone, type ScanQuality, type ScanResult } from "@/lib/document-scan";
import { DocumentScanCamera } from "@/components/DocumentScanCamera";
import {
  SCAN_JOBS_QK,
  failScanJob,
  finishScanJob,
  formatRemaining,
  heartbeatScanJob,
  readScanEstimateSeconds,
  recordScanDuration,
  startScanJob,
} from "@/lib/attendance-scan-jobs";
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
  ATTENDANCE_ENTRY_COLUMNS,
  attendanceEntryLineKey,
  fetchAttendanceEntriesForPeriod,
  fetchCandidateEntriesForPeriod,
  patchAttendanceEntryRows,
  replaceCandidateEntryRows,
} from "@/lib/attendance-fetch";
import { dropDaysAfterLeaving, isCurrentEmployee, leavingDay, SHEET_STATUSES } from "@/lib/attendance-roster-eligibility";
import {
  ensureAttendanceUnitMapping,
  forcePrimaryAttendanceMapping,
  looksLikeRelieverText,
  resolveSheetPersonForUnit,
  addCoveredDates,
  importMayChangePostings,
  removeEntriesReplacedByImport,
  type ImportedCell,
} from "@/lib/attendance-sheet-people";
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
import { MobileDayView } from "@/components/attendance/MobileDayView";
import { RoleScoreboard, RoleScoreChips } from "@/components/attendance/RoleScoreboard";
import { useExplicitFab } from "@/components/mobile/MobileActions";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { useCurrentPermissions } from "@/lib/rbac";
import {
  AttendanceCardSection,
  attendanceCardQueryKey,
  loadAttendanceProofFiles,
  replaceAttendanceCard,
} from "@/components/AttendanceCardSection";
import { useCurrentUserRole } from "@/lib/use-current-user-role";

const searchSchema = z.object({
  month: z.coerce.number().min(0).max(11).optional(),
  year: z.coerce.number().min(2000).max(2100).optional(),
  start: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  end: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  /** 1 = open "Scan attendance" on arrival (phone quick action). */
  scan: z.coerce.number().optional(),
});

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
  return <ActiveClientBoundary unitId={unitId}><MusterRollPage /></ActiveClientBoundary>;
}

type AttendanceCode = {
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

type EntryRow = {
  candidate_id: string;
  designation_id: string | null;
  entry_date: string;
  code: string;
  ot_hours: number;
  shift_hours?: number | null;
  is_reliever?: boolean | null;
};

/** One line's prepared save (see prepareEntryWrite). */
type PreparedEntryWrite = {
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

type OcrRowSummary = {
  candidate_id: string;
  p_days: number | null;
  ot_days: number | null;
  t_days: number | null;
  confident: boolean;
};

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

function daysInMonth(year: number, monthIdx0: number) {
  return new Date(year, monthIdx0 + 1, 0).getDate();
}

function ymd(year: number, monthIdx0: number, day: number) {
  const m = String(monthIdx0 + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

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
  for (let day = Math.min(startDay, prevLast); day <= prevLast; day += 1) {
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

const NULL_DESIG = "__none__"; // sentinel row-key segment when an employee has no designation

/** Line variant: duty length (0 = default) + reliever flag, e.g. "0", "8", "12r". */
const lineVariant = (shift: unknown, reliever: unknown) =>
  `${isDutyHours(Number(Number(shift))) ? Number(shift) : 0}${reliever ? "r" : ""}`;
const parseVariant = (v: string | undefined) => ({
  shift: Number.parseInt(v ?? "0", 10) || 0,
  reliever: (v ?? "").endsWith("r"),
});
const rowKey = (candidateId: string, designationId: string | null, variant = "0") =>
  `${candidateId}|${designationId ?? NULL_DESIG}|${variant}`;
const entryRowKey = (e: { candidate_id: string; designation_id: string | null; shift_hours?: number | null; is_reliever?: boolean | null }) =>
  rowKey(e.candidate_id, e.designation_id, lineVariant(e.shift_hours, e.is_reliever));

type UnitLine = {
  id: string;
  designation_id: string | null;
  shift_hours: number | null;
  is_reliever: boolean;
  is_primary: boolean;
};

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
          "id, code, name, location, is_billable, epf_cap_enabled, branch_id, customer_id, billing_state, ph_enabled, ph_multiplier, ph_day_value, ph_excluded_candidate_ids, ph_excluded_days, reporting_officers, shipping_address1, shipping_address2, shipping_city, shipping_district, shipping_state, shipping_pincode, billing_address1, billing_address2, billing_city, billing_district, billing_pincode, customers(name)" as never,
        )
        .eq("id", unitId)
        .maybeSingle();
      if (error) throw error;
      // Customer name is embedded in the same read (was a second, sequential request).
      const withCustomer = (raw ?? null) as (AttendanceUnitRow & { customers?: { name?: string | null } | null }) | null;
      if (!withCustomer) return null;
      const { customers, ...data } = withCustomer;
      return { ...(data as AttendanceUnitRow), customer_name: customers?.name ?? "" };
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
  // Single holiday dates the user switched PH off for, as "candidateId|YYYY-MM-DD".
  const phDayOff = useMemo(
    () => new Set(((unit as { ph_excluded_days?: string[] | null } | null | undefined)?.ph_excluded_days ?? []).map(String)),
    [unit],
  );
  const phDayToggle = useMutation({
    mutationFn: async ({ candidateId, date, off }: { candidateId: string; date: string; off: boolean }) => {
      const key = `${candidateId}|${date}`;
      const next = new Set(phDayOff);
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
      const next = new Set(phExcluded);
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
    queryKey: ["attendance-contract", unitId, year, monthIdx],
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
        .eq("status", "active")
        .lte("start_date", viewedMonthEnd)
        .or(`end_date.is.null,end_date.gte.${viewedMonthStart}`)
        .order("start_date", { ascending: false })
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
          const { data: revs } = await supabase
            .from("contract_rate_revisions" as never)
            .select("resource_id, effective_from, effective_to, payroll_day_base_id, billing_day_base_id")
            .in("resource_id", resIds)
            .in("status", ["approved", "expired"])
            .lte("effective_from", viewedMonthEnd);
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
            (qtyById.get(row.designation_id) ?? 0) + Math.max(1, Number(row.quantity) || 1),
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

  // Contract switch: count Weekly Off (WO) as paid Present days in this period.
  const { data: woAsPresent = false } = useQuery({
    queryKey: ["attendance-wo-as-present", unitId, periodStart, periodEnd],
    queryFn: async () => {
      const { data } = await supabase
        .from("client_contracts")
        .select("wo_as_present" as never)
        .eq("unit_id", unitId)
        .eq("record_type", "client")
        .eq("status", "active")
        .lte("start_date", periodEnd)
        .or(`end_date.is.null,end_date.gte.${periodStart}`)
        .order("start_date", { ascending: false })
        .limit(1);
      return Boolean(((data ?? [])[0] as { wo_as_present?: boolean } | undefined)?.wo_as_present);
    },
  });

  // ---- Period roster -----------------------------------------------------
  // Every period starts with an EMPTY muster roll. Unit mappings (primary
  // guards, relievers, unit scopes) never pre-fill a month: whatever is
  // uploaded — or added by hand — for that period IS the master roster for
  // that period. People appear only once they have attendance for these dates.
  const entriesQK = ["attendance-entries-v4", unitId, periodStart, periodEnd];
  const { data: savedEntries = NO_ENTRIES } = useQuery({
    queryKey: entriesQK,
    queryFn: async () => {
      return fetchAttendanceEntriesForPeriod({
        unitId,
        start: periodStart,
        end: periodEnd,
      }) as Promise<EntryRow[]>;
    },
    enabled: Boolean(unitId),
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
    enabled: Boolean(unitId),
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
  // People added to this period by hand (slot mapping / add line item) before
  // any attendance exists for them. Cleared when the period or unit changes.
  const [manualRosterIds, setManualRosterIds] = useState<Set<string>>(() => new Set<string>());
  useEffect(() => {
    setManualRosterIds(new Set<string>());
  }, [unitId, periodStart, periodEnd]);
  const periodRosterIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of entries as EntryRow[]) ids.add(e.candidate_id);
    for (const id of manualRosterIds) ids.add(id);
    return ids;
  }, [entries, manualRosterIds]);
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
  // Phones open on the one-day view (owner 16-Dec); the month grid stays one tap away.
  const [mobileView, setMobileViewState] = useState<"day" | "month">(() => {
    if (typeof window === "undefined") return "day";
    return window.localStorage.getItem("radiant.attendance.mobileView") === "month" ? "month" : "day";
  });
  const setMobileView = (v: "day" | "month") => {
    setMobileViewState(v);
    try { window.localStorage.setItem("radiant.attendance.mobileView", v); } catch { /* private mode */ }
  };
  const [mobileDate, setMobileDate] = useState(() => {
    const requested =
      search.start && search.end && todayStr >= search.start && todayStr <= search.end
        ? todayStr
        : "";
    return requested;
  });
  useEffect(() => {
    if (periodCells.some((cell) => cell.date === mobileDate && cell.date <= todayStr)) return;
    const latestAvailable = [...periodCells].reverse().find((cell) => cell.date <= todayStr);
    setMobileDate(latestAvailable?.date ?? periodCells[0]?.date ?? "");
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
    enabled: Boolean(unitId && periodStart && periodEnd),
  });
  const status: SheetStatus = sheet?.status ?? "draft";
  const currentVersion = Math.max(1, Number(sheet?.current_version) || 1);
  const amendment: AmendmentStatus = (sheet?.amendment_status ?? "none") as AmendmentStatus;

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
    enabled: Boolean(unitId && periodStart && periodEnd),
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
  const { data: invoiceLock } = usePeriodInvoiceLock(unitId, periodStart, periodEnd);

  // Frozen versions of this muster roll (v1 = the sheet that payroll paid).
  const versionsQK = ["attendance-versions", unitId, periodStart, periodEnd];
  const { data: versions = [] } = useQuery({
    queryKey: versionsQK,
    enabled: Boolean(unitId && periodStart && periodEnd),
    queryFn: () => fetchAttendanceVersions(unitId, periodStart, periodEnd),
  });

  const amendmentOpen = amendment === "open";
  const amendmentSubmitted = amendment === "submitted";
  const amendmentApproved = amendment === "approved";
  const amendmentActive = amendmentOpen || amendmentSubmitted || amendmentApproved;

  // FO/admin edit when draft or rejected. Approver may also edit inline while
  // the sheet is submitted (HR can fix in place instead of bouncing back).
  // An open amendment (v2+) is editable again even though the sheet is approved.
  const editable =
    (canMark && (status === "draft" || status === "rejected")) ||
    (status === "submitted" && canApprove) ||
    (canMark && amendmentOpen) ||
    (amendmentSubmitted && canApprove);

  const [offContractMsg, setOffContractMsg] = useState<string | null>(null);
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
  const transitionSheet = useMutation({
    mutationFn: async (next: { status: SheetStatus; reason?: string; proofFile?: File | null }) => {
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
          .eq("id", sheet.id);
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
      const link = `/admin/attendance/${unitId}?month=${new Date(periodStart).getMonth()}&year=${new Date(periodStart).getFullYear()}`;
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
      if (vars.status === "approved") celebrateApproval("attendance", unit?.name ?? undefined);
      toast.success(
        vars.status === "submitted"
          ? "Submitted for approval"
          : vars.status === "approved"
            ? "Attendance approved — payroll unlocked"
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
    mutationFn: async () => {
      if (verifyReportRef.current?.issues.length &&
        !window.confirm("The last upload flagged possible errors. Have you re-checked the flagged cells against the sheet? Press OK to submit.")) {
        throw new Error("Submission cancelled — please verify the flagged attendance first.");
      }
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
        notifyApprovers({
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: payrollRunQK });
      toast.success("Sent for Payroll & Invoice");
    },
    onError: (e: unknown) => toast.error(errorText(e, "Failed to send")),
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
    sendToPayroll.mutate();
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
  const { data: shiftMap } = useQuery({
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
    for (const p of selfPunches) {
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
  }, [selfPunches, employees, shiftMap, unitId]);

  const entryMap = useMemo(() => {
    const m = new Map<string, EntryRow>();
    // Self-punch derived rows only FILL BLANKS. A stored attendance_entries row
    // is a human decision (HR/FO marked the muster) and always wins — otherwise
    // a forgotten checkout would keep flipping a manually corrected P back to A.
    for (const e of derivedSelfEntries) m.set(`${entryRowKey(e)}|${e.entry_date}`, e);
    for (const e of entries) m.set(`${entryRowKey(e)}|${e.entry_date}`, e);
    return m;
  }, [entries, derivedSelfEntries]);

  // Persist derived self-punch entries into attendance_entries so payroll
  // picks them up. Only rows with NO stored entry on the same line (designation,
  // shift, reliever flag) are written; existing rows are never overwritten.
  // Never writes on a locked/approved/processed sheet or for users who cannot mark.
  const punchPersistErrorShown = useRef(false);
  const punchPersistAllowed =
    editable && canMark && status !== "approved" && !payrollProcessed;
  useEffect(() => {
    if (!unitId || !derivedSelfEntries.length || !punchPersistAllowed) return;
    const stored = new Set(entries.map((x) => `${entryRowKey(x)}|${x.entry_date}`));
    // The punch DB trigger may already have written this day on a different
    // shift line (e.g. shift 0 vs the posting's 8/12). Any non-reliever row for
    // the same person + designation + date counts as "already recorded" —
    // otherwise one check-in becomes two present days.
    const dayKey = (x: { candidate_id: string; designation_id?: string | null; entry_date: string }) =>
      `${x.candidate_id}|${x.designation_id ?? ""}|${x.entry_date}`;
    const storedRegularDays = new Set(
      entries
        .filter((x) => !(x as { is_reliever?: boolean | null }).is_reliever)
        .map(dayKey),
    );
    const toPersist = derivedSelfEntries.filter(
      (e) => !stored.has(`${entryRowKey(e)}|${e.entry_date}`) && !storedRegularDays.has(dayKey(e)),
    );
    if (!toPersist.length) return;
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
  const { data: mapResults, isFetching: mapSearching } = useQuery({
    queryKey: ["attendance-map-lookup", unitId, mapSearch, mapScopeKey],
    enabled: Boolean(mapSlot) && mapSearch.length >= 2 && !mapScopeLoading,
    queryFn: async () => {
      // A field officer may only place people he owns: the ones he onboarded
      // (created_by / reports_to) or is recorded as reporting manager for.
      // Everyone else in the company must stay invisible to him here.
      let allowedIds: string[] | null = null;
      if (restrictMapToOwnPeople) {
        const [byManager, byReports, byCreator] = await Promise.all([
          managerCandidateId
            ? supabase
                .from("candidate_reporting_managers")
                .select("candidate_id")
                .eq("manager_id", managerCandidateId)
            : Promise.resolve({ data: [] as { candidate_id: string }[] }),
          managerCandidateId
            ? supabase.from("candidates").select("id").eq("reports_to", managerCandidateId)
            : Promise.resolve({ data: [] as { id: string }[] }),
          managerUserId
            ? supabase.from("candidates").select("id").eq("created_by", managerUserId)
            : Promise.resolve({ data: [] as { id: string }[] }),
        ]);
        const ids = new Set<string>();
        for (const r of (byManager.data ?? []) as { candidate_id: string }[])
          ids.add(r.candidate_id);
        for (const r of (byReports.data ?? []) as { id: string }[]) ids.add(r.id);
        for (const r of (byCreator.data ?? []) as { id: string }[]) ids.add(r.id);
        allowedIds = Array.from(ids);
        if (allowedIds.length === 0) return [];
      }

      const like = mapSearch.replace(/[%,]/g, " ");
      let query = supabase
        .from("candidates")
        .select(
          "id, full_name, employee_code, candidate_code, designation_id, preferred_joining_date, role_key, non_billable",
        )
        .eq("is_enabled", true)
        .in("status", [...ATTENDANCE_EMPLOYEE_STATUSES])
        .or(
          `full_name.ilike.%${like}%,employee_code.ilike.%${like}%,candidate_code.ilike.%${like}%`,
        );
      if (allowedIds) query = query.in("id", allowedIds);
      const { data, error } = await query.order("full_name").limit(30);
      if (error) throw error;
      // Back-office staff (field officers, managers, HR…) may cover a duty here
      // (e.g. a Field Officer standing in as Security Guard). They are added on
      // the contract role chosen above, and are then paid and billed exactly
      // like the guards on that role.
      const rows = (data ?? []).map((r) => {
        const roleKey = ((r as { role_key?: string | null }).role_key || "").toLowerCase();
        const backOffice = isNonBillableRoleKey(roleKey) || (r as { non_billable?: boolean }).non_billable === true;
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
        backOfficeRole: (r as { backOfficeRole?: string }).backOfficeRole ?? "",
      }));
    },
  });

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

  const mapEmployeeToSlot = async (cand: {
    id: string;
    full_name: string;
    designation_id: string | null;
  }) => {
    if (!mapSlot) return;
    setMapSaving(true);
    try {
      const asReliever = mapAs === "reliever";
      const designationId = mapDesig ?? mapSlot.designationId ?? cand.designation_id ?? null;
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
          (row.variant ?? "0") === selectedVariant,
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
          ? `${cand.full_name} added as reliever (R) — extra duty only`
          : `${cand.full_name} added as regular guard`,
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
      const lines = ((emp as { lines?: UnitLine[] }).lines ?? []) as UnitLine[];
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
  }, [employees, entries, extraRows, contractDesignations, periodStart, periodEnd, allDesigNames, todayStr]);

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
    if (!target) return;
    setMovingKey(line.key);
    try {
      const { error } = await supabase
        .from("attendance_entries")
        .update({ designation_id: target } as never)
        .eq("unit_id", unitId)
        .eq("candidate_id", line.candidateId)
        .eq("designation_id", line.designationId)
        .gte("entry_date", periodStart)
        .lte("entry_date", periodEnd);
      if (error) throw error;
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
          if (taken.has(date) || date > todayStr) return false;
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

  // Importing a past month must never move a guard's current postings/home unit.
  const importChangesPostings = importMayChangePostings(periodEnd, istDateOf());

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
      description: `${mr.emp.full_name} — ${mr.designationName}${v.shift ? ` ${v.shift}h` : ""}${v.reliever ? " (R)" : ""}. Its attendance for ${periodStart} → ${periodEnd} will be deleted.`,
      confirmText: "Delete",
      destructive: true,
    } as never);
    if (!ok) return;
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
      description: `This deletes every attendance entry on this sheet for ${periodStart} → ${periodEnd}. This cannot be undone.`,
      confirmText: "Clear all",
      destructive: true,
    });
    if (!ok) return;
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
      setUncertainCells(new Set());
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
  const [mobileSelectedRows, setMobileSelectedRows] = useState<Set<string>>(new Set());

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
  const [scanStep, setScanStep] = useState<{ index: number; total: number } | null>(null);
  const [processingOcr, setProcessingOcr] = useState(false);
  const [uncertainCells, setUncertainCells] = useState<Set<string>>(new Set());
  const [ocrSummary, setOcrSummary] = useState<string | null>(null);
  // Post-upload accuracy check: always asks the user to verify; lists every
  // spot where the read may not match the uploaded sheet.
  const [verifyReport, setVerifyReport] = useState<{ source: string; issues: { title: string; detail: string }[] } | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  verifyReportRef.current = verifyReport;
  const showVerify = (source: string, issues: { title: string; detail: string }[]) => {
    setVerifyReport({ source, issues });
    setVerifyOpen(true);
  };
  const nameList = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join(", ")} and ${names.length - 8} more` : names.join(", "));
  const nameMismatchIssue = (list: NameCheck[]) => ({
    title: `${list.length} name${list.length === 1 ? "" : "s"} on the sheet don't match the employee ID`,
    detail: `Saved to the employee who owns the ID and marked "!" on the row — check each one: ${nameList(
      list.map((c) => `${c.sheetCode ?? "no ID"} "${c.sheetName ?? ""}" → ${c.systemCode ?? ""} ${c.systemName ?? ""}`.trim()),
    )}.`,
  });
  const [uploadReadyToContinue, setUploadReadyToContinue] = useState(false);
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
  // Sheet sequence (employee IDs in printed order) and the totals printed on it, gathered page by
  // page while a scan is read and kept on the attendance card for Compare (owner 23-Dec).
  const scanCheckRef = useRef<{ order: string[]; total: number; counted: boolean }>({ order: [], total: 0, counted: false });
  const [useCleaned, setUseCleaned] = useState(true);

  // ---- Reading progress (keeps running after the dialog is closed) ----
  const [scanPct, setScanPct] = useState(0);
  const [scanRemaining, setScanRemaining] = useState<number | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scanJobIdRef = useRef<string | null>(null);

  const beginScanProgress = async (kind: "image" | "excel") => {
    const estimate = kind === "excel" ? 10 : readScanEstimateSeconds();
    const startedAt = Date.now();
    setScanPct(2);
    setScanRemaining(estimate);
    const jobId = await startScanJob({
      unitId,
      periodStart,
      periodEnd,
      kind,
      estimateSeconds: estimate,
    });
    scanJobIdRef.current = jobId;
    if (scanTimerRef.current) clearInterval(scanTimerRef.current);
    let beats = 0;
    scanTimerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startedAt) / 1000;
      // Google does not expose token-level progress for image reads. Move only
      // through the reading portion of the bar and switch to an honest
      // "finishing" state if the learned estimate is exceeded; never claim
      // 96% and leave it stuck there for minutes.
      const pct = Math.min(90, 5 + (elapsed / estimate) * 80);
      const remaining = elapsed < estimate ? estimate - elapsed : -1;
      setScanPct(pct);
      setScanRemaining(remaining);
      beats += 1;
      if (jobId && beats % 3 === 0) heartbeatScanJob(jobId, pct, remaining).catch(() => {});
    }, 1000);
    return { startedAt, estimate };
  };

  const endScanProgress = async (
    outcome: { summary?: string; error?: string },
    startedAt: number,
  ) => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    const jobId = scanJobIdRef.current;
    scanJobIdRef.current = null;
    setScanPct(outcome.error ? 0 : 100);
    setScanRemaining(0);
    if (outcome.error) {
      if (jobId) await failScanJob(jobId, outcome.error).catch(() => {});
    } else {
      recordScanDuration((Date.now() - startedAt) / 1000);
      if (jobId) await finishScanJob(jobId, outcome.summary ?? "Sheet read").catch(() => {});
    }
    await queryClient.invalidateQueries({ queryKey: [SCAN_JOBS_QK] });
  };

  useEffect(
    () => () => {
      if (scanTimerRef.current) clearInterval(scanTimerRef.current);
    },
    [],
  );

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
        files = expanded;
        if (!files.length) {
          toast.error("The PDF has no pages to read.");
          setPreparingScan(false);
          return;
        }
      } catch {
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
    setOcrSummary(null);
    setUploadReadyToContinue(false);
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
        .catch(() => toast.error("Could not read the selected photos."))
        .finally(() => setPreparingScan(false));
    } else {
      setUploadKind("excel");
      setUploadPreview(files[0]!.name);
    }
  };

  /** Hide the upload dialog (keeping its state) and open the camera scanner. */
  const openCameraScan = () => {
    skipUploadResetRef.current = true;
    setUploadOpen(false);
    setCameraOpen(true);
  };

  /**
   * Keep what was scanned as this period's attendance card (replacing the old card), so
   * "View attendance" always shows the sheet the muster was filled from. Picked files are kept as
   * they are; camera captures are kept as the cleaned scan pages.
   */
  const keepScanAsCard = async (opts?: { quiet?: boolean }) => {
    try {
      let files = scanSourceRef.current;
      if (!files.length && uploadImages.length) {
        files = await Promise.all(
          uploadImages.map(async (p, i) => {
            const blob = await (await fetch(useCleaned ? p.dataUrl : p.originalDataUrl)).blob();
            const ext = blob.type === "image/png" ? "png" : "jpg";
            return new File([blob], `${unit?.code ?? "attendance"} scan ${i + 1}.${ext}`, {
              type: blob.type || "image/jpeg",
            });
          }),
        );
      }
      if (!files.length) return false;
      const check = scanCheckRef.current;
      await replaceAttendanceCard({
        checkSummary: check.order.length
          ? { order: check.order, people: check.order.length, sheet_total: check.counted ? roundDutyDays(check.total) : null }
          : null,
        unitId,
        periodStart,
        periodEnd,
        files,
        label: `Scanned ${new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}`,
      });
      await queryClient.invalidateQueries({
        queryKey: attendanceCardQueryKey(unitId, periodStart, periodEnd),
      });
      if (!opts?.quiet) toast.success("Sheet saved as the attendance card");
      return true;
    } catch (e) {
      toast.warning(
        `The scanned sheet could not be saved as the attendance card: ${errorText(e, "try again")}`,
      );
      return false;
    }
  };

  /** Accept pages captured with the live camera scanner. */
  const onCameraCapture = (
    captured: Array<{ name: string; dataUrl: string; scan: ScanResult }>,
  ) => {
    if (!captured.length) return;
    scanSourceRef.current = [];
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
    setOcrSummary(null);
    setUploadReadyToContinue(false);
    setUploadOpen(true);
    // Start reading straight away — the person already confirmed the scan.
    autoReadRef.current = true;
  };

  /** Read every selected photo one after another into this muster. */
  const processAttendanceImages = async () => {
    const pages: Array<{ name: string; dataUrl: string; fallback?: string }> = uploadImages.length
      ? uploadImages.map((p) => ({
          name: p.name,
          dataUrl: useCleaned ? p.dataUrl : p.originalDataUrl,
          // The automatic crop can cut a tilted or glary photo down to a strip — if the
          // cleaned page reads nothing, read the original photo before giving up.
          fallback: useCleaned && p.originalDataUrl !== p.dataUrl ? p.originalDataUrl : undefined,
        }))
      : uploadPreview
        ? [{ name: uploadFile?.name ?? "sheet", dataUrl: uploadPreview }]
        : [];
    if (!pages.length) {
      toast.error("Choose an image first");
      return;
    }
    const summaries: string[] = [];
    scanCheckRef.current = { order: [], total: 0, counted: false };
    try {
      for (let i = 0; i < pages.length; i++) {
        setScanStep({ index: i + 1, total: pages.length });
        let summary = await processAttendanceImage(pages[i]!.dataUrl);
        if (pages[i]!.fallback && summary && /^0 cells\b/.test(summary)) {
          toast.info("Nothing read from the cleaned scan — reading the original photo");
          summary = await processAttendanceImage(pages[i]!.fallback);
        }
        // A failed page is terminal. Continuing would repeat an account or
        // quota error for every remaining photo and could partially import a
        // multi-page muster.
        if (!summary) break;
        summaries.push(pages.length > 1 ? `${pages[i]!.name}: ${summary}` : summary);
      }
    } finally {
      setScanStep(null);
    }
    if (summaries.length > 1) setOcrSummary(summaries.join(" — "));
  };

  /**
   * Reads a sheet WITHOUT needing anyone mapped to the unit first. Names,
   * employee IDs and designations are read straight off the sheet, each person
   * is matched (or created) and mapped to this unit, then attendance is saved.
   */
  const importSheetPeopleWithoutRoster = async (
    sheetImage: string,
    onlyNames?: string[],
  ): Promise<{ cells: number; created: number; mapped: number; people: number; unmatched: string[]; flagged: number; nameMismatches: NameCheck[] }> => {
    const canonicalCode = new Map<string, string>();
    for (const c of codes) canonicalCode.set(c.code.toUpperCase(), c.code);
    const validDates = new Set(periodCells.map((c) => c.date));
    const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const wanted = (onlyNames ?? []).map(normalize).filter(Boolean);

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

    const { data: authUser } = await supabase.auth.getUser();
    const createdBy = authUser.user?.id ?? null;
    let cells = 0;
    let created = 0;
    let mapped = 0;
    let people = 0;
    const unmatched: string[] = [];
    const written: ImportedCell[] = [];
    const coveredDates = new Map<string, Set<string>>();
    const unclearKeys = new Set<string>();

    type SheetItem = {
      emp: (typeof result.employees)[number];
      rows: Array<{ entry_date: string; code: string; ot_hours: number }>;
      designationId: string | null;
      reasons: string[];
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
        contractId: contractInfo?.contractId ?? null,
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

    await removeEntriesReplacedByImport({ unitId, periodStart, periodEnd, written, coveredDates });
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
    if (unclearKeys.size)
      setUncertainCells((prev) => {
        const next = new Set(prev);
        for (const k of unclearKeys) next.add(k);
        return next;
      });
    const flagged = new Set(Array.from(unclearKeys, (k) => k.split("|").slice(0, 2).join("|") + "|" + k.split("|").pop())).size;
    return { cells, created, mapped, people, unmatched, flagged, nameMismatches };
  };

  const processAttendanceImage = async (imageDataUrl?: string): Promise<string | null> => {
    const sheetImage = imageDataUrl ?? uploadPreview;
    if (!sheetImage) {
      toast.error("Choose an image first");
      return null;
    }
    if (!editable) {
      toast.error("Sheet is locked");
      return null;
    }
    if (!codes.length) {
      toast.error("No attendance codes configured");
      return null;
    }
    setProcessingOcr(true);
    setOcrSummary(null);
    setUploadReadyToContinue(false);
    const { startedAt } = await beginScanProgress("image");
    try {
      // Build the set of allowed (candidate × designation) pairs. The roster
      // sent to OCR includes EVERY designation on this unit's active contract
      // for each candidate, not just the row blocks currently on the muster —
      // so OCR can place a guard's OT under "Office Assistant" even if the FO
      // never manually added that row block yet. New pairs picked up from the
      // sheet are auto-created on apply. Out-of-contract designations are
      // blocked with a warning toast.
      const pairByKey = new Map<string, (typeof musterRows)[number]>();
      const candidatePairs = new Map<string, Array<(typeof musterRows)[number]>>();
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
        if (!auto.people) {
          throw new Error("No employee rows were detected on that sheet");
        }
        const autoSummary = `${auto.cells} cell${auto.cells === 1 ? "" : "s"} auto-filled for ${auto.people} ${auto.people === 1 ? "person" : "people"}${auto.mapped ? ` · mapped ${auto.mapped} to this unit` : ""}${auto.created ? ` · created ${auto.created} new employee${auto.created === 1 ? "" : "s"}` : ""}${auto.flagged ? ` · ${auto.flagged} flagged for review (the sheet's P total says more days were worked)` : ""}${auto.nameMismatches.length ? ` · ${auto.nameMismatches.length} name${auto.nameMismatches.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}`;
        setOcrSummary(autoSummary);
        setUploadReadyToContinue(true);
        void keepScanAsCard({ quiet: true });
        toast.success(autoSummary);
        showVerify("photo", [
          ...(auto.nameMismatches.length ? [nameMismatchIssue(auto.nameMismatches)] : []),
          ...(auto.created ? [{ title: `${auto.created} new employee${auto.created === 1 ? "" : "s"} created`, detail: "People on the sheet who were not in the system were added. Confirm the names and IDs." }] : []),
          ...(auto.unmatched.length ? [{ title: `${auto.unmatched.length} row${auto.unmatched.length === 1 ? "" : "s"} not saved`, detail: `These rows matched no single employee and were left unchanged: ${nameList(auto.unmatched)}.` }] : []),
          { title: "Nobody on the sheet matched this site's roster", detail: "Check that this sheet belongs to this client and site before submitting." },
        ]);
        await endScanProgress({ summary: autoSummary }, startedAt);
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
            if (woAsPresent) pDays += 1;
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
        const actual = computeImportedSummary(rows);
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
        if (!auto.people) {
          throw new Error(
            "No employee rows could be read from that sheet. Retake the photo in better light and try again.",
          );
        }
        const autoSummary = `${auto.cells} cell${auto.cells === 1 ? "" : "s"} auto-filled for ${auto.people} ${auto.people === 1 ? "person" : "people"}${auto.mapped ? ` · mapped ${auto.mapped} to this unit` : ""}${auto.created ? ` · created ${auto.created} new employee${auto.created === 1 ? "" : "s"}` : ""}${auto.flagged ? ` · ${auto.flagged} flagged for review (the sheet's P total says more days were worked)` : ""}${auto.nameMismatches.length ? ` · ${auto.nameMismatches.length} name${auto.nameMismatches.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}`;
        await queryClient.invalidateQueries({ queryKey: entriesQK });
        await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });
        setOcrSummary(autoSummary);
        setUploadReadyToContinue(true);
        void keepScanAsCard({ quiet: true });
        toast.success(autoSummary);
        showVerify("photo", [
          ...(auto.nameMismatches.length ? [nameMismatchIssue(auto.nameMismatches)] : []),
          ...(auto.created ? [{ title: `${auto.created} new employee${auto.created === 1 ? "" : "s"} created`, detail: "People on the sheet who were not in the system were added. Confirm the names and IDs." }] : []),
          ...(auto.unmatched.length ? [{ title: `${auto.unmatched.length} row${auto.unmatched.length === 1 ? "" : "s"} not saved`, detail: `These rows matched no single employee and were left unchanged: ${nameList(auto.unmatched)}.` }] : []),
          { title: "Nobody on the sheet matched this site's roster", detail: "Check that this sheet belongs to this client and site before submitting." },
        ]);
        await endScanProgress({ summary: autoSummary }, startedAt);
        logActivity({
          module: "Attendance",
          action: "Upload attendance image (OCR, auto-mapped)",
          details: { ...auto, unit_id: unitId },
        }).catch(() => {});
        return autoSummary;
      }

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

      const ocrWritten: ImportedCell[] = [];
      const ocrCovered = new Map<string, Set<string>>();
      await Promise.all(
        Array.from(byPair.entries()).map(async ([pk, rows]) => {
          const mr = pairByKey.get(pk)!;
          addCoveredDates(ocrCovered, mr.candidateId, rows.map((r) => r.entry_date));
          await upsertEntries(
            mr.candidateId,
            mr.designationId,
            rowsForAttendanceRole(
              rows.map((r) => ({ entry_date: r.entry_date, code: r.code, ot_hours: r.ot_hours })),
              mappingByPair.get(pk)?.isReliever ?? false,
            ),
            { reliever: mappingByPair.get(pk)?.isReliever ?? false, written: ocrWritten },
          );
        }),
      );
      await removeEntriesReplacedByImport({
        unitId,
        periodStart,
        periodEnd,
        written: ocrWritten,
        coveredDates: ocrCovered,
      });
      await queryClient.invalidateQueries({ queryKey: entriesQK });
      await queryClient.invalidateQueries({ queryKey: ["attendance-roster-v5", unitId] });

      setUncertainCells((prev) => {
        const next = new Set(prev);
        for (const k of uncertainNext) next.add(k);
        return next;
      });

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
      let auto: { cells: number; created: number; mapped: number; people: number; unmatched: string[]; flagged: number; nameMismatches: NameCheck[] } = {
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
      const stillUnmatched = Math.max(0, result.unmatched_names.length - auto.people);
      const nameMismatchAll = [...musterNameMismatches, ...auto.nameMismatches];
      const summary = `${confidentCount + auto.cells} cell${confidentCount + auto.cells === 1 ? "" : "s"} auto-filled · ${uncertainCount + auto.flagged} flagged for review${nameMismatchAll.length ? ` · ${nameMismatchAll.length} name${nameMismatchAll.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}${totalsMismatchPairs.size ? ` · ${totalsMismatchPairs.size} row${totalsMismatchPairs.size === 1 ? "" : "s"} marked for totals review` : ""}${auto.mapped ? ` · mapped ${auto.mapped} employee${auto.mapped === 1 ? "" : "s"} to this unit` : ""}${auto.created ? ` · created ${auto.created} new employee${auto.created === 1 ? "" : "s"}` : ""}${stillUnmatched ? ` · ${stillUnmatched} unmatched row${stillUnmatched === 1 ? "" : "s"}` : ""}`;
      {
        const chk = scanCheckRef.current;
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
      setOcrSummary(summary);
      setUploadReadyToContinue(true);
      void keepScanAsCard({ quiet: true });
      toast.success(summary);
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
        if (result.notes?.trim()) issues.push({ title: "Reader note", detail: result.notes.trim() });
        showVerify("photo", issues);
      }
      await endScanProgress({ summary }, startedAt);
      logActivity({
        module: "Attendance",
        action: "Upload attendance image (OCR)",
        details: { confidentCount, uncertainCount, unit_id: unitId },
      }).catch(() => {});
      return summary;
    } catch (e) {
      // Never swallow a database / trigger error behind a bare "OCR failed":
      // those arrive as plain objects (PostgrestError), not Error instances.
      const message = networkErrorMessage(e, "Could not read this sheet. Please try again.");
      toast.error(message);
      await endScanProgress({ error: message }, startedAt);
      return null;
    } finally {
      setProcessingOcr(false);
    }
  };

  const processAttendanceExcel = async () => {
    if (!uploadFile) {
      toast.error("Choose a file first");
      return;
    }
    if (!editable) {
      toast.error("Sheet is locked");
      return;
    }
    if (!codes.length) {
      toast.error("No attendance codes configured");
      return;
    }
    setProcessingOcr(true);
    setOcrSummary(null);
    setUploadReadyToContinue(false);
    const { startedAt } = await beginScanProgress("excel");
    try {
      const buf = await uploadFile.arrayBuffer();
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
          const y = v.getFullYear();
          const m = String(v.getMonth() + 1).padStart(2, "0");
          const d = String(v.getDate()).padStart(2, "0");
          const iso = `${y}-${m}-${d}`;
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

      const primaryByCandidate = new Map<string, (typeof musterRows)[number]>();
      for (const mr of musterRows) {
        if (mr.isPrimary && !primaryByCandidate.has(mr.candidateId)) {
          primaryByCandidate.set(mr.candidateId, mr);
        }
      }
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      // Exact (case/space/punctuation-insensitive) matching only. Two people with
      // the same name or code are ambiguous — never collapse them or take the first.
      type MusterRow = (typeof musterRows)[number];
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
          mr: (typeof musterRows)[number];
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
      let autoCreated = 0;
      let autoMapped = 0;
      if (parseFailures.length) {
        showVerify("file", [
          {
            title: `${parseFailures.length} row${parseFailures.length === 1 ? "" : "s"} with unreadable cells`,
            detail: `Nothing was imported. Fix these cells (day: value) and upload again — ${parseFailures.slice(0, 20).join("; ")}${parseFailures.length > 20 ? `; and ${parseFailures.length - 20} more` : ""}.`,
          },
        ]);
        throw new Error(
          `${parseFailures.length} row${parseFailures.length === 1 ? " has" : "s have"} cells that could not be read. Existing attendance was not changed.`,
        );
      }
      if (pendingPeople.length) {
        const { data: authUser } = await supabase.auth.getUser();
        const createdBy = authUser.user?.id ?? null;
        // Resolve 4 at a time; rows sharing a code/name (the same person listed
        // twice) stay in one lane, in sheet order. Results are applied below in
        // sheet order exactly as the one-by-one loop did.
        const outcomes: Array<{ reasons: string[]; resolved?: Awaited<ReturnType<typeof resolveSheetPersonForUnit>>; failed?: boolean }> =
          pendingPeople.map(() => ({ reasons: [] }));
        await runInLanes(sharedTokenLanes(pendingPeople.map((p) => p.tokens)), 4, async (i) => {
          const person = pendingPeople[i]!;
          const out = outcomes[i]!;
          try {
            out.resolved = await resolveSheetPersonForUnit({
              unitId,
              contractId: contractInfo?.contractId ?? null,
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
                sheetName: person.tokens.find((t) => /[a-z]{3,}/i.test(t) && !/\d/.test(t)) ?? null,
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
      const clearedStale = await removeEntriesReplacedByImport({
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
      const summary = `${filled} cell${filled === 1 ? "" : "s"} imported from ${uploadFile.name}${excelNameMismatches.length ? ` · ${excelNameMismatches.length} name${excelNameMismatches.length === 1 ? "" : "s"} not matching the sheet (marked !)` : ""}${autoMapped ? ` · mapped ${autoMapped} employee${autoMapped === 1 ? "" : "s"} to this unit` : ""}${autoCreated ? ` · created ${autoCreated} new employee${autoCreated === 1 ? "" : "s"}` : ""}${clearedStale ? ` · cleared ${clearedStale} stale entr${clearedStale === 1 ? "y" : "ies"}` : ""}${secondaryDesigRowCount ? ` · ${secondaryDesigRowCount} row${secondaryDesigRowCount === 1 ? "" : "s"} on secondary designation` : ""}${unmatchedNames.length ? ` · ${unmatchedNames.length} unmatched row${unmatchedNames.length === 1 ? "" : "s"}` : ""}${designationsNotOnContract.size ? ` · ${designationsNotOnContract.size} designation${designationsNotOnContract.size === 1 ? "" : "s"} not on contract` : ""}`;
      setOcrSummary(summary);
      setUploadReadyToContinue(true);
      void keepScanAsCard({ quiet: true });
      toast.success(summary);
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
        showVerify("file", issues);
      }
      await endScanProgress({ summary }, startedAt);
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
    } catch (e) {
      // Database errors arrive as plain objects — show their real message.
      const message = networkErrorMessage(e, "Excel import failed");
      toast.error(message);
      await endScanProgress({ error: message }, startedAt);
    } finally {
      setProcessingOcr(false);
    }
  };

  const processUpload = () => {
    if (uploadReadyToContinue) {
      setUploadOpen(false);
      return;
    }
    if (uploadKind === "excel") return processAttendanceExcel();
    return processAttendanceImages();
  };

  // Photos captured with the camera scanner start reading on their own, so the
  // progress bar appears immediately after "Use this scan".
  useEffect(() => {
    if (!autoReadRef.current) return;
    if (!uploadOpen || processingOcr || preparingScan || !uploadImages.length) return;
    autoReadRef.current = false;
    void processAttendanceImages();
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

  const applyCodeToCells = async (
    cells: string[],
    code: string,
    preserveMobileSelection = false,
  ) => {
    const grouped = groupCells(cells);
    if (grouped.size === 0) return;
    const touched: string[] = [];
    try {
      let blocked = 0;
      // Every line's cells are prepared first and saved in ONE upsert.
      const writes: PreparedEntryWrite[] = [];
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
          ot_hours: entryMap.get(`${row.key}|${d}`)?.ot_hours ?? 0,
        }));
        const write = prepareEntryWrite(row.candidateId, row.designationId, rows, {
          variant: row.variant,
        });
        if (write) {
          writes.push(write);
          touched.push(row.candidateId);
        }
      }
      const { count: applied, saved } = await saveEntryWrites(writes);
      if (blocked > 0) {
        toast.error("Reliever lines are Extra Duty only — mark ED hours on the ED row instead");
      }

      await applySavedEntries(saved, touched);
      setPickerOpen(false);
      setSelectedCells(new Set());
      if (!preserveMobileSelection) setMobileSelectedRows(new Set());
      setSelAnchor(null);
      if (applied > 0) {
        toast.success(`Applied ${code || "Clear"} to ${applied} cell${applied > 1 ? "s" : ""}`);
      }
    } catch (e) {
      // The write may still have reached the database (e.g. a read-back
      // mismatch): show what is actually saved for these people.
      refreshEntriesForCandidates(touched);
      toast.error(saveErrorMessage(e));
    }
  };

  const applyCodeToSelection = async (code: string) => applyCodeToCells(pickerCells, code);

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

  // `hours` is ED in clock hours (0.5 – 16). It is stored as ED *days*,
  // converted with each row's contractual shift length (8h or 12h).
  // Keep 4 decimals so 1h on an 8h shift (0.125 d) round-trips back to exactly 1h.
  const applyOtToSelection = async (hours: number) => {
    const grouped = groupCells(otPickerCells);
    if (grouped.size === 0) return;
    const touched: string[] = [];
    try {
      let count = 0;
      // Every line's cells are prepared first and saved in ONE upsert.
      const writes: PreparedEntryWrite[] = [];
      for (const [rowKey, dates] of grouped) {
        const row = findRow(rowKey);
        if (!row) continue;
        const shift = rowShiftHours(row.key);
        const otDays = roundDutyDays(hours / shift);

        const rows = dates.map((d) => ({
          entry_date: d,
          code: entryMap.get(`${row.key}|${d}`)?.code ?? "",
          ot_hours: otDays,
        }));
        const write = prepareEntryWrite(row.candidateId, row.designationId, rows, { variant: row.variant });
        if (write) {
          writes.push(write);
          touched.push(row.candidateId);
        }
        count += dates.length;
      }
      const { saved } = await saveEntryWrites(writes);
      await applySavedEntries(saved, touched);
      setOtPickerOpen(false);
      setOtSelectedCells(new Set());
      setOtSelAnchor(null);
      toast.success(
        hours > 0
          ? `Set ${formatEdDuration(hours)} ED on ${count} cell${count > 1 ? "s" : ""}`
          : `Cleared ED on ${count} cell${count > 1 ? "s" : ""}`,
      );
    } catch (e) {
      refreshEntriesForCandidates(touched);
      toast.error(saveErrorMessage(e));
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
  }, [contractDesignations, entries, periodCells, codeMap]);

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
  }, [contractDesignations, entries, periodCells, codeMap]);

  const computeTotalsForRow = (rk: string, edOnlyLine = false, joiningDate?: string | null) => {
    const candidateId = rk.split("|")[0];
    const lineEntries: AttendanceEntryLike[] = [];
    let woDays = 0;
    for (const cell of periodCells) {
      const e = entryMap.get(`${rk}|${cell.date}`);
      if (!e) continue;
      lineEntries.push({ candidate_id: candidateId, entry_date: cell.date, code: e.code, ot_hours: e.ot_hours } as AttendanceEntryLike);
      const c = codeMap.get(e.code);
      if (c && (e.code === "WO" || e.code === "W")) {
        woDays += c.day_value == null || Number.isNaN(Number(c.day_value)) ? 1 : Number(c.day_value) || 1;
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
      woAsPresent,
    );
    // The shared total counts paid weekly offs inside Present; the sheet shows them in their own WO column.
    const basePDays = woAsPresent ? Math.round((t.pDays - woDays) * 100) / 100 : t.pDays;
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
    return { pDays, woDays, otHours: otDays, otDays, phDays: t.phDays, tDays, sundayCredit: credit, notCounted };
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
          edDays: t.otDays,
          phDays: t.phDays,
          total: t.tDays,
        };
      });
    return { dates, rows };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musterRows, periodCells, entryMap, phExcluded]);

  // Compare view edits (owner 23-Dec): the same saves as the main sheet, one cell at a time.
  const compareEditable = editable && !invoiceLock;
  const compareSetCode = async (rowKey: string, date: string, code: string) => {
    await applyCodeToCells([`${rowKey}|${date}`], code, true);
  };
  const compareSetEd = async (rowKey: string, date: string, edDays: number) => {
    const row = findRow(rowKey);
    if (!row) return;
    const touched = [row.candidateId];
    try {
      const write = prepareEntryWrite(
        row.candidateId,
        row.designationId,
        [{ entry_date: date, code: entryMap.get(`${row.key}|${date}`)?.code ?? "", ot_hours: roundDutyDays(edDays) }],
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

  const handleExportAttendance = () => {
    const rows: Array<Record<string, unknown>> = [];
    let sl = 0;
    for (const mr of musterRows) {
      if (mr.vacant) continue;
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
      const att: Record<string, unknown> = { ...base, row: "Attendance" };
      const ed: Record<string, unknown> = { ...base, sl: "", row: "ED hrs" };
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
              : !isFuture && !beforeDoj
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
      toast.error("No employees on this sheet to export");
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
    const filename = `Attendance_${code}_${MONTH_NAMES[monthIdx]}_${year}`;
    // One Export button: the chooser offers attendance + proof PDF, attendance-only PDF, Excel and Print.
    requestExport({
      filename,
      rows,
      columns,
      labels: {
        xlsx: { title: "Excel (XLS)", desc: "Filled attendance as a spreadsheet" },
        pdf: { title: "PDF — attendance only", desc: "Filled attendance, without the proof sheet" },
      },
      extraOptions: [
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
              payload: { filename, rows, columns },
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
            window.setTimeout(() => window.print(), 300);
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

  // Stable handlers for the memoised mobile grid rows (state setters only).
  const mobileRowHandlers = useMemo<MobileRowHandlers>(
    () => ({
      toggleSelect: (key, checked) =>
        setMobileSelectedRows((current) => {
          const next = new Set(current);
          const add = checked ?? !next.has(key);
          if (add) next.add(key);
          else next.delete(key);
          return next;
        }),
      pickCode: (key, date) => {
        setMobileDate(date);
        setPickerCells([`${key}|${date}`]);
        setPickerOpen(true);
      },
      pickOt: (key, date) => {
        setMobileDate(date);
        setOtPickerCells([`${key}|${date}`]);
        setOtPickerOpen(true);
      },
    }),
    [],
  );

  // Phones / the app (owner 16-Dec): the floating button scans the paper sheet with the camera.
  const mobileApp = useMobileApp();
  // Same rule as the "No active contract" screen below: nothing to scan into there.
  const noContract = !contractInfoLoading && Boolean(contractInfo) && !contractInfo?.contractId && (unit as { is_billable?: boolean | null } | null)?.is_billable !== false;
  useExplicitFab(
    { label: "Scan attendance", icon: Camera, onClick: () => openCameraScan(), disabled: !editable || !canUpload },
    mobileApp && editable && canUpload && !noContract && !contractInfoLoading,
  );
  // ?scan=1 (phone quick action "Scan attendance") opens the scan choices once the sheet can take it.
  const scanOpenedRef = useRef(false);
  useEffect(() => {
    // Wait for the real sheet status (it reads "draft" while loading) and the invoice lock.
    if (!search.scan || scanOpenedRef.current || noContract || contractInfoLoading || !sheetLoaded || invoiceLock === undefined || invoiceLock || !editable || !canUpload) return;
    scanOpenedRef.current = true;
    setUploadOpen(true);
  }, [search.scan, noContract, contractInfoLoading, sheetLoaded, invoiceLock, editable, canUpload]);

  // Attendance requires an active contract for the viewed period. Without one
  // there is nothing to bill or pay against, so the register stays hidden.
  if (!contractInfoLoading && contractInfo && !contractInfo.contractId && (unit as { is_billable?: boolean | null } | null)?.is_billable !== false) {
    return (
      <div className="space-y-3 px-0 py-2 sm:space-y-4 sm:px-6 sm:py-6">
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
                <div className="flex justify-end gap-2 pt-2">
                  {!!verifyReport?.issues.length && (
                    <Button variant="outline" onClick={() => { setVerifyReport({ ...verifyReport, issues: [] }); setVerifyOpen(false); toast.success("Marked as verified"); }}>
                      I've re-checked
                    </Button>
                  )}
                  <Button onClick={() => setVerifyOpen(false)}>Review & edit</Button>
                </div>
              </DialogContent>
            </Dialog>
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
        <div className="sticky top-2 z-20 hidden items-center justify-between gap-3 rounded-md border border-amber-500/50 bg-amber-50 px-3 py-2 text-sm shadow-sm sm:flex print:hidden">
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
                  title={woAsPresent ? "Week Off — counted as Present days" : "Week Off — not counted (contract setting off)"}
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
                  title={woAsPresent ? "Total paid days = P + WO + ED + PH" : "Total paid days = P + ED + PH"}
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
                  <td colSpan={9 + dayCount} className="p-4 text-slate-500">
                    Loading roster…
                  </td>
                </tr>
              ) : rosterError ? (
                <tr>
                  <td colSpan={9 + dayCount} className="p-6 text-red-600">
                    Failed to load mapped employees for this unit.
                  </td>
                </tr>
              ) : musterRows.length === 0 ? (
                <tr>
                  <td colSpan={9 + dayCount} className="p-6 text-slate-500">
                    No active security guards are mapped to this unit.
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={9 + dayCount} className="p-6 text-slate-500">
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
                    <tr key={mr.key + "-att"} className={cn(offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) ? "bg-red-50 dark:bg-red-500/10" : nameMismatchByCandidate.has(mr.candidateId) ? "bg-amber-50 dark:bg-amber-500/10" : backOfficeBilledIds.has(mr.candidateId) && "bg-sky-50 dark:bg-sky-500/10")}>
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
                                candidateId={mr.candidateId}
                                unitId={unitId}
                                month={pinMonth}
                                fullName={mr.emp.full_name || "—"}
                              >
                                <span>{mr.emp.full_name || "—"}</span>
                              </EmployeeSitesPopover>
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
                                    <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-semibold text-primary">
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
                                  setMapAs(v.reliever ? "reliever" : "regular");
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
                                title="Delete this line and its attendance for this period"
                                onClick={() => void deleteMusterLine(mr)}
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
                          <button
                            type="button"
                            className="mr-1 inline-flex items-center rounded-full p-0.5 align-middle text-red-700 hover:bg-red-200"
                            title={`"${mr.designationName}" is not on this site's contract (contract designations: ${contractDesignations.map((d) => d.designationName).join(", ")}). Add this designation to the contract, or switch this person to a contract designation. The sheet can't be submitted until then. Click for details.`}
                            aria-label="Designation not on contract - details"
                            onClick={() =>
                              setOffContractMsg(
                                `"${mr.designationName}" is not on this site's contract — the contract only has: ${contractDesignations.map((d) => d.designationName).join(", ")}. Attendance on this line would bill 0, so the sheet can't be submitted or approved. Either add "${mr.designationName}" with its rate to the contract first, or switch this person to one of the contract designations (use "Move" in the red box above the sheet).`,
                              )
                            }
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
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
                        {mr.emp.doj ? new Date(mr.emp.doj).toLocaleDateString("en-GB") : "—"}
                      </td>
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
                                : !isFuture && !beforeDoj
                                  ? "A"
                                  : "";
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
                              {displayCode}
                            </div>
                          </td>
                        );
                      })}

                      <td className={cn(cellBase, "p-1 font-semibold")} rowSpan={2}>
                        {totals.pDays}
                      </td>
                      <td
                        className={cn(cellBase, "p-1 font-semibold", !woAsPresent && "opacity-50")}
                        rowSpan={2}
                        title={woAsPresent ? "Week Off counted as Present (contract setting)" : "Week Off not paid for this contract"}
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
                          <span
                            data-rule-note
                            className="ml-1 inline-flex cursor-help align-middle text-amber-600 dark:text-amber-300"
                            title={(ruleNotesByRow.get(mr.key) ?? []).join("\n")}
                            aria-label={(ruleNotesByRow.get(mr.key) ?? []).join(" ")}
                          >
                            <CircleAlert className="h-3.5 w-3.5" />
                          </span>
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
                    <tr key={mr.key + "-ot"} className={cn(nameMismatchByCandidate.has(mr.candidateId) && !offContractKeys.has(`${mr.candidateId}|${mr.designationId ?? ""}`) && "bg-amber-50 dark:bg-amber-500/10")}>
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
                      <td className="border border-slate-400 p-1 text-right" colSpan={5 + dayCount}>
                        Grand Total
                      </td>
                      <td className="border border-slate-400 p-1">{r2(grand.pDays)}</td>
                      <td className={cn("border border-slate-400 p-1", !woAsPresent && "opacity-50")}>{r2(grand.woDays)}</td>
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
                  <td className="border border-slate-400 p-1 text-right" colSpan={5}>Day total (P + ED)</td>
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
        <div data-compare-grid className="min-w-max bg-white p-1 text-slate-900">
          {renderMusterTable(keys.flatMap((k) => byKey.get(k) ?? []), compareEditable, true)}
        </div>
      </>
    );
  };

  return (
    <div className="space-y-3 px-0 py-2 sm:space-y-4 sm:px-6 sm:py-6">
      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 8mm; }
          body * { visibility: hidden !important; }
          #form-xvi-print, #form-xvi-print * { visibility: visible !important; }
          #form-xvi-print {
            position: absolute !important;
            left: 0; top: 0;
            width: 100% !important;
            padding: 0 !important;
            margin: 0 !important;
            box-shadow: none !important;
            border: 0 !important;
          }
        }
      `}</style>
      <PeriodStepBar unitId={unitId} start={periodStart} end={periodEnd} current="attendance" />
      <div className="mobile-glass-surface rounded-xl border border-border/60 bg-card/80 p-2.5 shadow-sm sm:rounded-2xl sm:p-4 print:hidden">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 sm:flex sm:flex-wrap sm:justify-between">
          <Link
            to="/admin/attendance"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" /> Back
          </Link>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 sm:flex sm:gap-2">
            <Select value={String(monthIdx)} onValueChange={(v) => setMonthIdx(Number(v))}>
              <SelectTrigger className="h-10 min-w-0 w-full rounded-xl text-sm sm:w-[110px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTH_NAMES.map((m, i) => {
                  if (contractStartDate) {
                    const [sy, sm] = contractStartDate.split("-").map(Number);
                    if (year < sy || (year === sy && i < sm - 1)) return null;
                  }
                  if (
                    year > now.getFullYear() ||
                    (year === now.getFullYear() && i > now.getMonth())
                  )
                    return null;
                  return (
                    <SelectItem key={m} value={String(i)}>
                      {m}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger className="h-10 w-[92px] shrink-0 whitespace-nowrap rounded-xl text-sm sm:w-[86px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[year - 2, year - 1, year, year + 1].map((y) => {
                  if (contractStartDate) {
                    const sy = Number(contractStartDate.split("-")[0]);
                    if (y < sy) return null;
                  }
                  if (y > now.getFullYear()) return null;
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

        <div className="mt-2 min-w-0 truncate px-1 text-sm font-medium text-foreground sm:hidden">
          {unit?.name || unit?.code || "Attendance"}
          {unit?.customer_name ? (
            <span className="text-muted-foreground"> · {unit.customer_name}</span>
          ) : null}
        </div>
        <div className="mt-2 grid grid-cols-6 items-center gap-2 sm:mt-3 sm:grid-cols-[minmax(0,1fr)] sm:[grid-auto-columns:auto] sm:grid-flow-col">
          <Button
            onClick={() => {
              setUploadOpen(true);
            }}
            disabled={!editable || !canUpload}
            title={!canUpload ? "You do not have permission to upload attendance" : editable ? "Scan or upload the attendance sheet — it fills the muster and is kept as the attendance card" : "Sheet locked"}
            className={cn("col-span-6 h-10 min-w-0 rounded-full px-3 text-sm shadow-sm sm:col-span-1 sm:rounded-xl", mobileApp && editable && canUpload && "max-sm:hidden")}
          >
            <ScanLine className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate">Scan attendance</span>
          </Button>
          <Button
            variant={phEnabled ? "default" : "outline"}
            disabled={!canMark || phToggle.isPending}
            title={phEnabled ? "Public holiday credit is ON for this client — tap to turn off" : "Public holiday credit is OFF for this client — tap to turn on"}
            onClick={() => phToggle.mutate(!phEnabled)}
            className="col-span-3 h-10 min-w-0 rounded-full px-3 text-sm shadow-sm sm:col-span-1"
          >
            <span className="truncate">PH: {phEnabled ? "On" : "Off"}</span>
          </Button>
          <Button
            variant="outline"
            disabled={!canMark || !phEnabled}
            title="Turn public holiday credit off or on for individual employees"
            onClick={() => setPhEmpOpen(true)}
            className="col-span-3 h-10 min-w-0 rounded-full px-3 text-sm shadow-sm sm:col-span-1"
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
            className="col-span-3 h-10 min-w-0 shrink-0 rounded-full sm:col-span-1 sm:rounded-xl"
          >
            <Plus className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate">Add employee</span>
          </Button>
          <Button
            variant="outline"
            onClick={handleExportAttendance}
            disabled={isLoading || musterRows.length === 0}
            title="Export or print — PDF with the proof sheet, PDF, Excel or Print"
            className={cn("h-10 min-w-0 shrink-0 rounded-full sm:col-span-1 sm:rounded-xl", editable ? "col-span-2" : "col-span-3")}
          >
            <Download className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate">Export</span>
          </Button>
          {/* A locked sheet shows no delete control at all (owner 16-Dec: no dead buttons). */}
          {editable && <Button
            variant="outline"
            size="icon"
            onClick={handleClearAll}
            disabled={!editable || clearingAll}
            title={editable ? "Delete every attendance entry on this sheet" : "Sheet locked"}
            style={{ ["--row-action" as string]: "var(--destructive)" }}
            className="col-span-1 h-10 w-full shrink-0 rounded-full text-destructive hover:text-destructive sm:w-10 sm:rounded-xl"
          >
            {clearingAll ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
          </Button>}
        </div>
      </div>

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
            setOcrSummary(null);
            setUploadReadyToContinue(false);
            setScanStep(null);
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
            {!uploadFile ? (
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
                      onChange={(e) => setUseCleaned(e.target.checked)}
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
                  <span className="flex items-center gap-3">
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
                  </span>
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
                <div className="flex items-center justify-end text-xs">
                  <button
                    type="button"
                    className="text-primary hover:underline"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    Choose a different file
                  </button>
                </div>
              </div>
            )}
            {processingOcr && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {scanStep && scanStep.total > 1
                      ? `Reading photo ${scanStep.index} of ${scanStep.total} · ${Math.round(scanPct)}%`
                      : `Reading ${Math.round(scanPct)}%`}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatRemaining(scanRemaining)}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-700"
                    style={{ width: `${Math.max(2, Math.min(100, scanPct))}%` }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  You can close this window — reading continues and the progress shows on the
                  attendance list.
                </p>
              </div>
            )}
            {ocrSummary && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {ocrSummary}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Codes: {codes.map((c) => c.code).join(", ") || "—"} · {periodStart} → {periodEnd}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setUploadOpen(false)}>
              Close
            </Button>
            {uploadFile && !uploadReadyToContinue && !processingOcr && !preparingScan ? (
              <Button
                type="button"
                variant="outline"
                title="Keep this file as the attendance card without filling the muster"
                onClick={async () => {
                  if (await keepScanAsCard()) {
                    setUploadOpen(false);
                    void checkNamesWithCard();
                  }
                }}
              >
                Attach as card only
              </Button>
            ) : null}
            <Button
              type="button"
              onClick={processUpload}
              disabled={(!uploadFile && !uploadReadyToContinue) || processingOcr || preparingScan}
              className={cn(
                uploadReadyToContinue &&
                  !processingOcr &&
                  "bg-primary text-primary-foreground opacity-100 hover:bg-primary/90",
              )}
            >
              {processingOcr ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> {Math.round(scanPct)}% ·{" "}
                  {formatRemaining(scanRemaining)}
                </>
              ) : uploadReadyToContinue ? (
                "Continue"
              ) : uploadKind === "excel" ? (
                "Import"
              ) : uploadImages.length > 1 ? (
                `Read ${uploadImages.length} sheets`
              ) : (
                "Read sheet"
              )}
            </Button>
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

      {/* Approval workflow */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/60 bg-card p-2.5 sm:gap-3 sm:p-3 print:hidden">
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          <span className="hidden text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground sm:inline">
            Status
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
              status === "draft" && "bg-slate-100 text-slate-700",
              status === "submitted" && "bg-amber-100 text-amber-800",
              status === "approved" && "bg-emerald-100 text-emerald-800",
              status === "rejected" && "bg-rose-100 text-rose-800",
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
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-800">
              <HistoryIcon className="h-3.5 w-3.5" /> Version {currentVersion}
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
          {(status === "draft" || status === "rejected") && canSubmit && (
            <Button
              size="sm"
              onClick={() => transitionSheet.mutate({ status: "submitted" })}
              disabled={transitionSheet.isPending}
            >
              <Send className="mr-1.5 h-4 w-4" /> Submit for Approval
            </Button>
          )}
          {status === "submitted" && canApprove && (
            <>
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700"
                onClick={() => transitionSheet.mutate({ status: "approved" })}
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
          {/* Payroll already paid this period — amend instead of reopen. */}
          {status === "approved" && payrollProcessed && !amendmentActive && canAmend && !invoiceLock && (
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
          {amendmentSubmitted && canApprove && (
            <Button
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700"
              onClick={() => moveAmendment.mutate("approved")}
              disabled={moveAmendment.isPending}
            >
              <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve v{currentVersion}
            </Button>
          )}
          {amendmentSubmitted && !canApprove && (
            <span className="text-xs text-muted-foreground">
              Amendment awaiting approver action
            </span>
          )}
          {amendmentApproved && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
              <CheckCircle2 className="h-3.5 w-3.5" /> Approved — process the payroll difference
            </span>
          )}
        </div>
      </div>

      {!editable && (
        <div className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 print:hidden">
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
                ? `Invoice ${invoiceLock} is generated for this period. Use Reopen above with a reason: once leadership approves, the invoice, payroll and attendance open together.`
              : payrollProcessed
                ? "Payroll for this period is processed — start an amendment to correct it; the paid sheet is kept as a version."
                : "To change it, use Reopen above and give a reason."}
          </span>
        </div>
      )}
      {status === "submitted" && canApprove && (
        <div className="rounded-md border border-sky-300/60 bg-sky-50 px-3 py-2 text-xs text-sky-800 print:hidden">
          You can edit this attendance in place, or reject with a note so the submitter can fix it.
        </div>
      )}
      {amendmentActive && (
        <div className="rounded-md border border-indigo-300/60 bg-indigo-50 px-3 py-2 text-xs text-indigo-900 print:hidden">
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
            <AlertDialogTitle>This designation isn&apos;t on the contract</AlertDialogTitle>
            <AlertDialogDescription>
              {offContractMsg} Attendance on a designation the contract doesn&apos;t have can&apos;t be billed, so it can&apos;t be saved.
              Choose one of the contract designations for this person, or add the designation with its rate to the contract first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setOffContractMsg(null)}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
      {offContractLines.length > 0 ? (
        <div className="rounded-xl border border-red-300/70 bg-red-50 p-3 text-xs text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200">
          <div className="font-semibold">
            {offContractLines.length} line(s) are on a designation this site&apos;s contract doesn&apos;t have, so they would bill 0. Move each to a contract designation:
          </div>
          <div className="mt-2 space-y-1.5">
            {offContractLines.map((line) => (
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
                  {movingKey === line.key ? "Moving…" : "Move"}
                </Button>
              </div>
            ))}
          </div>
          {!editable ? <div className="mt-1.5 text-[11px]">Reopen the sheet to move these lines.</div> : null}
        </div>
      ) : null}

      {unitId ? <TempIdNotice unitId={unitId} periodStart={periodStart} periodEnd={periodEnd} /> : null}

      {/* Attendance card: the client card this sheet was checked against */}
      {unitId ? (
        <AttendanceCardSection
          unitId={unitId}
          periodStart={periodStart}
          periodEnd={periodEnd}
          compareSheet={compareSheet}
          onSetCode={compareEditable ? compareSetCode : undefined}
          onSetEd={compareEditable ? compareSetEd : undefined}
          renderCompareGrid={renderCompareGrid}
          onCheckNames={canUpload ? checkNamesWithCard : undefined}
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
              <span key={v.id} className="rounded-full border border-border/60 px-2.5 py-1">
                v{v.version} · archived {new Date(v.created_at).toLocaleDateString()} ·{" "}
                {v.snapshot?.length ?? 0} entries
              </span>
            ))}
            <span className="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 font-semibold text-primary">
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

      <div className="flex items-center gap-2 print:hidden">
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
        <div className="hidden rounded-md border border-dashed border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground sm:block">
          Click or drag to mark attendance. Add another designation below when needed.
        </div>
      </div>

      {/* Add line item panel */}
      <div className="hidden rounded-xl border border-border/70 bg-card p-3 print:hidden sm:block">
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
              : `${contractDesignations.length} designation(s) on contract`}
          </div>
        </div>
      </div>

      {/* Phone muster: same employee-by-day model as Form XVI, condensed for touch. */}
      <section className="space-y-2 sm:hidden print:hidden" aria-label="Mobile attendance muster">
        <div className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1" role="tablist" aria-label="Attendance view">
          {(["day", "month"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={mobileView === v}
              onClick={() => setMobileView(v)}
              className={cn("h-10 rounded-full text-sm font-semibold transition-colors", mobileView === v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}
            >
              {v === "day" ? "Day by day" : "Whole month"}
            </button>
          ))}
        </div>
        {mobileView === "day" && (() => {
          const rowByKey = new Map(visibleMusterRows.map((mr) => [mr.key, mr]));
          return (
            <MobileDayView
              dates={periodCells.map((c) => c.date)}
              date={mobileDate}
              onDate={setMobileDate}
              todayStr={todayStr}
              editable={editable}
              loading={isLoading}
              codes={codes}
              rows={visibleMusterRows.map((mr) =>
                mr.vacant
                  ? { key: mr.key, name: "", employeeCode: "", designation: mr.designationName, doj: "", otOnly: false, vacant: true, totalDays: 0 }
                  : {
                      key: mr.key,
                      name: mr.emp.full_name,
                      employeeCode: mr.emp.employee_code,
                      designation: mr.designationName,
                      doj: mr.emp.doj || "",
                      otOnly: Boolean(mr.otOnly),
                      totalDays: computeTotalsForRow(mr.key, Boolean(mr.otOnly) || Boolean(mr.reliever) || phExcluded.has(String(mr.emp.id)), mr.emp.doj || null).tDays,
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
              codeAt={(key, date) => entryMap.get(`${key}|${date}`)?.code || ""}
              edHoursAt={(key, date) => Math.round((Number(entryMap.get(`${key}|${date}`)?.ot_hours) || 0) * rowShiftHours(key) * 100) / 100}
              onSet={(key, code) => void applyCodeToCells([`${key}|${mobileDate}`], code, true)}
              onMarkRest={(keys) => void applyCodeToCells(keys.map((k) => `${k}|${mobileDate}`), "P", true)}
              onMore={(key) => mobileRowHandlers.pickCode(key, mobileDate)}
              onEd={(key) => mobileRowHandlers.pickOt(key, mobileDate)}
              onApplyCode={(cells, code) => applyCodeToCells(cells, code, true)}
              onApplyEd={(cells) => {
                setOtCustomHours("");
                setOtCustomMinutes("");
                setOtPickerCells(cells);
                setOtPickerOpen(true);
              }}
              onVacant={(key) => {
                const mr = rowByKey.get(key);
                if (!mr || !editable) return;
                setMapQuery("");
                setMapSlot({ designationId: mr.designationId, designationName: mr.designationName });
              }}
            />
          );
        })()}
        {mobileView === "month" && (<>
        <div className="mobile-glass-surface sticky top-1 z-30 space-y-2 rounded-xl border border-border/70 bg-card/90 p-2 shadow-sm">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <label className="relative min-w-0">
              <CalendarDays className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
              <select
                aria-label="Bulk attendance date"
                value={mobileDate}
                onChange={(event) => setMobileDate(event.target.value)}
                className="h-9 w-full appearance-none rounded-lg border border-primary/30 bg-primary/5 pl-8 pr-2 text-sm font-medium text-foreground outline-none focus:ring-2 focus:ring-primary/20"
              >
                {periodCells.map((cell) => (
                  <option key={cell.date} value={cell.date} disabled={cell.date > todayStr}>
                    {new Date(`${cell.date}T12:00:00`).toLocaleDateString("en-IN", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    })}
                  </option>
                ))}
              </select>
            </label>
            <Button
              size="sm"
              variant="ghost"
              className="h-9 shrink-0 px-2.5 text-xs"
              disabled={!editable}
              onClick={() => {
                const eligible = visibleMusterRows.filter(
                  (row) =>
                    !row.vacant &&
                    !row.otOnly &&
                    (!row.emp.doj || mobileDate >= row.emp.doj),
                );
                setMobileSelectedRows((current) =>
                  current.size === eligible.length
                    ? new Set()
                    : new Set(eligible.map((row) => row.key)),
                );
              }}
            >
              {mobileSelectedRows.size > 0 ? `${mobileSelectedRows.size} selected` : "Select all"}
            </Button>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-border/60 pt-2">
            <div className="scrollbar-hide flex min-w-0 gap-1 overflow-x-auto">
              {codes.map((code) => (
                <Button
                  key={code.id}
                  size="sm"
                  variant="outline"
                  className="h-8 min-w-9 shrink-0 rounded-lg px-2 text-xs font-medium"
                  disabled={!editable || mobileSelectedRows.size === 0}
                  title={
                    mobileSelectedRows.size === 0 ? "Select employees first" : `Apply ${code.label}`
                  }
                  onClick={() =>
                    applyCodeToCells(
                      Array.from(mobileSelectedRows, (row) => `${row}|${mobileDate}`),
                      code.code,
                      true,
                    )
                  }
                >
                  {code.code}
                </Button>
              ))}
            </div>
            {mobileSelectedRows.size > 0 && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 shrink-0"
                aria-label="Clear selected employees"
                onClick={() => setMobileSelectedRows(new Set())}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
          <div
            className="scrollbar-hide overflow-x-auto overscroll-x-contain"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            <table className="w-max min-w-full border-separate border-spacing-0 text-center text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-30 w-[176px] min-w-[176px] border-b border-r border-border bg-card px-3 py-2 text-left font-medium text-foreground shadow-sm">
                    Employee
                  </th>
                  {periodCells.map((cell) => (
                    <th
                      key={cell.date}
                      className={cn(
                        "h-11 w-10 min-w-10 border-b border-r border-border bg-muted p-0 font-medium",
                        cell.date === mobileDate && "bg-primary/10 text-primary",
                        cell.date > todayStr && "text-muted-foreground/50",
                      )}
                    >
                      <span className="block text-[9px] uppercase leading-none">
                        {MONTH_NAMES[cell.monthIdx]?.slice(0, 3)}
                      </span>
                      <span className="mt-1 block text-xs leading-none">{cell.dayNum}</span>
                    </th>
                  ))}
                  <th className="h-11 w-12 min-w-12 border-b border-border bg-muted px-1 font-medium">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={dayCount + 2} className="p-6 text-muted-foreground">
                      Loading employees…
                    </td>
                  </tr>
                ) : visibleMusterRows.length === 0 ? (
                  <tr>
                    <td colSpan={dayCount + 2} className="p-6 text-muted-foreground">
                      No employees found.
                    </td>
                  </tr>
                ) : (
                  visibleMusterRows.map((mr) => {
                    if (mr.vacant) {
                      return (
                        <tr key={mr.key}>
                          <td className="sticky left-0 z-20 w-[176px] min-w-[176px] border-b border-r border-border bg-card p-1.5 text-left shadow-sm">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-auto w-full justify-start px-1 py-1 text-left"
                              disabled={!editable}
                              onClick={() => {
                                setMapQuery("");
                                setMapSlot({
                                  designationId: mr.designationId,
                                  designationName: mr.designationName,
                                });
                              }}
                            >
                              <Plus className="h-3.5 w-3.5 shrink-0" />
                              <span className="min-w-0 truncate">{mr.designationName}</span>
                            </Button>
                          </td>
                          <td
                            colSpan={dayCount + 1}
                            className="border-b border-border px-3 text-left text-[11px] text-muted-foreground"
                          >
                            Vacant deployment
                          </td>
                        </tr>
                      );
                    }
                    const totals = computeTotalsForRow(
                      mr.key,
                      Boolean(mr.otOnly) || Boolean(mr.reliever) || phExcluded.has(String(mr.emp.id)),
                      mr.emp.doj || null,
                    );
                    const selected = mobileSelectedRows.has(mr.key);
                    const rowShift = rowShiftHours(mr.key);
                    const rowEntries = periodCells.map((cell) => entryMap.get(`${mr.key}|${cell.date}`));
                    return (
                      <MobileMusterRow
                        key={mr.key}
                        rowKey={mr.key}
                        fullName={mr.emp.full_name}
                        employeeCode={mr.emp.employee_code}
                        designationName={mr.designationName}
                        doj={mr.emp.doj}
                        otOnly={Boolean(mr.otOnly)}
                        selected={selected}
                        mobileDate={mobileDate}
                        editable={editable}
                        todayStr={todayStr}
                        periodCells={periodCells}
                        rowEntries={rowEntries}
                        entriesSig={mobileEntriesSignature(rowEntries)}
                        tDays={totals.tDays}
                        otDays={totals.otDays}
                        rowShift={rowShift}
                        codeMap={codeMap}
                        handlers={mobileRowHandlers}
                      />
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
        </>)}
      </section>

      {selectionBars}

      {/* Muster Roll Sheet */}
      <div
        id="form-xvi-print"
        className="hidden rounded-xl border border-border/60 bg-white p-3 text-[11px] text-slate-900 shadow-sm print:block print:rounded-none print:border-0 print:shadow-none sm:block sm:p-6"
      >
        <div className="text-center">
          <div className="text-base font-bold">Form XVI</div>
          <div className="text-[10px] italic">[ See Rule 78 (1) (a) (i) ]</div>
          <div className="mt-1 text-sm font-bold tracking-wide">MUSTER ROLL</div>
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
          className="mt-2 -mx-3 min-w-0 w-full overflow-x-auto overscroll-x-contain rounded-md border border-slate-300 sm:mx-0 sm:rounded-none sm:border-0"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          {renderMusterTable(visibleMusterRows, editable)}
        </div>

        <div className="mt-3 hidden text-[10px] text-slate-600 sm:block">
          Att = Attendance · ED row = Extra duty hours (converted to ED days at the contractual
          shift length) · Each (employee × designation) is a separate payroll line.
        </div>
      </div>
      {/* Duties by role: floats over the muster on computers, plain chips on phones */}
      {!isLoading && <RoleScoreboard rows={compareSheet.rows} />}
      {!isLoading && <RoleScoreChips rows={compareSheet.rows} className="md:hidden print:hidden" />}

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent
          className="!max-w-none rounded-t-[24px] px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:!max-w-sm sm:rounded-xl sm:p-6"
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
          </DialogHeader>
          <div className="grid grid-cols-4 gap-2">
            {codes.map((c) => (
              <Button
                key={c.id}
                type="button"
                variant="outline"
                onClick={() => applyCodeToSelection(c.code)}
                className="h-12 rounded-xl px-2 text-sm font-medium"
                style={{ color: c.color }}
                title={c.label}
              >
                {c.code}
              </Button>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => applyCodeToSelection("")}
            className="mt-1 h-10 w-full rounded-xl text-sm font-medium text-muted-foreground"
          >
            Clear selection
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
              . Choose whether they are regular or a reliever.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {(["regular", "reliever"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setMapAs(k)}
                className={cn(
                  "rounded-md border px-3 py-2 text-left text-sm transition",
                  mapAs === k
                    ? "border-primary bg-primary/10 font-semibold text-primary"
                    : "border-border hover:bg-muted",
                )}
              >
                {k === "regular" ? "Regular" : "Reliever (R)"}
                <span className="block text-[11px] font-normal text-muted-foreground">
                  {k === "regular"
                    ? "Main unit — normal P/A attendance"
                    : "Extra Duty hours only"}
                </span>
              </button>
            ))}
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
              disabled={mapSaving || !mapDesig}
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
              placeholder="Employee ID or name…"
              className="h-10 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm outline-none focus:border-primary"
            />
          </div>
          <div className="max-h-[45vh] space-y-1 overflow-y-auto">
            {mapSearch.length < 2 ? (
              <p className="p-3 text-xs text-muted-foreground">Enter 2 or more characters.</p>
            ) : mapSearching ? (
              <p className="p-3 text-xs text-muted-foreground">Searching…</p>
            ) : (mapResults ?? []).length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">No matching employees.</p>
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
                        ? `Add another line (${mapAs})`
                        : `Add as ${mapAs === "regular" ? "regular" : "reliever"}`}
                    </span>
                  </button>
                );
              })
            )}
          </div>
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
                                ? ` · left ${new Date(m.offboarded_at).toLocaleDateString("en-IN")}`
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
                    {mapSaving ? "Saving…" : quickIdTaken ? "ID already used" : `Create & add as ${mapAs === "regular" ? "regular" : "reliever"}`}
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full rounded-full" onClick={openQuickCreate}>
                + Create new employee (ID and name only)
              </Button>
            )
          ) : null}
          </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={otPickerOpen} onOpenChange={setOtPickerOpen}>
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

// ---------------------------------------------------------------------------
// Mobile muster grid row. Memoised on its own cells' signature and selection
// so a selection change elsewhere (desktop drag, another row) does not
// re-render thousands of cells. Plain <button>s with the ghost Button's exact
// classes / data attributes keep the look and accessibility labels.
// ---------------------------------------------------------------------------
type MobileRowHandlers = {
  toggleSelect: (rowKey: string, checked?: boolean) => void;
  pickCode: (rowKey: string, date: string) => void;
  pickOt: (rowKey: string, date: string) => void;
};

type MobileMusterRowProps = {
  rowKey: string;
  fullName: string;
  employeeCode: string;
  designationName: string;
  doj: string;
  otOnly: boolean;
  selected: boolean;
  mobileDate: string;
  editable: boolean;
  todayStr: string;
  periodCells: Array<{ date: string }>;
  rowEntries: Array<EntryRow | undefined>;
  /** Changes exactly when this row's code / ED cells change. */
  entriesSig: string;
  tDays: number;
  otDays: number;
  rowShift: number;
  codeMap: Map<string, AttendanceCode>;
  handlers: MobileRowHandlers;
};

function mobileEntriesSignature(rowEntries: Array<EntryRow | undefined>): string {
  return rowEntries.map((e) => (e ? `${e.code ?? ""}~${Number(e.ot_hours) || 0}` : "")).join(",");
}

function ghostButtonProps(className: string, label: string) {
  return {
    "data-slot": "button",
    "data-variant": "ghost",
    "data-size": "default",
    // Same rule as Button: no visible text = icon-only metadata.
    "data-icon-only": label.trim().length > 0 ? "false" : "true",
    className: cn(buttonVariants({ variant: "ghost", className })),
  } as const;
}

const MobileMusterRow = memo(function MobileMusterRow(p: MobileMusterRowProps) {
  const { rowKey, otOnly, editable, todayStr, doj, fullName, codeMap, handlers } = p;
  return (
    <>
      <tr className="bg-card">
        <td
          className={cn(
            "sticky left-0 z-20 w-[176px] min-w-[176px] border-b border-r border-border bg-card px-2 py-1.5 text-left shadow-sm",
            p.selected && "ring-2 ring-inset ring-primary/30",
            !otOnly && editable && "cursor-pointer",
          )}
          onClick={() => {
            if (!editable || otOnly) return;
            handlers.toggleSelect(rowKey);
          }}
        >
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5">
            {!otOnly ? (
              <Checkbox
                checked={p.selected}
                aria-label={`Select ${fullName}`}
                onClick={(event) => event.stopPropagation()}
                onCheckedChange={(checked) => handlers.toggleSelect(rowKey, Boolean(checked))}
              />
            ) : (
              <Clock3 className="h-4 w-4 text-muted-foreground" />
            )}
            <div className="min-w-0 overflow-hidden px-1 py-1">
              <div className="block overflow-hidden text-ellipsis whitespace-nowrap text-[11px] font-medium leading-tight text-foreground">
                {fullName || "Unnamed"}
              </div>
              <div className="mt-0.5 block overflow-hidden text-ellipsis whitespace-nowrap text-[9px] leading-tight text-muted-foreground">
                {p.employeeCode || "No ID"} · {p.designationName}
              </div>
            </div>
          </div>
        </td>
        {p.periodCells.map((cell, i) => {
          const date = cell.date;
          const beforeDoj = Boolean(doj) && date < doj;
          const edOnly = otOnly;
          const blocked = !editable || date > todayStr || beforeDoj || edOnly;
          const entry = p.rowEntries[i];
          const displayCode = edOnly
            ? ""
            : entry?.code || (Number(entry?.ot_hours) > 0 ? "" : !blocked ? "A" : "");
          const codeMeta = displayCode ? codeMap.get(displayCode) : undefined;
          return (
            <td
              key={date}
              className={cn(
                "border-b border-r border-border p-0",
                date === p.mobileDate && "bg-primary/5",
              )}
            >
              <button
                type="button"
                {...ghostButtonProps(
                  cn(
                    "h-11 w-10 min-w-10 rounded-none p-0 text-xs font-medium",
                    !entry?.code && displayCode === "A" && "text-muted-foreground",
                  ),
                  displayCode,
                )}
                disabled={blocked}
                aria-label={`${fullName}, ${date}: ${displayCode || "not marked"}`}
                title={
                  blocked
                    ? beforeDoj
                      ? "Before joining date"
                      : edOnly
                        ? "Extra Duty only"
                        : "Not editable"
                    : `${date} · ${codeMeta?.label || displayCode}`
                }
                style={{ color: codeMeta?.color }}
                onClick={() => handlers.pickCode(rowKey, date)}
              >
                {displayCode}
              </button>
            </td>
          );
        })}
        <td className="border-b border-border px-1 font-medium text-foreground">
          {p.tDays}
        </td>
      </tr>
      <tr className="bg-muted/25">
        <td className="sticky left-0 z-20 w-[176px] min-w-[176px] border-b border-r border-border bg-card px-3 py-1 text-left text-[9px] font-medium text-muted-foreground shadow-sm">
          Extra duty
        </td>
        {p.periodCells.map((cell, i) => {
          const beforeDoj = Boolean(doj) && cell.date < doj;
          const blocked = !editable || cell.date > todayStr || beforeDoj;
          const entry = p.rowEntries[i];
          const hours =
            Math.round((Number(entry?.ot_hours) || 0) * p.rowShift * 100) / 100;
          const label = hours > 0 ? `${hours}h` : "·";
          return (
            <td
              key={cell.date}
              className={cn(
                "border-b border-r border-border p-0",
                hours > 0 && "bg-secondary",
              )}
            >
              <button
                type="button"
                {...ghostButtonProps("h-8 w-10 min-w-10 rounded-none p-0 text-[10px] font-medium text-secondary-foreground", label)}
                disabled={blocked}
                aria-label={`${fullName}, ${cell.date}: ${hours || 0} Extra Duty hours`}
                onClick={() => handlers.pickOt(rowKey, cell.date)}
              >
                {label}
              </button>
            </td>
          );
        })}
        <td className="border-b border-border px-1 text-[10px] font-medium">
          {Math.round(p.otDays * p.rowShift * 100) / 100}
          h
        </td>
      </tr>
    </>
  );
}, (a, b) =>
  a.entriesSig === b.entriesSig &&
  a.rowKey === b.rowKey &&
  a.fullName === b.fullName &&
  a.employeeCode === b.employeeCode &&
  a.designationName === b.designationName &&
  a.doj === b.doj &&
  a.otOnly === b.otOnly &&
  a.selected === b.selected &&
  a.mobileDate === b.mobileDate &&
  a.editable === b.editable &&
  a.todayStr === b.todayStr &&
  a.periodCells === b.periodCells &&
  a.tDays === b.tDays &&
  a.otDays === b.otDays &&
  a.rowShift === b.rowShift &&
  a.codeMap === b.codeMap &&
  a.handlers === b.handlers);
