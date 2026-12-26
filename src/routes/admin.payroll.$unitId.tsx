import { useMissingBankDetails } from "@/lib/bank-file-api";
import { FormFooter } from "@/components/FormFooter";
import { FormField } from "@/components/FormField";
import { WhyHint } from "@/components/WhyHint";
import { PreApprovalCheck } from "@/components/month-check/PreApprovalCheck";
import { whyNotOnContract, whyPayLineZero, whyPayrollLocked, whyShortfall } from "@/lib/why";
import { PERIOD_STATUS_QK } from "@/lib/period-status";
import { PeriodStepBar } from "@/components/PeriodStepBar";
import { ReopenRequest } from "@/components/ReopenRequest";
import { computePayrollUnitRows, prefetchPayrollUnit, takePayrollPrefetch, type PayrollPrefetchSlot } from "@/lib/payroll-engine";
import { runExport, type ExportProgress } from "@/lib/export-progress";
import { saveWorkbook } from "@/lib/save-file";
import { celebrateApproval } from "@/components/celebration/ApprovalCelebration";
import { isBillingAddOn, isPlacedAsOrdinaryLine, legacyAddOnTotal } from "@/lib/contract-billing-addons";
import { useCorrectionState } from "@/lib/attendance-correction-api";
import { keepPaidPayslips } from "@/lib/attendance-correction";
import { TempIdNotice } from "@/components/TempIdNotice";
import { InvoiceAttendanceCard } from "@/components/AttendanceCardSection";
import { withContractEdRule } from "@/lib/ed-rule";
import { roundDutyDays } from "@/lib/duty-days";
import { matchesSearch } from "@/lib/search-match";
import { usePlatformFlag, PLATFORM_SETTING_KEYS, platformFlagQueryKey } from "@/lib/platform-settings";
import { Switch } from "@/components/ui/switch";
import { fetchPeriodContract } from "@/lib/period-contract";
import { fetchAttendedCandidateIds } from "@/lib/period-roster";
import { mergePayItems, payItemKey, standardPayItemName } from "@/lib/pay-item-names";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useDeferredValue, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { SiteRegistersDialog } from "@/components/statutory/SiteRegisters";
import type { RegisterPayRow } from "@/lib/site-registers";
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { usePeriodInvoiceLock } from "@/lib/final-invoice";
import { PayArrearsPanel } from "@/components/PayArrearsPanel";
import { PeriodicPayPanel } from "@/components/PeriodicPayPanel";
import { UnappliedDeductionsBanner } from "@/components/UnappliedDeductionsBanner";
import { AutoLinesPanel } from "@/components/AutoLinesPanel";
import { ChevronLeft, Download, CheckCircle2, XCircle, Send, ChevronDown, ChevronUp, Banknote, PauseCircle, PlayCircle, FileText, Loader2, RotateCcw, Lock, Landmark } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,

  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { QK_PUBLIC_HOLIDAYS, QK_CLIENT_HOLIDAYS, fetchEnabledPublicHolidays, fetchClientHolidays, holidayMapForDates } from "@/lib/public-holidays";
import { invalidateReference, useReference } from "@/lib/reference-data";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import { logActivity } from "@/lib/activity-log";
import { normShift, shiftKey } from "@/lib/shift-resources";
import { applyRateRevisionsForPeriod } from "@/lib/rate-revisions";
import { hydrateFormulasFromMaster } from "@/lib/contract-hydrate";
import {
  applyEpfBreakdownToWageComputation,
  applyEmployeeAdditions,
  applyLwfToWageComputation,
  applyPtToWageComputation,
  computeAttendanceTotals,
  computeWages,
  fmtINR,
  resolvePtAmount,
  roundFinalGross,
  roundEsiUp,
  type AttendanceCodeLike,
  type AttendanceEntryLike,
  type ContractResourceLike,
  type PincodeRangeLike,
  type PtSlabLike,
  EXTRA_DUTY_COMPONENT_RE,
  normalizeOtEsi,
} from "@/lib/payroll-calc";
import { resolveLwf, type LwfRow } from "@/lib/lwf-lookup";
import { openExport } from "@/lib/csv-export";
import {
  processPayrollRun,
  processPayrollAmendment,
  fetchRunSnapshots,
  asError,
  diffLines,

  type AmendmentDelta,
  releaseHeldSalary,
} from "@/lib/payroll-process";
import { fetchPreviousAttendanceVersion, fetchLiveSnapshot, liveSnapshotFrom, diffAttendance } from "@/lib/attendance-versions";
import { isStatutoryOnlyChange } from "@/lib/payroll-statutory-correction";

import { fetchAttendanceEntriesForPeriod, type AttendanceEntryFetchRow } from "@/lib/attendance-fetch";
import { fetchOtherSitePtTotals, fetchOtherSitesWorked, fetchPtAllocations, otherSitePtChanged, ptForSite } from "@/lib/pt-cross-site";
import { downloadWageSlipPdf, type WageSlipData } from "@/lib/company-documents";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { ActiveClientBoundary } from "@/components/ActiveClientBoundary";
import { errorText } from "@/lib/form-copy";

const searchSchema = z.object({
  start: z.string().date().catch(""),
  end: z.string().date().catch(""),
  candidate: z.string().optional(),
  registers: z.union([z.string(), z.number(), z.boolean()]).optional(),
});

export const Route = createFileRoute("/admin/payroll/$unitId")({
  validateSearch: (s) => searchSchema.parse(s),
  // A link without a proper period opens the list instead of an error page.
  beforeLoad: ({ search }) => {
    if (!search.start || !search.end) throw redirect({ to: "/admin/payroll" });
  },
  head: () => ({
    meta: [
      { title: "Unit Payroll Register | Radiant Guard Services" },
      { name: "description", content: "Review employee duties, earned wages and statutory deductions for the selected Radiant payroll period." },
      { property: "og:title", content: "Unit Payroll Register | Radiant Guard Services" },
      { property: "og:description", content: "Review employee duties, earned wages and statutory deductions for the selected Radiant payroll period." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ActivePayrollPage,
});

function ActivePayrollPage() {
  const { unitId } = Route.useParams();
  return <ActiveClientBoundary unitId={unitId}><PayrollUnitPage /></ActiveClientBoundary>;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Ledger names for one-off additions/deductions are stored as
// "<code> - <name> - <date>" (e.g. "41084 - Uniform - 2026-05-01").
// For display and exports we only want the middle "<name>" segment.
function cleanLedgerName(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const parts = s.split(/\s+-\s+/);
  if (parts.length >= 3) return parts[1].trim() || s;
  return s;
}

const ESI_COMPONENT_RE = /\besi(c)?\b/i;
const PT_COMPONENT_RE = /\bprofessional\s*tax\b|\bp\.?\s*tax\b|\bpt\b/i;
const isEsiItem = (item: { name?: unknown }) => ESI_COMPONENT_RE.test(String(item.name ?? ""));
const isPtItem = (item: { name?: unknown }) => PT_COMPONENT_RE.test(String(item.name ?? ""));
const contractTotalAmount = (item: { name?: unknown; amount?: unknown }) =>
  isEsiItem(item) || isPtItem(item) ? 0 : Number(item.amount) || 0;

// ---- Register column helpers (shared by the on-screen table and the CSV) ----
type NamedAmount = { name: string; amount: number };

const normColName = (s: string) => payItemKey(s);

function lookupAmount(items: NamedAmount[] | undefined, label: string): number {
  if (!items) return 0;
  const target = normColName(label);
  return items.reduce((s, i) => (normColName(i.name) === target ? s + (Number(i.amount) || 0) : s), 0);
}

const sumAmounts = (items: NamedAmount[] | undefined, names: string[]) =>
  names.reduce((s, n) => s + lookupAmount(items, n), 0);

function deductionHeaderOf(name: string): string {
  const n = name.toLowerCase();
  if (/\b(e)?pf\b/.test(n)) return "EE EPF";
  if (/\besi(c)?\b/.test(n)) return "EE ESIC";
  if (/professional\s*tax|\bpt\b/.test(n)) return "EE PT";
  if (/\blwf\b|labour\s*welfare/.test(n)) return "EE LWF";
  const clean = name.replace(/\(.*?\)/g, "").replace(/employee\s*contribution/gi, "").replace(/\bnet\b/gi, "").trim().replace(/\s+/g, " ");
  return clean ? `EE ${clean}` : `EE ${name.trim()}`;
}

function employerHeaderOf(name: string): string {
  const n = name.toLowerCase();
  if (/\b(e)?pf\b/.test(n)) return "ER EPF";
  if (/\besi(c)?\b/.test(n)) return "ER ESIC";
  if (/\blwf\b|labour\s*welfare/.test(n)) return "ER LWF";
  if (/management\s*fee|\bmgmt\s*fee\b/.test(n)) return "ER Management Fee";
  const clean = name.replace(/\(.*?\)/g, "").replace(/employer\s*contribution/gi, "").replace(/\bnet\b/gi, "").trim().replace(/\s+/g, " ");
  return clean ? `ER ${clean}` : `ER ${name.trim()}`;
}

function groupColsByHeader(cols: string[], fmt: (name: string) => string): { header: string; names: string[] }[] {
  const map = new Map<string, string[]>();
  const order: string[] = [];
  for (const name of cols) {
    const h = fmt(name).trim().replace(/\s+/g, " ");
    if (!h) continue;
    if (!map.has(h)) { map.set(h, []); order.push(h); }
    map.get(h)!.push(name);
  }
  return order.map((h) => ({ header: h, names: map.get(h)! }));
}

function fmtPretty(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTH_NAMES[m - 1].slice(0, 3)} ${y}`;
}

function buildDates(start: string, end: string): string[] {
  const out: string[] = [];
  const [ys, ms, ds] = start.split("-").map(Number);
  const [ye, me, de] = end.split("-").map(Number);
  const cursor = new Date(ys, ms - 1, ds);
  const stop = new Date(ye, me - 1, de);
  while (cursor <= stop) {
    const y = cursor.getFullYear();
    const m = String(cursor.getMonth() + 1).padStart(2, "0");
    const d = String(cursor.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

/** Keep only `cols` from each reference row (the columns the direct read selected). */
function pickColumns<T>(rows: Record<string, unknown>[], cols: string[]): T[] {
  return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])) as T);
}

function PayrollUnitPage() {
  const { unitId } = Route.useParams();
  const { start, end, candidate: highlightCandidate, registers: registersParam } = Route.useSearch();
  const lastScrolledCandidateRef = useRef<string | null>(null);
  const operationalScope = useOperationalUnitScope();
  const scopeDenied = operationalScope.isScoped && !operationalScope.unitIds.has(unitId);


  const periodDates = useMemo(() => buildDates(start, end), [start, end]);

  // Same react-query key as usePublicHolidays (shared cache), but with the
  // loading state visible so the register never computes before holidays land.
  const { data: publicHolidays } = useQuery({
    queryKey: [...QK_PUBLIC_HOLIDAYS, "enabled"],
    queryFn: fetchEnabledPublicHolidays,
  });
  const { data: clientHolidays } = useQuery({
    queryKey: [...QK_CLIENT_HOLIDAYS, "enabled"],
    queryFn: fetchClientHolidays,
  });
  // Contract switch: count Weekly Off (WO) as Present days for this period.
  const woAsPresentQ = useQuery({
    queryKey: ["payroll-wo-as-present", unitId, start, end],
    queryFn: async () => {
      const { data } = await supabase
        .from("client_contracts")
        .select("wo_as_present" as never)
        .eq("unit_id", unitId)
        .eq("record_type", "client")
        .eq("status", "active")
        .lte("start_date", end)
        .or(`end_date.is.null,end_date.gte.${start}`)
        .order("start_date", { ascending: false })
        .limit(1);
      return Boolean(((data ?? [])[0] as { wo_as_present?: boolean } | undefined)?.wo_as_present);
    },
  });
  const woAsPresent = woAsPresentQ.data ?? false;

  // One read for the site row, its customer name and its PH settings (was three
  // requests, two of them one after another).
  const { data: unitRead } = useQuery({
    queryKey: ["payroll-unit", unitId],
    queryFn: async () => {
      await supabaseSessionReady();
      const { data } = await supabase
        .from("units")
        .select("id, code, name, customer_id, billing_state, billing_pincode, pt_state, epf_cap_enabled, is_billable, ph_enabled, ph_multiplier, ph_day_value, ph_excluded_candidate_ids, ph_excluded_days, customers(name)" as never)
        .eq("id", unitId)
        .maybeSingle();
      const row = (data ?? null) as {
        id: string; code: string | null; name: string; customer_id: string | null; billing_state: string | null; billing_pincode: string | null; pt_state: string | null; epf_cap_enabled: boolean | null; is_billable: boolean | null;
        ph_enabled?: boolean | null; ph_multiplier?: number | null; ph_day_value?: number | string | null; ph_excluded_candidate_ids?: string[] | null; ph_excluded_days?: string[] | null;
        customers?: { name?: string | null } | null;
      } | null;
      const dv = row?.ph_day_value;
      const unitPh = {
        enabled: Boolean(row?.ph_enabled),
        multiplier: Number(row?.ph_multiplier ?? 1) || 1,
        excluded: (row?.ph_excluded_candidate_ids ?? []).map(String),
        excludedDays: (row?.ph_excluded_days ?? []).map(String),
        // PH off for this client → PH marks count 0 days.
        dayValue: !row?.ph_enabled ? 0 : dv == null || Number.isNaN(Number(dv)) ? null : Number(dv),
      };
      if (!row) return { unit: null, unitPh };
      const { customers, ph_enabled: _pe, ph_multiplier: _pm, ph_day_value: _pd, ph_excluded_candidate_ids: _pc, ph_excluded_days: _px, ...unitRow } = row;
      return { unit: { ...unitRow, customer_name: customers?.name ?? "" }, unitPh };
    },
  });
  const unit = unitRead === undefined ? undefined : unitRead.unit;
  const unitPh = unitRead?.unitPh;
  const phConfig = useMemo(() => {
    if (!unitPh?.enabled) return null;
    const map = holidayMapForDates(periodDates, publicHolidays ?? [], clientHolidays, unitId);
    if (map.size === 0) return null;
    return { dates: Array.from(map.keys()), multiplier: unitPh.multiplier };
  }, [unitPh, periodDates, publicHolidays, clientHolidays, unitId]);

  // PT slabs / pincode ranges / LWF master: shared reference cache (one fetch
  // per session for every screen), projected to the columns the engine reads.
  const ptSlabsRef = useReference<Record<string, unknown>>("ptSlabs");
  const pincodeRangesRef = useReference<Record<string, unknown>>("pincodeRanges");
  const lwfRef = useReference<Record<string, unknown>>("lwf");
  const ptSlabs = useMemo(() => ptSlabsRef.data && pickColumns<PtSlabLike>(ptSlabsRef.data, ["id", "state", "region_label", "salary_min", "salary_max", "tax_per_month", "gender"]), [ptSlabsRef.data]);
  const pincodeRanges = useMemo(() => pincodeRangesRef.data && pickColumns<PincodeRangeLike>(pincodeRangesRef.data, ["state", "region_label", "range_start", "range_end", "is_excluded"]), [pincodeRangesRef.data]);
  const lwfRows = useMemo(() => lwfRef.data && pickColumns<LwfRow>(lwfRef.data, ["id", "state", "deduction_months", "frequency", "employee_contribution", "employer_contribution", "enabled", "notes"]), [lwfRef.data]);

  const sheetQK = ["payroll-sheet", unitId, start, end];
  const { data: sheet } = useQuery({
    queryKey: sheetQK,
    queryFn: async () => {
      await supabaseSessionReady();
      const { data } = await supabase
        .from("attendance_sheets" as never)
        .select("id, status, approved_at, current_version, amendment_status")
        .eq("unit_id", unitId)
        .eq("period_start", start)
        .eq("period_end", end)
        .maybeSingle();
      return data as unknown as {
        id: string;
        status: string;
        approved_at: string | null;
        current_version: number | null;
        amendment_status: string | null;
      } | null;
    },
  });
  const sheetVersion = Math.max(1, Number(sheet?.current_version) || 1);
  const amendmentStatus = sheet?.amendment_status ?? "none";

  // Which employees' attendance cells actually moved in this amendment.
  // The money diff is restricted to these people — nobody untouched is ever
  // adjusted, whatever the recomputation says.
  const sharedEntriesRef = useRef<{ key: string; at: number; entries: Promise<AttendanceEntryFetchRow[]> } | null>(null);
  const { data: amendedCandidateIds } = useQuery({
    queryKey: ["attendance-amendment-diff", unitId, start, end, sheetVersion],
    enabled: amendmentStatus === "approved" && sheetVersion > 1,
    queryFn: async () => {
      // Only the previous version (not every snapshot), read alongside the
      // live rows; the live rows reuse the payroll calculation's own read
      // when it was started moments ago (an approved amendment is locked).
      const shared = sharedEntriesRef.current;
      const liveP = shared && shared.key === `${unitId}|${start}|${end}` && Date.now() - shared.at < 30_000
        ? shared.entries.then(liveSnapshotFrom)
        : fetchLiveSnapshot(unitId, start, end);
      liveP.catch(() => {});
      const prev = await fetchPreviousAttendanceVersion(unitId, start, end, sheetVersion);
      if (!prev) return null;
      const live = await liveP;
      return new Set(diffAttendance(prev.snapshot ?? [], live).map((d) => d.candidateId));
    },
  });




  const queryClient = useQueryClient();
  const { canAction } = useCurrentPermissions();
  const canSubmitPayroll = canAction("payroll", "submit", "edit");
  const canReopenPayroll = canAction("payroll", "reopen", "approve");
  const { data: canApprove = false } = useQuery({
    queryKey: ["can-approve-payroll"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("current_user_can_approve_payroll" as never);
      if (error) return false;
      return Boolean(data);
    },
  });
  const { data: canProcess = false } = useQuery({
    queryKey: ["can-process-payroll"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("current_user_can_process_payroll" as never);
      if (error) return false;
      return Boolean(data);
    },
  });

  type RunStatus = "draft" | "submitted" | "approved" | "rejected";
  type RunRow = {
    id: string;
    status: RunStatus;
    rejection_reason: string | null;
    approved_at: string | null;
    submitted_at: string | null;
    payroll_status: string | null;
    payroll_processed_at: string | null;
  };
  const runQK = ["payroll-run", unitId, start, end];
  const { data: run } = useQuery({
    queryKey: runQK,
    queryFn: async (): Promise<RunRow | null> => {
      const { data, error } = await supabase
        .from("payroll_runs" as never)
        .select("id, status, rejection_reason, approved_at, submitted_at, payroll_status, payroll_processed_at")
        .eq("unit_id", unitId)
        .eq("period_start", start)
        .eq("period_end", end)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as RunRow | null);
    },
  });
  const runStatus: RunStatus = run?.status ?? "draft";
  const isProcessed = run?.payroll_status === "processed";
  // Finalised invoice for this period: payroll cannot be reopened until the invoice is reopened.
  const { data: invoiceLock } = usePeriodInvoiceLock(unitId, start, end);

  // Employees excluded from processing for this run.
  const holdsQK = ["payroll-holds", run?.id ?? "none"];
  const { data: savedHolds = [] } = useQuery({
    queryKey: holdsQK,
    enabled: !!run?.id,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from("payroll_processing_holds" as never)
        .select("candidate_id")
        .eq("payroll_run_id", run!.id)
        .eq("status", "on_hold");
      if (error) throw error;
      return ((data ?? []) as unknown as { candidate_id: string }[]).map((h) => h.candidate_id);
    },
  });
  const [holdDraft, setHoldDraft] = useState<Set<string>>(new Set());
  useEffect(() => {
    setHoldDraft(new Set(savedHolds));
  }, [savedHolds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleHold = (candidateId: string) => {
    setHoldDraft((prev) => {
      const next = new Set(prev);
      if (next.has(candidateId)) next.delete(candidateId);
      else next.add(candidateId);
      return next;
    });
  };

  const [processOpen, setProcessOpen] = useState(false);
  const [holdReason, setHoldReason] = useState("");

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  const transitionRun = useMutation({
    mutationFn: async (next: { status: RunStatus; reason?: string }) => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth?.user?.id ?? null;
      const ts = new Date().toISOString();
      const base: Record<string, unknown> = {
        unit_id: unitId,
        period_start: start,
        period_end: end,
        status: next.status,
      };
      if (next.status === "submitted") { base.submitted_at = ts; base.submitted_by = uid; }
      if (next.status === "approved") { base.approved_at = ts; base.approved_by = uid; }
      if (next.status === "rejected") {
        base.rejected_at = ts; base.rejected_by = uid;
        base.rejection_reason = next.reason ?? "";
      }
      if (next.status === "draft") { base.rejection_reason = null; }
      if (run?.id) {
        const { error } = await supabase.from("payroll_runs" as never).update(base as never).eq("id", run.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("payroll_runs" as never).insert(base as never);
        if (error) throw error;
      }
      void logActivity({
        module: "Payroll",
        action: next.status === "submitted" ? "submit" : next.status === "approved" ? "approve" : next.status === "rejected" ? "reject" : "reopen",
        entityType: "payroll_runs",
        entityLabel: `${unitId} ${start} → ${end}`,
        details: { unit_id: unitId, period_start: start, period_end: end, status: next.status, reason: next.reason ?? "" },
      });
    },
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: runQK });
      void queryClient.invalidateQueries({ queryKey: [PERIOD_STATUS_QK] });
      if (vars.status === "approved") celebrateApproval("payroll");
      toast.success(
        vars.status === "submitted" ? "Payroll submitted for approval" :
        vars.status === "approved" ? (canProcess ? "Payroll approved. Next: press Process payroll." : "Payroll approved. Next: the payroll processor pays it out; it is on their pending list.") :
        vars.status === "rejected" ? "Payroll sent back with your reason" : "Payroll reopened",
      );
    },
    onError: (e: unknown) => toast.error(errorText(e, "Failed")),
  });

  const unitState = (unit as { billing_state?: string | null } | null | undefined)?.billing_state ?? null;
  const unitPincode = (unit as { billing_pincode?: string | null } | null | undefined)?.billing_pincode ?? null;
  // Professional Tax / LWF follow the site's work state (`pt_state`, same as Pages'
  // PT state) when set; billing_state is only the invoicing address (e.g. head office).
  const ptState = (unit as { pt_state?: string | null } | null | undefined)?.pt_state || unitState;
  const ptPincode = (unit as { pt_state?: string | null } | null | undefined)?.pt_state ? null : unitPincode;
  // Unit-level EPF cap policy — contracts on this unit inherit it.
  const epfCapEnabled =
    (unit as { epf_cap_enabled?: boolean | null } | null | undefined)?.epf_cap_enabled ?? true;

  const esiRoundFlag = usePlatformFlag(PLATFORM_SETTING_KEYS.esiRoundUp, true);
  const esiRoundUp = esiRoundFlag.enabled;
  const esiRoundMut = useMutation({
    mutationFn: async (enabled: boolean) => {
      const { error } = await supabase
        .from("inv_settings" as never)
        .upsert({ key: PLATFORM_SETTING_KEYS.esiRoundUp, value: { enabled }, description: "Round ESI up to the next rupee when the contract sets no rounding" } as never, { onConflict: "key" });
      if (error) throw error;
      void logActivity({ module: "Payroll", action: enabled ? "enable" : "disable", entityType: "inv_settings", entityLabel: "Round ESI up" });
    },
    onSuccess: () => {
      // The register's shared finance context carries this flag too.
      invalidateReference(queryClient);
      queryClient.invalidateQueries({ queryKey: platformFlagQueryKey(PLATFORM_SETTING_KEYS.esiRoundUp) });
      toast.success("ESI rounding updated");
    },
    onError: (e: unknown) => toast.error(errorText(e, "Failed")),
  });

  // The site's own payroll reads (roster, attendance, contract lines, cross-
  // site PT) do not depend on the unit row / holidays / PT masters the maths
  // waits for, so they start on mount and the first calculation consumes them.
  const prefetchRef = useRef<PayrollPrefetchSlot | null>(null);
  // Set when a calculation for this unit + period has started: a prefetch
  // that lands after that is never used (later recalculations read live).
  const computeStartedRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void supabaseSessionReady().then(() => {
      if (cancelled || computeStartedRef.current === `${unitId}|${start}|${end}`) return;
      const key = `${unitId}|${start}|${end}`;
      const pre = prefetchPayrollUnit(unitId, start, end);
      prefetchRef.current = { key, at: Date.now(), pre };
      sharedEntriesRef.current = { key, at: Date.now(), entries: pre.entries };
    });
    return () => {
      cancelled = true;
      prefetchRef.current = null;
      sharedEntriesRef.current = null;
    };
  }, [unitId, start, end]);

  const { data, isPending, error } = useQuery({
    queryKey: ["payroll-register-compute", unitId, start, end, ptState, ptPincode, epfCapEnabled, esiRoundUp, woAsPresent, (ptSlabs?.length ?? 0), (pincodeRanges?.length ?? 0), (lwfRows?.length ?? 0), phConfig?.dates.join(",") ?? "", phConfig?.multiplier ?? 0],
    // `unit` feeds PT state / pincode / EPF-cap policy and the unit PH settings;
    // public holidays feed PH credit — computing before they land produces a
    // wrong first render that only self-corrects on a hard refresh.
    enabled: unit !== undefined && publicHolidays !== undefined && clientHolidays !== undefined && woAsPresentQ.isFetched && !esiRoundFlag.isLoading && !!ptSlabs && !!pincodeRanges && !!lwfRows,
    // Always recompute from the live contract / attendance when the page opens,
    // so a contract edit shows up immediately (no 5-minute cache).
    staleTime: 0,
    refetchOnMount: "always",
    placeholderData: keepPreviousData,
    queryFn: async () => {
      computeStartedRef.current = `${unitId}|${start}|${end}`;
      return computePayrollUnitRows({ unitId, isBillable: unit?.is_billable !== false, start, end, periodDates, ptState, ptPincode, epfCapEnabled, esiRoundUp, woAsPresent, unitPh, phConfig, ptSlabs, pincodeRanges, lwfRows }, undefined, takePayrollPrefetch(prefetchRef, unitId, start, end));
    },
  });



  // Keep the last successful register mounted while reference data or a manual
  // recalculation refreshes in the background. Replacing this large table with
  // an empty/loading state tears down every row and is perceived as a full-page
  // flicker, especially when an expanded pay sheet changes the table height.
  const rows = data ?? [];
  const contractPayroll = unit?.is_billable !== false;
  const payrollExceptions = rows.flatMap((r) => r.calculationIssues.filter((i) => i.blocking).map((i) => ({ employeeCode: r.employeeCode, name: r.name, ...i })));
  const hasPayrollExceptions = payrollExceptions.length > 0;
  /** "!" beside a ₹0 PF / ESIC / LWF figure whose contract has that line. */
  const zeroWhy = (r: (typeof rows)[number], names: string[], side: "deductions" | "employerContributions") =>
    r.wages && r.resource && !sumAmounts(r.wages[side] as NamedAmount[], names)
      ? <WhyHint why={whyPayLineZero({ names, side, contract: r.resource as never, wages: r.wages as never })} />
      : null;
  const isLoading = isPending && data === undefined;
  const pg = usePagination(rows);

  // ---- Form XVI wage slips -------------------------------------------------
  const [slipBusy, setSlipBusy] = useState<string | null>(null);

  // The wage slip is the document handed to the employee for what was ACTUALLY
  // paid in this period. Once a run is processed the paid figures are frozen in
  // the v1 snapshot — a later attendance amendment is settled as an
  // arrear/recovery in the NEXT payroll, so it must NOT rewrite this slip.
  const buildSlip = (r: (typeof rows)[number]): WageSlipData => {
    const paid = snapshots
      .filter((s) => s.candidate_id === r.id)
      .sort((a, b) => a.version - b.version)[0];

    const comps = (paid ? paid.earnings : r.wages!.components ?? []) as NamedAmount[];
    const deds = (paid ? paid.deductions : r.wages!.deductions ?? []) as NamedAmount[];
    const grossWages = paid ? Number(paid.gross) || 0 : Number(r.wages!.earnedGross) || 0;
    const total = paid
      ? Number(paid.total_deductions) || 0
      : Number(r.wages!.totalDeductions) || 0;
    const netWages = paid ? Number(paid.net_pay) || 0 : Number(r.wages!.netPay) || 0;
    const paidDays = paid ? Number(paid.paid_days) || 0 : r.totals.tDays;
    const edDays = paid ? Number(paid.ed_days) || 0 : r.totals.otDays;

    const pick = (re: RegExp) =>
      comps.filter((c) => re.test(c.name)).reduce((s2, c) => s2 + (Number(c.amount) || 0), 0);
    const basic = pick(/\bbasic\b/i);
    const da = pick(/\bd\.?\s*a\.?\b|dearness/i);
    const ed = pick(EXTRA_DUTY_COMPONENT_RE);
    const other = Math.max(0, grossWages - basic - da - ed);
    const dedSum = (re: RegExp) =>
      deds.filter((d) => re.test(d.name)).reduce((s2, d) => s2 + (Number(d.amount) || 0), 0);
    const pf = dedSum(/\bepf\b|provident\s*fund|\bpf\b/i);
    const esi = dedSum(/\besi(c)?\b/i);
    return {
      employeeName: r.name,
      employeeCode: r.employeeCode,
      designation: r.designation,
      uan: r.uan || "",
      bankAccountNumber: r.bankAccountNumber || "",
      wagePeriod: `${fmtPretty(start)} – ${fmtPretty(end)}`,
      period: `${fmtPretty(start)} – ${fmtPretty(end)}`,
      establishmentAddress: [unit?.name, unit?.customer_name].filter(Boolean).join(", "),
      rateBasic: basic,
      rateDa: da,
      rateOther: other,
      totalAttendance: paid
        ? `${paidDays} paid day(s) (incl. ED ${edDays})`
        : `${r.totals.tDays} paid day(s) (P ${r.totals.pDays} · PH ${r.totals.phDays} · ED ${r.totals.otDays})`,
      extraDutyWages: ed,
      grossWages,
      dedPf: pf,
      dedEsi: esi,
      dedOthers: Math.max(0, total - pf - esi),
      totalDeductions: total,
      netWages,
    };
  };


  const downloadSlip = async (r: (typeof rows)[number]) => {
    if (!r.wages) return;
    setSlipBusy(r.rowKey);
    await runExport({ title: `Wage slip · ${r.name}` }, async (progress) => {
      await progress.step("Making the wage slip");
      await downloadWageSlipPdf(buildSlip(r));
    });
    setSlipBusy(null);
  };

  /** What will really be paid: held people are left out. */
  const payableNet = rows.reduce((s, r) => (r.wages && !holdDraft.has(r.id) ? s + (Number(r.wages.netPay) || 0) : s), 0);

  const downloadAllSlips = async () => {
    // A processed slip already covers the whole person: one slip each, even with two roles at this site.
    const processed = new Set(snapshots.map((s) => s.candidate_id));
    const seen = new Set<string>();
    const list = rows.filter((r) => {
      if (!r.wages || (processed.has(r.id) && seen.has(r.id))) return false;
      seen.add(r.id);
      return true;
    });
    if (list.length === 0) return;
    setSlipBusy("__all__");
    // Retry goes on from the slip that failed: the ones before it are already downloaded.
    let done = 0;
    await runExport({ title: "Wage slips" }, async (progress) => {
      while (done < list.length) {
        await progress.step("Making wage slips", { done, total: list.length });
        await downloadWageSlipPdf(buildSlip(list[done]));
        done += 1;
      }
      return `${list.length} wage slip${list.length === 1 ? "" : "s"} ready`;
    });
    setSlipBusy(null);
  };

  // ---- Versioned processing --------------------------------------------
  // Every processed run stores a per-employee snapshot. An amended attendance
  // sheet (v2+) is settled by posting only the difference against the last
  // snapshot, so nobody is paid twice for the same period.
  const snapshotsQK = ["payroll-snapshots", run?.id ?? "none"];
  const { data: snapshots = [] } = useQuery({
    queryKey: snapshotsQK,
    enabled: !!run?.id,
    queryFn: () => fetchRunSnapshots(run!.id),
  });
  const [releaseId, setReleaseId] = useState<string | null>(null);
  const [releaseNote, setReleaseNote] = useState("");
  const releaseSlip = snapshots.filter((s) => s.candidate_id === releaseId).sort((a, b) => b.version - a.version)[0];
  const releaseHold = useMutation({
    mutationFn: () => releaseHeldSalary({
      runId: run!.id, unitId, unitLabel: unit?.name ?? "", periodStart: start, periodEnd: end, note: releaseNote.trim(), payslip: releaseSlip!,
    }),
    onSuccess: (net) => {
      toast.success(`Salary released: ${fmtINR(net)}. Next: make the payment file in Payroll › Bank file.`);
      setReleaseId(null);
      setReleaseNote("");
      for (const key of [holdsQK, snapshotsQK, ["compliance-month-ledger"], ["admin", "employer-contributions"], ["admin", "deductions"], ["admin", "additions"], ["payroll-bank-file"]])
        void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (e: unknown) => toast.error(asError(e, "The salary was not released").message, { duration: 12000 }),
  });
  const lastSnapshotVersion = snapshots.reduce((m, s) => Math.max(m, Number(s.version) || 0), 0);
  const amendmentPending = amendmentStatus === "approved" && sheetVersion > lastSnapshotVersion;
  // A client correction carries the decision for each guard who was paid too much: take it back, or leave it.
  const correctionQ = useCorrectionState(amendmentPending ? unitId : null, start, end);
  const correction = correctionQ.data?.corrections?.find((c) => c.status === "approved" && c.new_version === sheetVersion) ?? null;
  const correctionUnknown = amendmentPending && (!correctionQ.isFetched || correctionQ.isError || correctionQ.data?.can_view === false);
  const guardChoices = correction?.guard_choices;
  const leaveIds = useMemo(() => new Set(Object.entries(guardChoices ?? {}).filter(([, v]) => v === "leave").map(([id]) => id)), [guardChoices]);

  const buildPayloadRows = () =>
    rows
      .filter((r) => r.wages)
      .map((r) => ({
        candidateId: r.id,
        payrollLineKey: r.rowKey,
        calculationIssues: r.calculationIssues,
        employeeCode: r.employeeCode,
        name: r.name,
        earnings: (r.wages!.components ?? []).map((c) => ({ name: c.name, amount: Number(c.amount) || 0 })),
        deductions: (r.wages!.deductions ?? []).map((d) => ({ name: cleanLedgerName(d.name) || d.name, amount: Number(d.amount) || 0 })),
        employerContributions: [
          // A reliever / fee placed as an ordinary contribution keeps its marker, so later readers count it as one.
          ...(r.wages!.employerContributions ?? []).map((d) => ({ name: d.name, amount: Number(d.amount) || 0, ...(isPlacedAsOrdinaryLine(d) ? { billing_add_on: false } : {}) })),
          // Reliever / management fee ride along in the snapshot as a record, flagged, never as a contribution.
          ...(r.wages!.billingAddOns ?? []).map((d) => ({ name: d.name, amount: Number(d.amount) || 0, billing_add_on: true })),
        ],
        additions: (((r.wages as unknown as { additions?: { name: string; amount: number }[] }).additions) ?? []).map((a) => ({
          name: cleanLedgerName(a.name) || a.name,
          amount: Number(a.amount) || 0,
        })),
        paidDays: Number(r.totals?.tDays) || 0,
        edDays: Number(r.totals?.otDays) || 0,
        gross: Number(r.wages!.earnedGross) || 0,
        netPay: Number(r.wages!.netPay) || 0,
        deferred: r.deferredPay ?? [],
        recoveries: r.recoveries ?? [],
      }));

  // Monthly statutory registers: processed snapshot when payroll is processed, else live figures (DRAFT).
  const [registersOpen, setRegistersOpen] = useState(() => !!registersParam);
  const registerRows = (): { rows: RegisterPayRow[]; final: boolean } => {
    const designationOf = new Map(rows.map((r) => [r.id, r.designation as string]));
    const latest = snapshots.filter((s) => Number(s.version) === lastSnapshotVersion);
    if (isProcessed && !amendmentPending && latest.length) {
      return {
        final: true,
        rows: latest.map((s) => ({
          candidateId: String(s.candidate_id),
          employeeCode: String(s.employee_code ?? ""),
          name: String(s.full_name ?? ""),
          paidDays: Number(s.paid_days) || 0,
          edDays: Number(s.ed_days) || 0,
          gross: Number(s.gross) || 0,
          netPay: Number(s.net_pay) || 0,
          earnings: (s.earnings ?? []) as RegisterPayRow["earnings"],
          deductions: (s.deductions ?? []) as RegisterPayRow["deductions"],
          designation: designationOf.get(String(s.candidate_id)) ?? null,
        })),
      };
    }
    return {
      final: false,
      rows: buildPayloadRows().map((r) => ({
        candidateId: r.candidateId,
        employeeCode: r.employeeCode,
        name: r.name,
        paidDays: r.paidDays,
        edDays: r.edDays,
        gross: r.gross,
        netPay: r.netPay,
        earnings: r.earnings,
        deductions: r.deductions,
        designation: designationOf.get(r.candidateId) ?? null,
      })),
    };
  };

  // Employees whose money moved between the last paid snapshot and now.
  // An employee can hold several register rows (one per unit designation), so
  // the live figures are aggregated per candidate first — comparing a single
  // designation row against the whole paid snapshot would flag people whose
  // attendance was never touched.
  const amendmentDeltas: AmendmentDelta[] = useMemo(() => {
    if (!amendmentPending || lastSnapshotVersion === 0) return [];
    const prev = new Map(
      snapshots.filter((s) => s.version === lastSnapshotVersion).map((s) => [s.candidate_id, s]),
    );
    type LiveAgg = {
      code: string;
      name: string;
      after: AmendmentDelta["after"];
      earnings: { name: string; amount: number }[];
      deductions: { name: string; amount: number }[];
      employer: { name: string; amount: number }[];
    };
    const live = new Map<string, LiveAgg>();
    for (const r of rows) {
      if (!r.wages) continue;
      const prevAgg = live.get(r.id);
      const cur = prevAgg?.after ?? {
        paidDays: 0, edDays: 0, gross: 0, totalDeductions: 0, totalEmployer: 0, netPay: 0,
      };
      live.set(r.id, {
        code: r.employeeCode,
        name: r.name,
        after: {
          paidDays: cur.paidDays + (Number(r.totals?.tDays) || 0),
          edDays: cur.edDays + (Number(r.totals?.otDays) || 0),
          gross: cur.gross + (Number(r.wages.earnedGross) || 0),
          totalDeductions: cur.totalDeductions + (Number(r.wages.totalDeductions) || 0),
          totalEmployer: cur.totalEmployer + (Number(r.wages.totalEmployerContributions) || 0),
          netPay: cur.netPay + (Number(r.wages.netPay) || 0),
        },
        earnings: [
          ...(prevAgg?.earnings ?? []),
          ...(r.wages.components ?? []).map((c) => ({ name: c.name, amount: Number(c.amount) || 0 })),
        ],
        deductions: [
          ...(prevAgg?.deductions ?? []),
          ...(r.wages.deductions ?? []).map((x) => ({ name: cleanLedgerName(x.name) || x.name, amount: Number(x.amount) || 0 })),
        ],
        employer: [
          ...(prevAgg?.employer ?? []),
          ...(r.wages.employerContributions ?? []).map((x) => ({ name: x.name, amount: Number(x.amount) || 0 })),
        ],
      });
    }
    const out: AmendmentDelta[] = [];
    // Taken off the sheet by a client correction with "take it back": his whole payslip here is the difference.
    for (const [candidateId, choice] of Object.entries(guardChoices ?? {})) {
      const p = prev.get(candidateId);
      if (choice === "recover" && p && !live.has(candidateId))
        live.set(candidateId, { code: p.employee_code, name: p.full_name, after: { paidDays: 0, edDays: 0, gross: 0, totalDeductions: 0, totalEmployer: 0, netPay: 0 }, earnings: [], deductions: [], employer: [] });
    }
    for (const [candidateId, l] of live) {
      if (leaveIds.has(candidateId)) continue;
      const p = prev.get(candidateId);
      // Untouched people join only for a statutory-only correction (PF/ESIC/PT/LWF fixed
      // after the run was paid, wages exactly as processed) — never for a wage change.
      if (
        amendedCandidateIds &&
        !amendedCandidateIds.has(candidateId) &&
        !(p && isStatutoryOnlyChange({
          paidDaysBefore: Number(p.paid_days) || 0,
          paidDaysAfter: l.after.paidDays,
          earningsBefore: (p.earnings ?? []) as { name: string; amount: number }[],
          earningsAfter: l.earnings,
          deductionsBefore: ((p.deductions ?? []) as { name: string; amount: number }[]).map((x) => ({ name: cleanLedgerName(x.name) || x.name, amount: Number(x.amount) || 0 })),
          deductionsAfter: l.deductions,
          employerBefore: ((p.employer_contributions ?? []) as { name: string; amount: number }[]).filter((x) => !isBillingAddOn(x)),
          employerAfter: l.employer.filter((x) => !isBillingAddOn(x)),
        }))
      ) continue;
      const before = {
        paidDays: Number(p?.paid_days) || 0,
        edDays: Number(p?.ed_days) || 0,
        gross: Number(p?.gross) || 0,
        totalDeductions: Number(p?.total_deductions) || 0,
        // Older snapshots counted reliever / management fee inside total_employer; compare without them.
        totalEmployer: Math.round(((Number(p?.total_employer) || 0) - legacyAddOnTotal(p?.employer_contributions)) * 100) / 100,
        netPay: Number(p?.net_pay) || 0,
      };
      const after = l.after;
      if (
        Math.abs(before.netPay - after.netPay) < 0.005 &&
        Math.abs(before.totalEmployer - after.totalEmployer) < 0.005 &&
        Math.abs(before.paidDays - after.paidDays) < 0.005
      ) continue;
      out.push({
        candidateId,
        employeeCode: l.code,
        name: l.name,
        before,
        after,
        earningsBefore: (p?.earnings ?? []) as { name: string; amount: number }[],
        earningsAfter: l.earnings,
        deductionsBefore: (p?.deductions ?? []) as { name: string; amount: number }[],
        deductionsAfter: l.deductions,
        employerBefore: ((p?.employer_contributions ?? []) as { name: string; amount: number }[]).filter((x) => !isBillingAddOn(x)),
        employerAfter: l.employer,
      });
    }
    return out;
  }, [amendmentPending, lastSnapshotVersion, snapshots, rows, amendedCandidateIds, guardChoices, leaveIds]);



  const [amendReviewOpen, setAmendReviewOpen] = useState(false);

  const processAmendment = useMutation({
    mutationFn: async () => {
      if (!run?.id) throw new Error("Payroll run not found");
      if (hasPayrollExceptions) throw new Error("Resolve the saved contract exceptions before processing payroll");
      const result = await processPayrollAmendment({
        runId: run.id,
        unitId,
        unitLabel: (unit?.name as string) || (unit?.code as string) || unitId,
        periodStart: start,
        periodEnd: end,
        version: sheetVersion,
        deltas: amendmentDeltas,
        rows: keepPaidPayslips(buildPayloadRows(), snapshots.filter((s) => Number(s.version) === lastSnapshotVersion), leaveIds),
        heldCandidateIds: Array.from(holdDraft),
      });
      void logActivity({
        module: "Payroll",
        action: "process",
        entityType: "payroll_runs",
        entityLabel: `${unitId} ${start} → ${end} amendment v${sheetVersion}`,
        details: { unit_id: unitId, period_start: start, period_end: end, ...result },
      });
      return result;
    },
    onSuccess: (res) => {
      setAmendReviewOpen(false);
      queryClient.invalidateQueries({ queryKey: runQK });
      void queryClient.invalidateQueries({ queryKey: [PERIOD_STATUS_QK] });
      queryClient.invalidateQueries({ queryKey: sheetQK });
      queryClient.invalidateQueries({ queryKey: snapshotsQK });
      queryClient.invalidateQueries({ queryKey: ["compliance-month-ledger"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deductions"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "additions"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "employer-contributions"] });
      toast.success(
        `Amendment v${res.version} processed — ${res.affected} employee${res.affected === 1 ? "" : "s"} adjusted. ` +
          `Arrears ${fmtINR(res.arrears)}, recoveries ${fmtINR(res.recoveries)} (net ${fmtINR(res.netImpact)}).`,
        { duration: 8000 },
      );
    },
    onError: (e: unknown) => toast.error(errorText(e, "Failed to process amendment")),
  });

  // Process payroll: park every computed money line into its permanent ledger.
  const processRun = useMutation({
    mutationFn: async () => {
      if (!run?.id) throw new Error("Payroll run not found");
      if (hasPayrollExceptions) throw new Error("Resolve the saved contract exceptions before processing payroll");
      // PT is one slab per person per month: if another site's payroll for
      // the same people was processed after this register was computed,
      // recompute first so PT is never charged twice. The re-check runs
      // alongside the posting's own reads and must pass before anything is
      // saved (processPayrollRun awaits it before the atomic RPC).
      let ptCheck: Promise<void> | undefined;
      if (rows.some((r) => r.pt !== null)) {
        const ptUsed = new Map<string, { gross: number; pt: number } | null>();
        for (const r of rows) {
          if (!r.wages || !r.isPrimary || !r.pt) continue;
          const p = r.pt as { otherGross?: number; otherPt?: number } | null | undefined;
          ptUsed.set(r.id, { gross: p?.otherGross ?? 0, pt: p?.otherPt ?? 0 });
        }
        ptCheck = (async () => {
          const ptFresh = await fetchOtherSitePtTotals(Array.from(ptUsed.keys()), unitId, end);
          if (otherSitePtChanged(ptUsed, ptFresh)) {
            await queryClient.invalidateQueries({ queryKey: ["payroll-register-compute", unitId, start, end] });
            throw new Error("Another site's payroll for some of these employees was just processed. Professional Tax has been recalculated — please review and process again.");
          }
        })();
        ptCheck.catch(() => {});
      }
      const payloadRows = buildPayloadRows();

      const result = await processPayrollRun({
        runId: run.id,
        unitId,
        unitLabel: (unit?.name as string) || (unit?.code as string) || unitId,
        periodStart: start,
        periodEnd: end,
        rows: payloadRows,
        heldCandidateIds: Array.from(holdDraft),
        holdReason,
        version: sheetVersion,
        preflight: ptCheck,
      });
      void logActivity({
        module: "Payroll",
        action: "process",
        entityType: "payroll_runs",
        entityLabel: `${unitId} ${start} → ${end}`,
        details: { unit_id: unitId, period_start: start, period_end: end, ...result },
      });
      return result;
    },
    onSuccess: (res) => {
      setProcessOpen(false);
      queryClient.invalidateQueries({ queryKey: runQK });
      void queryClient.invalidateQueries({ queryKey: [PERIOD_STATUS_QK] });
      queryClient.invalidateQueries({ queryKey: holdsQK });
      queryClient.invalidateQueries({ queryKey: snapshotsQK });
      queryClient.invalidateQueries({ queryKey: ["compliance-month-ledger"] });

      queryClient.invalidateQueries({ queryKey: ["admin", "employer-contributions"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "deductions"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "additions"] });
      toast.success(
        `Payroll processed — ${res.processed} employee${res.processed === 1 ? "" : "s"} paid (${fmtINR(res.netTotal)}). ` +
          `${res.deductionRows} deduction, ${res.employerRows} employer contribution and ${res.additionRows} add-on lines posted.` +
          (res.held ? ` ${res.held} on hold.` : "") +
          " Next: make the payment file in Payroll › Bank file.",
        { duration: 8000 },
      );
    },
    onError: (e: unknown) => toast.error(asError(e, "Failed to process payroll").message, { duration: 12000 }),
  });

  useEffect(() => {
    if (!highlightCandidate || rows.length === 0) return;
    const scrollKey = `${unitId}:${start}:${end}:${highlightCandidate}`;
    if (lastScrolledCandidateRef.current === scrollKey) return;
    const el = document.getElementById(`payroll-row-${highlightCandidate}`);
    if (!el) return;
    lastScrolledCandidateRef.current = scrollKey;
    el.scrollIntoView({ behavior: "auto", block: "center" });
  }, [highlightCandidate, rows.length, unitId, start, end]);



  const totals = useMemo(() => {
    return rows.reduce(
      (acc, r) => {
        if (!r.wages) return acc;
        acc.earnedGross += r.wages.earnedGross;
        acc.deductions += r.wages.totalDeductions;
        acc.employerContrib += r.wages.totalEmployerContributions;
        acc.net += r.wages.netPay;
        acc.employerCost += r.wages.employerCost;
        return acc;
      },
      { earnedGross: 0, deductions: 0, employerContrib: 0, net: 0, employerCost: 0 },
    );
  }, [rows]);

  // On-screen register columns: earnings (Basic / DA / HRA / …) and employee
  // deductions (EE EPF / EE ESIC / EE PT / …) are derived from what the
  // contract actually configures, so the table adapts per client. Columns that
  // are zero across every row are dropped. Employer contributions are hidden
  // by default and can be toggled on.
  const registerCols = useMemo(() => {
    const collect = (pick: (r: (typeof rows)[number]) => NamedAmount[] | undefined) => {
      const seen = new Map<string, string>();
      rows.forEach((r) => {
        (pick(r) ?? []).forEach((it) => {
          if (!it?.name) return;
          const key = normColName(it.name);
          if (!key || seen.has(key)) return;
          seen.set(key, standardPayItemName(it.name));
        });
      });
      return Array.from(seen.values());
    };

    const earningNames = collect((r) => r.wages?.components as NamedAmount[] | undefined)
      .filter((n) => rows.some((r) => Math.abs(lookupAmount(r.wages?.components as NamedAmount[] | undefined, n)) > 0.005));
    const additionNames = collect((r) =>
      (r.wages as unknown as { additions?: NamedAmount[] } | null)?.additions,
    ).filter((n) => rows.some((r) => Math.abs(lookupAmount(
      (r.wages as unknown as { additions?: NamedAmount[] } | null)?.additions, n,
    )) > 0.005));
    const deductionGroups = groupColsByHeader(
      collect((r) => r.wages?.deductions as NamedAmount[] | undefined),
      deductionHeaderOf,
    ).filter((g) => rows.some((r) => Math.abs(sumAmounts(r.wages?.deductions as NamedAmount[] | undefined, g.names)) > 0.005));
    const employerGroups = groupColsByHeader(
      collect((r) => r.wages?.employerContributions as NamedAmount[] | undefined),
      employerHeaderOf,
    ).filter((g) => rows.some((r) => Math.abs(sumAmounts(r.wages?.employerContributions as NamedAmount[] | undefined, g.names)) > 0.005));

    return { earningNames, additionNames, deductionGroups, employerGroups };
  }, [rows]);

  const showEarnings = true;
  const showDeductionCols = true;
  const showEmployerCols = false;

  const earningCols = showEarnings ? registerCols.earningNames : [];
  const additionCols = showEarnings ? registerCols.additionNames : [];
  const deductionCols = showDeductionCols ? registerCols.deductionGroups : [];
  const employerCols = showEmployerCols ? registerCols.employerGroups : [];
  // Evaluate the entire payroll, not just the current pagination page.
  const showExtraDutyDays = rows.some((r) => r.totals.otDays > 0 || r.totals.otHours > 0);
  const showPhDays = rows.some((r) => r.totals.phDays > 0);
  const dutyTotals = rows.reduce((acc, r) => ({
    pDays: acc.pDays + r.totals.pDays,
    otDays: acc.otDays + r.totals.otDays,
    phDays: acc.phDays + r.totals.phDays,
    tDays: acc.tDays + r.totals.tDays,
  }), { pDays: 0, otDays: 0, phDays: 0, tDays: 0 });
  const formatDutyDays = (days: number) => roundDutyDays(days);
  // expander + emp id + name + designation + P days + total paid days
  // + earnings + earned gross + deductions + total deductions + net pay
  // + employer groups (+ employer cost when shown)
  // Pay-status / hold column only matters once payroll is approved.
  const showHoldColumn = runStatus === "approved";
  const registerColCount =
    6 + (showExtraDutyDays ? 1 : 0) + (showPhDays ? 1 : 0) + (showHoldColumn ? 1 : 0) + earningCols.length + additionCols.length + 1 + deductionCols.length + 1 + 1 + employerCols.length + (showEmployerCols ? 1 : 0);


  const exportCsv = () => {
    if (isLoading || rows.length === 0) {
      toast.error(
        isLoading
          ? "Payroll is still loading — please wait a moment and try again."
          : "No payroll data to export for this period.",
      );
      return;
    }

    // ---- helpers ----
    const norm = (s: string) => payItemKey(s);
    const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
    const lookup = (items: { name: string; amount: number }[] | undefined, label: string) => {
      if (!items) return 0;
      const target = norm(label);
      return items.reduce((s, i) => (norm(i.name) === target ? s + (Number(i.amount) || 0) : s), 0);
    };
    const sumByNames = (
      items: { name: string; amount: number }[] | undefined,
      names: string[],
    ) => names.reduce((s, n) => s + lookup(items, n), 0);

    const collectUnique = (
      pick: (r: (typeof rows)[number]) => { name: string }[] | undefined,
    ) => {
      const seen = new Map<string, string>();
      rows.forEach((r) => {
        (pick(r) ?? []).forEach((it) => {
          if (!it?.name) return;
          const key = norm(it.name);
          if (!key || seen.has(key)) return;
          seen.set(key, standardPayItemName(it.name));
        });
      });
      return Array.from(seen.values());
    };

    const formatDeductionHeader = (name: string): string => {
      const n = name.toLowerCase();
      if (/\b(e)?pf\b/.test(n)) return "EE EPF";
      if (/\besi(c)?\b/.test(n)) return "EE ESIC";
      if (/professional\s*tax|\bpt\b/.test(n)) return "EE PT";
      if (/\blwf\b|labour\s*welfare/.test(n)) return "EE LWF";
      const clean = name.replace(/\(.*?\)/g, "").replace(/employee\s*contribution/gi, "").replace(/\bnet\b/gi, "").trim().replace(/\s+/g, " ");
      return clean ? `EE ${clean}` : `EE ${name.trim()}`;
    };
    const formatEmployerHeader = (name: string): string => {
      const n = name.toLowerCase();
      if (/\b(e)?pf\b/.test(n)) return "ER EPF";
      if (/\besi(c)?\b/.test(n)) return "ER ESIC";
      if (/\blwf\b|labour\s*welfare/.test(n)) return "ER LWF";
      if (/management\s*fee|\bmgmt\s*fee\b/.test(n)) return "ER Management Fee";
      const clean = name.replace(/\(.*?\)/g, "").replace(/employer\s*contribution/gi, "").replace(/\bnet\b/gi, "").trim().replace(/\s+/g, " ");
      return clean ? `ER ${clean}` : `ER ${name.trim()}`;
    };

    const groupByHeader = (
      cols: string[],
      fmt: (name: string) => string,
    ): { header: string; names: string[] }[] => {
      const map = new Map<string, string[]>();
      const order: string[] = [];
      for (const name of cols) {
        const h = fmt(name).trim().replace(/\s+/g, " ");
        if (!h) continue;
        if (!map.has(h)) { map.set(h, []); order.push(h); }
        map.get(h)!.push(name);
      }
      return order.map((h) => ({ header: h, names: map.get(h)! }));
    };

    // ---- collect columns ----
    const CONTRACT_COMPONENT_COLS = collectUnique((r) => r.resource?.components);
    const EARNED_COMPONENT_COLS = collectUnique((r) => r.wages?.components);
    const DEDUCTION_COLS = collectUnique((r) => r.wages?.deductions);
    const ADDITION_COLS = collectUnique((r) =>
      (r.wages as unknown as { additions?: { name: string; amount: number }[] } | null)?.additions,
    );
    const EMPLOYER_CONTRIB_COLS = collectUnique((r) => r.wages?.employerContributions);
    const DEDUCTION_GROUPS = groupByHeader(DEDUCTION_COLS, formatDeductionHeader);
    const EMP_CONTRIB_GROUPS = groupByHeader(EMPLOYER_CONTRIB_COLS, formatEmployerHeader);

    // Drop component columns that are zero/blank across every row, so a
    // client only sees columns its contract actually configures. Headers
    // are canonicalized via formatDeductionHeader / formatEmployerHeader
    // so naming variants ("PF 12%", "EPF Employee", "ESI") collapse to
    // the same column — the table SHAPE is consistent across clients
    // even though the column SET adapts per contract.
    const keepNonZero = (
      names: string[],
      get: (r: (typeof rows)[number], name: string) => number,
    ) => names.filter((n) => rows.some((r) => Math.abs(get(r, n)) > 0.005));

    const contractComponentCols = keepNonZero(CONTRACT_COMPONENT_COLS, (r, n) => lookup(r.resource?.components, n));
    const earnedComponentCols = keepNonZero(EARNED_COMPONENT_COLS, (r, n) => lookup(r.wages?.components, n));
    const additionCols = keepNonZero(ADDITION_COLS, (r, n) => lookup((r.wages as unknown as { additions?: { name: string; amount: number }[] } | null)?.additions, n));
    const deductionGroups = DEDUCTION_GROUPS.filter((g) => rows.some((r) => Math.abs(sumByNames(r.wages?.deductions, g.names)) > 0.005));
    const empContribGroups = EMP_CONTRIB_GROUPS.filter((g) => rows.some((r) => Math.abs(sumByNames(r.wages?.employerContributions, g.names)) > 0.005));

    const F_CONTRACT_COMPONENT_COLS = contractComponentCols.map((c) => `F ${c}`);
    const E_EARNED_COMPONENT_COLS = earnedComponentCols.map((c) => `E ${c}`);
    const DEDUCTION_HEADERS = deductionGroups.map((g) => g.header);
    const EMP_CONTRIB_LABELS = empContribGroups.map((g) => g.header);

    const periodMonth = (() => {
      const [y, m] = end.split("-");
      return `${m}-${y}`;
    })();
    const customerName = unit?.customer_name || "";
    const clientId = unit?.code || "";
    const siteName = unit?.name || "";

    const approvedDate = run?.approved_at ? run.approved_at.slice(0, 10) : "";
    const approvalInfo =
      runStatus === "approved" ? "Approved"
      : runStatus === "submitted" ? "Submitted — awaiting approval"
      : runStatus === "rejected" ? `Rejected: ${run?.rejection_reason ?? ""}`.trim()
      : "Draft";

    // ---- Wage Register headers (shared baseline) ----
    // Days are broken out so PH (paid holidays), Other Paid (sick/EL) and OT
    // are visible as separate columns instead of being lumped into a single
    // "Duties" cell. Payroll additions that opt into "Include in total days"
    // with affects_days_for=ph already roll into PH Days via day-adjustments.
    const wageHeaders = [
      "SI No", "Month", "Client ID", "Client Name", "Site Name",
      "Employee ID", "Employee Name", "Designation", "Date Of Joining",
      "ESI No", "UAN", "PAN",
      ...F_CONTRACT_COMPONENT_COLS,
      "F Gross Salary",
      "Fixed Duties", "Present Days", "PH Days", "Other Paid Days",
      "ED Hours", "ED Duties", "Total Days",
      ...E_EARNED_COMPONENT_COLS,
      ...additionCols,
      "E Gross Salary",
      ...DEDUCTION_HEADERS,
      "Total Deductions", "Net Pay",
      "Bank Acc No", "Bank IFSC", "Bank Name", "Bank Branch", "Bank Account Holder",
      "Approved Date", "Approval Info",
    ];

    const buildWageRow = (r: (typeof rows)[number], idx: number): Record<string, unknown> => {
      const w = r.wages;
      const contractComponents = r.resource?.components ?? [];
      const earnedComponents = w?.components ?? [];
      const earnedDeductions = w?.deductions ?? [];
      const earnedAdditions = (w as unknown as { additions?: { name: string; amount: number }[] } | null)?.additions ?? [];

      const cells: unknown[] = [
        idx + 1, periodMonth, clientId, customerName, siteName,
        r.employeeCode, r.name, r.designation,
        r.dateOfJoining ? r.dateOfJoining.slice(0, 10) : "",
        r.esiNumber, r.uan, r.panNumber,
        ...contractComponentCols.map((c) => round2(lookup(contractComponents, c))),
        w ? round2(w.contractGross) : 0,
        w ? w.baseDays : 0,
        round2(r.totals.pDays),
        round2(r.totals.phDays),
        round2(r.totals.otherPaidDays),
        round2(r.totals.otHours),
        roundDutyDays(r.totals.otDays),
        round2(r.totals.tDays),
        ...earnedComponentCols.map((c) => round2(lookup(earnedComponents, c))),
        ...additionCols.map((c) => round2(lookup(earnedAdditions, c))),
        w ? round2(w.earnedGross) : 0,
        ...deductionGroups.map((g) => round2(sumByNames(earnedDeductions, g.names))),
        w ? round2(w.totalDeductions) : 0,
        w ? round2(w.netPay) : 0,
        r.bankAccountNumber, r.bankIfsc, r.bankName, r.bankBranch, r.bankAccountHolder,
        approvedDate, approvalInfo,
      ];
      const row: Record<string, unknown> = {};
      wageHeaders.forEach((h, i) => { row[h] = cells[i]; });
      return row;
    };

    const dataRows = rows.map((r, idx) => buildWageRow(r, idx));

    // ---- Totals row (numeric columns only) ----
    const numericHeaderSet = new Set<string>([
      ...F_CONTRACT_COMPONENT_COLS, "F Gross Salary",
      "Fixed Duties", "Present Days", "PH Days", "Other Paid Days",
      "ED Hours", "ED Duties", "Total Days",
      ...E_EARNED_COMPONENT_COLS, ...additionCols, "E Gross Salary",
      ...DEDUCTION_HEADERS, "Total Deductions", "Net Pay",
    ]);
    const totalsRow = (headers: string[]): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      headers.forEach((h) => { out[h] = ""; });
      out["SI No"] = "";
      out["Employee Name"] = "TOTAL";
      headers.forEach((h) => {
        if (!numericHeaderSet.has(h)) return;
        const sum = dataRows.reduce((s, r) => s + (Number(r[h]) || 0), 0);
        out[h] = round2(sum);
      });
      return out;
    };

    const wageColumns = wageHeaders.map((h) => ({ key: h, header: h }));
    const wageRowsWithTotal = [...dataRows, totalsRow(wageHeaders)];

    // ---- Pay Sheet (PDF): slim, only essential columns so everything fits ----
    const STATUTORY_LABELS = ["EE EPF", "EE ESIC", "EE PT", "EE LWF"];
    const paySheetStatutoryDed = STATUTORY_LABELS.filter((h) => DEDUCTION_HEADERS.includes(h));
    const paySheetHeaders = [
      "SI No", "Employee ID", "Employee Name", "Designation",
      "Fixed Duties", "Present Days", "PH Days", "ED Hours", "ED Duties", "Total Days",
      "F Gross Salary", "E Gross Salary",
      ...paySheetStatutoryDed,
      "Total Deductions", "Net Pay",
      "Bank Acc No", "Bank IFSC",
    ];
    const paySheetColumns = paySheetHeaders.map((h) => ({ key: h, header: h }));
    const paySheetRows = [...dataRows, totalsRow(paySheetHeaders)];

    // ---- MIS: Wage Register + employer-contribution breakdown + CTC ----
    const misHeaders = [
      ...wageHeaders,
      ...EMP_CONTRIB_LABELS,
      "Total Employer Contributions",
      "Employer Cost (CTC)",
    ];
    const isLwfName = (n: string) => /\blwf\b|labour\s*welfare/i.test(n);
    const misDataRows = dataRows.map((row, idx) => {
      const r = rows[idx];
      const w = r.wages;
      const empContribs = w?.employerContributions ?? [];
      const extra: Record<string, unknown> = {};
      empContribGroups.forEach((g) => {
        const val = sumByNames(empContribs, g.names);
        extra[g.header] = g.names.some(isLwfName) ? round2(val) : round2(val);
      });
      extra["Total Employer Contributions"] = w ? round2(w.totalEmployerContributions) : 0;
      extra["Employer Cost (CTC)"] = w ? round2(w.employerCost) : 0;
      return { ...row, ...extra };
    });
    const misNumericExtras = [...EMP_CONTRIB_LABELS, "Total Employer Contributions", "Employer Cost (CTC)"];
    misNumericExtras.forEach((h) => numericHeaderSet.add(h));
    const misTotals: Record<string, unknown> = { ...totalsRow(wageHeaders) };
    misNumericExtras.forEach((h) => {
      misTotals[h] = round2(misDataRows.reduce((s, r) => s + (Number(r[h]) || 0), 0));
    });
    const misColumns = misHeaders.map((h) => ({ key: h, header: h }));
    const misRowsWithTotal = [...misDataRows, misTotals];

    const baseName = `${unit?.code ?? unitId}-${start}-${end}`;
    openExport({
      filename: `wage-register-${baseName}`,
      rows: wageRowsWithTotal,
      columns: wageColumns,
      pdfFilename: `pay-sheet-${baseName}`,
      pdfColumns: paySheetColumns,
      pdfRows: paySheetRows,
      labels: {
        xlsx: { title: "Download Wage Register", desc: "Full wage register (Excel)" },
        pdf: { title: "Download Pay Sheet", desc: "Printable pay sheet (PDF)" },
      },
      mis: {
        filename: `mis-${baseName}`,
        rows: misRowsWithTotal,
        columns: misColumns,
        title: "Download MIS",
        desc: "Full register + employer cost breakdown (Excel)",
      },
    });
  };


  if (!operationalScope.isLoading && scopeDenied) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-border bg-card p-8 text-center">
        <h1 className="font-display text-lg font-semibold">Payroll not available</h1>
        <p className="mt-2 text-sm text-muted-foreground">This client is not assigned to your account.</p>
      </div>
    );
  }

  const attendanceApproved = sheet?.status === "approved";
  if (!attendanceApproved) {
    const attStatus = sheet?.status ?? null;
    return (
      <div className="space-y-4 p-4 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/admin/payroll" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
            <ChevronLeft className="h-4 w-4" /> Back to payroll units
          </Link>
        </div>
        <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-8 text-amber-900 dark:text-amber-300 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-[0.16em]">Payroll locked</div>
          <h1 className="mt-1 text-2xl font-semibold">{unit?.name || unit?.code || "Client"}</h1>
          <p className="mt-3 text-sm">
            Payroll for {fmtPretty(start)} – {fmtPretty(end)} cannot be generated because attendance is
            {attStatus ? ` "${attStatus}"` : " not yet submitted"}. Payroll only runs against <strong>approved</strong> attendance.
          </p>
          <div className="mt-4">
            <Link to="/admin/attendance/$unitId" params={{ unitId }} search={{ month: new Date(start).getMonth(), year: new Date(start).getFullYear() }}>
              <Button size="sm">Open attendance sheet</Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 sm:p-0">
      <PeriodStepBar unitId={unitId} start={start} end={end} current="payroll" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/admin/payroll"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" /> Back to payroll units
        </Link>
        <div className="flex items-center gap-2">
          {isProcessed && (
            <Button
              variant="outline"
              size="sm"
              onClick={downloadAllSlips}
              disabled={isLoading || rows.length === 0 || slipBusy !== null}
            >
              {slipBusy === "__all__" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileText className="mr-1.5 h-4 w-4" />}
              Wage slips
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={isLoading || hasPayrollExceptions || rows.length === 0}>
            <Download className="mr-1.5 h-4 w-4" />
            {isLoading ? "Loading…" : "Export"}
          </Button>
        </div>

      </div>

      {registersOpen && !isLoading && (() => {
        const reg = registerRows();
        return <SiteRegistersDialog unitId={unitId} start={start} end={end} rows={reg.rows} final={reg.final} onClose={() => setRegistersOpen(false)} />;
      })()}
      <TempIdNotice unitId={unitId} periodStart={start} periodEnd={end} />
      <InvoiceAttendanceCard unitId={unitId} periodStart={start} periodEnd={end} />
      <PayArrearsPanel unitId={unitId} periodStart={start} canPay={canSubmitPayroll || canProcess} />
      <PeriodicPayPanel unitId={unitId} periodEnd={end} canPay={canSubmitPayroll || canProcess} />

      <div className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Payroll computation</div>
            <h1 className="mt-1 text-2xl font-semibold text-foreground">{unit?.name || unit?.code || "Client"}</h1>
            <div className="mt-1 text-sm text-muted-foreground">
              {unit?.customer_name} · Period {fmtPretty(start)} – {fmtPretty(end)}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {sheet?.status === "approved" && (
              <span className="inline-flex rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                Attendance approved
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={isLoading || rows.length === 0}
              title="Muster roll, register of wages, wage slips, overtime, fines, deductions and advances for everyone on this payroll"
              onClick={() => setRegistersOpen(true)}
            >
              Monthly registers
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                queryClient.invalidateQueries({ queryKey: ["payroll-register-compute", unitId, start, end] });
                queryClient.invalidateQueries({ queryKey: ["payroll-unapplied-deductions", unitId] });
                queryClient.invalidateQueries({ queryKey: ["admin", "additions"] });
                queryClient.invalidateQueries({ queryKey: ["admin", "deductions"] });
                queryClient.invalidateQueries({ queryKey: ["admin", "allowance-types"] });
                queryClient.invalidateQueries({ queryKey: ["admin", "cost-components"] });
                toast.success(contractPayroll ? "Recalculating from saved contract and attendance" : "Recalculating office salary and attendance");
              }}
            >
              Recalculate
            </Button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Earned gross" value={fmtINR(totals.earnedGross)} />
          <Stat label="Deductions" value={fmtINR(totals.deductions)} onClick={() => scrollToSection("payroll-deductions-section")} />
          <Stat label="Net pay" value={fmtINR(totals.net)} tone="emerald" />
          <Stat label="Employer contrib" value={fmtINR(totals.employerContrib)} onClick={() => scrollToSection("payroll-employer-contrib-section")} />
          <Stat label="Total employer cost" value={fmtINR(totals.employerCost)} tone="amber" />
        </div>

      </div>

      {hasPayrollExceptions && (
        <section role="alert" className="border border-destructive bg-muted p-4 text-sm">
          <h2 className="font-semibold text-destructive">Payroll not ready — saved contract exceptions</h2>
          <p className="mt-1 text-muted-foreground">Totals exclude unresolved employee lines. Resolve the contract before approving or processing.</p>
          <ul className="mt-3 space-y-2">
            {payrollExceptions.slice(0, 25).map((i, index) => <li key={`${i.employeeCode}-${i.component}-${index}`}><strong>{i.employeeCode} · {i.name} · {i.component}</strong>: {i.detail}</li>)}
          </ul>
          {payrollExceptions.length > 25 && <p className="mt-2 text-muted-foreground">{payrollExceptions.length - 25} further exceptions</p>}
        </section>
      )}

      <AutoLinesPanel
        lines={rows.flatMap((r) => (r as { autoLines?: import("@/lib/employee-recoveries").AutoLine[] }).autoLines ?? [])}
        people={Array.from(new Map(rows.map((r) => [r.id, { id: r.id, employeeCode: r.employeeCode, name: r.name }])).values())}
      />

      {<UnappliedDeductionsBanner
        unitId={unitId}
        start={start}
        end={end}
        ready={!isLoading && data !== undefined}
        payrollPeople={Array.from(new Map(rows.map((r) => [r.id, { id: r.id, employeeCode: r.employeeCode, name: r.name }])).values())}
      />}

      {/* Shown only to the person about to submit or approve; warns, never blocks. */}
      {data !== undefined && rows.length > 0 && sheet?.status === "approved" && (canApprove ? runStatus !== "approved" : canSubmitPayroll && (runStatus === "draft" || runStatus === "rejected")) && (
        <PreApprovalCheck unitId={unitId} start={start} end={end} stage="payroll" rows={rows} office={!contractPayroll} version={`${rows.length}|${rows.reduce((n, r) => n + r.totals.tDays, 0)}|${totals.net}`} />
      )}

      {/* Payroll approval workflow */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card p-3">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Payroll status</span>
          <span className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
            runStatus === "draft" && "bg-slate-500/15 text-slate-700 dark:text-slate-300",
            runStatus === "submitted" && "bg-amber-500/15 text-amber-800 dark:text-amber-300",
            runStatus === "approved" && (isProcessed ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : "bg-sky-500/15 text-sky-800 dark:text-sky-300"),
            runStatus === "rejected" && "bg-rose-500/15 text-rose-800 dark:text-rose-300",
          )}>
            {runStatus === "draft" && "Draft"}
            {runStatus === "submitted" && "Submitted — awaiting approval"}
            {runStatus === "approved" && (
              isProcessed
                ? <><CheckCircle2 className="h-3.5 w-3.5" /> Processed</>
                : <><CheckCircle2 className="h-3.5 w-3.5" /> Approved — awaiting processing</>
            )}
            {runStatus === "rejected" && <><XCircle className="h-3.5 w-3.5" /> Rejected</>}
          </span>
          {runStatus === "rejected" && run?.rejection_reason && (
            <span className="text-xs text-rose-700">Reason: {run.rejection_reason}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {sheet?.status !== "approved" && (
            <span className="text-xs text-amber-700">Approve attendance first to submit payroll.</span>
          )}
          {!isLoading && <WhyHint className="ml-0" why={whyPayrollLocked(payrollExceptions.length, rows.length)} />}
          {sheet?.status === "approved" && (runStatus === "draft" || runStatus === "rejected") && !canApprove && canSubmitPayroll && (
            <Button size="sm" onClick={() => transitionRun.mutate({ status: "submitted" })} disabled={transitionRun.isPending || isLoading || hasPayrollExceptions}>
              <Send className="mr-1.5 h-4 w-4" /> Submit for approval
            </Button>
          )}
          {sheet?.status === "approved" && runStatus !== "approved" && canApprove && (
            <>
              <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => transitionRun.mutate({ status: "approved" })} disabled={transitionRun.isPending || isLoading || hasPayrollExceptions}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setRejectOpen(true)} disabled={transitionRun.isPending}>
                <XCircle className="mr-1.5 h-4 w-4" /> Reject
              </Button>
            </>
          )}
          {runStatus === "submitted" && !canApprove && (
            <span className="text-xs text-muted-foreground">Awaiting payroll approver</span>
          )}
          {runStatus !== "draft" && invoiceLock && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-900 dark:text-amber-300"
            >
              <Lock className="h-3.5 w-3.5" /> Locked by invoice {invoiceLock}
            </span>
          )}
          {!isProcessed && (canReopenPayroll || canSubmitPayroll) && (runStatus === "approved" || (runStatus !== "draft" && !!invoiceLock)) && (
            <ReopenRequest target="payroll" unitId={unitId} start={start} end={end} invoiceNo={invoiceLock} />
          )}
          {runStatus === "approved" && !isProcessed && !canProcess && (
            <span className="text-xs text-muted-foreground">Approved · awaiting payroll processor</span>
          )}
          {runStatus === "approved" && !isProcessed && canProcess && (
            <>
              {holdDraft.size > 0 && (
                <span className="text-xs font-medium text-amber-700">{holdDraft.size} on hold</span>
              )}
              <Button
                size="sm"
                className="bg-violet-600 hover:bg-violet-700"
                onClick={() => setProcessOpen(true)}
                disabled={processRun.isPending || isLoading || hasPayrollExceptions || rows.length === 0}
              >
                <Banknote className="mr-1.5 h-4 w-4" /> Process payroll
              </Button>
            </>
          )}
          {isProcessed && !amendmentPending && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" /> Payroll processed
              {lastSnapshotVersion > 1 ? ` · v${lastSnapshotVersion}` : ""}
              {run?.payroll_processed_at ? ` · ${new Date(run.payroll_processed_at).toLocaleDateString("en-IN")}` : ""}
            </span>
          )}
          {isProcessed && canProcess && (
            <PrepareBankFile runId={run!.id} month={end.slice(0, 7)} next={!amendmentPending} />
          )}
          {amendmentPending && canProcess && (
            <Button
              size="sm"
              className="bg-indigo-600 hover:bg-indigo-700"
              onClick={() => setAmendReviewOpen(true)}
              disabled={processAmendment.isPending || isLoading || hasPayrollExceptions || rows.length === 0 || correctionUnknown}
              title={correctionUnknown ? "Reading what was decided for the guards on the client correction" : undefined}
            >
              <Banknote className="mr-1.5 h-4 w-4" /> Review &amp; process amendment v{sheetVersion}
            </Button>
          )}
        </div>
      </div>

      {amendmentPending && (
        <div className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-900 dark:text-indigo-300 print:hidden">
          <b>Attendance amendment v{sheetVersion} approved.</b> Payroll v{lastSnapshotVersion} is already paid — processing
          the amendment posts only the difference for the {amendmentDeltas.length} affected employee
          {amendmentDeltas.length === 1 ? "" : "s"} as arrears or recovery. Nothing already paid is reversed.
        </div>
      )}
      {amendmentStatus === "open" || amendmentStatus === "submitted" ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-300 print:hidden">
          An attendance amendment (v{sheetVersion}) is {amendmentStatus === "open" ? "being edited" : "awaiting approval"}.
          Payroll figures below still reflect the paid version until it is approved.
        </div>
      ) : null}

      <Dialog open={amendReviewOpen} onOpenChange={setAmendReviewOpen}>
        <DialogContent className="max-w-3xl sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Process payroll amendment v{sheetVersion}</DialogTitle>
            <DialogDescription>
              Only the employees below changed. Every head is posted on its own line — wage components as arrears or
              recovery, and each statutory head (ESI, EPF, PT, LWF) adjusted separately so the ESI, EPF and employer
              contribution registers stay correct. Their earlier pay sheet stays intact as v{lastSnapshotVersion}.
            </DialogDescription>
          </DialogHeader>
          {correction ? (
            <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs">
              Client correction {correction.correction_no}: {correction.reason}
              {leaveIds.size ? ` · ${leaveIds.size} guard${leaveIds.size === 1 ? "" : "s"} paid too much: decided to leave it, so nothing is taken back.` : ""}
            </p>
          ) : null}
          {amendmentDeltas.length === 0 ? (
            <p className="text-sm text-muted-foreground">No money changed — nothing to post.</p>
          ) : (
            <div className="max-h-[60vh] space-y-3 overflow-auto pr-1">
              {amendmentDeltas.map((d) => {
                const delta = Math.round((d.after.netPay - d.before.netPay) * 100) / 100;
                const earn = diffLines(d.earningsBefore, d.earningsAfter);
                const ded = diffLines(d.deductionsBefore, d.deductionsAfter);
                const emp = diffLines(d.employerBefore, d.employerAfter);
                const section = (
                  title: string,
                  lines: Array<{ name: string; before: number; after: number; delta: number }>,
                  totals: { before: number; after: number },
                  goodWhenUp: boolean,
                ) => (
                  <div className="rounded-xl border border-border/60">
                    <div className="flex items-center justify-between bg-muted/50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide">
                      <span>{title}</span>
                      <span className="tabular-nums">
                        {fmtINR(totals.before)} → {fmtINR(totals.after)}
                      </span>
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        {lines.length === 0 ? (
                          <tr><td className="px-3 py-1.5 text-muted-foreground">No change</td></tr>
                        ) : lines.map((l) => {
                          const good = goodWhenUp ? l.delta >= 0 : l.delta <= 0;
                          return (
                            <tr key={l.name} className="border-t border-border/40">
                              <td className="px-3 py-1.5">{l.name}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{fmtINR(l.before)}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums">{fmtINR(l.after)}</td>
                              <td className={cn(
                                "px-3 py-1.5 text-right font-semibold tabular-nums",
                                Math.abs(l.delta) < 0.005 ? "text-muted-foreground" : good ? "text-emerald-700" : "text-amber-700",
                              )}>
                                {l.delta >= 0 ? "+" : "−"}{fmtINR(Math.abs(l.delta))}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
                return (
                  <div key={d.candidateId} className="rounded-2xl border border-border/60 bg-card/60 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm">
                        <span className="font-semibold">{d.name}</span>
                        <span className="ml-1.5 text-xs text-muted-foreground">{d.employeeCode}</span>
                        <span className="ml-2 text-xs text-muted-foreground">
                          Paid days {d.before.paidDays} → {d.after.paidDays}
                        </span>
                      </div>
                      <div className={cn("text-sm font-semibold", delta >= 0 ? "text-emerald-700" : "text-rose-700")}>
                        Net {fmtINR(d.before.netPay)} → {fmtINR(d.after.netPay)}{" "}
                        <span className="text-xs uppercase tracking-wide">
                          ({delta >= 0 ? "+" : "−"}{fmtINR(Math.abs(delta))} {delta >= 0 ? "arrears" : "recovery"})
                        </span>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {section("Earnings (gross)", earn, { before: d.before.gross, after: d.after.gross }, true)}
                      {section("Employee deductions", ded, { before: d.before.totalDeductions, after: d.after.totalDeductions }, false)}
                      {section("Employer contributions", emp, { before: d.before.totalEmployer, after: d.after.totalEmployer }, true)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setAmendReviewOpen(false)}>Cancel</Button>
            <Button
              className="bg-indigo-600 hover:bg-indigo-700"
              onClick={() => processAmendment.mutate()}
              disabled={processAmendment.isPending || hasPayrollExceptions || correctionUnknown || (amendmentDeltas.length === 0 && !correction)}
            >
              {processAmendment.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {amendmentDeltas.length === 0 ? "Finish — nothing to post" : `Post difference for ${amendmentDeltas.length} employee${amendmentDeltas.length === 1 ? "" : "s"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>


      <Dialog open={!!releaseId} onOpenChange={(o) => { if (!o) setReleaseId(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Release held salary</DialogTitle>
            <DialogDescription>
              {releaseSlip ? `${releaseSlip.full_name} · ${fmtINR(Number(releaseSlip.net_pay) || 0)}. It will then be ready to pay in Payroll › Bank file.` : ""}
            </DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Reason for releasing" value={releaseNote} onChange={(e) => setReleaseNote(e.target.value)} placeholder="Why is it released? (required)" rows={2} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReleaseId(null)}>Cancel</Button>
            <Button onClick={() => releaseHold.mutate()} disabled={releaseHold.isPending || !releaseNote.trim() || !releaseSlip}>
              {releaseHold.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Release salary
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={processOpen} onOpenChange={setProcessOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Process payroll</DialogTitle>
            <DialogDescription>
              Attendance and payroll are approved and locked. Processing posts every line to its ledger.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-2xl border border-border/60 bg-muted/30 p-3 text-sm">
            <ProcessLineItem label="Employees to be paid" value={String(new Set(rows.filter((r) => r.wages && !holdDraft.has(r.id)).map((r) => r.id)).size)} />
            <ProcessLineItem label="On hold (excluded)" value={String(holdDraft.size)} />
            <ProcessLineItem label="Deductions → Deductions ledger" value={fmtINR(totals.deductions)} />
            <ProcessLineItem label="Employer contributions → Employer contributions ledger" value={fmtINR(totals.employerContrib)} />
            <ProcessLineItem label="Net payable" value={fmtINR(payableNet)} strong />
            {holdDraft.size > 0 && <ProcessLineItem label="Held back" value={fmtINR(totals.net - payableNet)} />}
          </div>
          {holdDraft.size > 0 && (
            <Textarea
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              placeholder="Reason for holding the excluded employees…"
              rows={2}
            />
          )}
          <p className="text-xs text-muted-foreground">
            After this, make the payment file in Payroll › Bank file. Salary slips for
            this unit will show <span className="font-semibold text-foreground">Paid</span> once processed.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setProcessOpen(false)}>Cancel</Button>
            <Button
              className="bg-violet-600 hover:bg-violet-700"
              onClick={() => processRun.mutate()}
              disabled={processRun.isPending || hasPayrollExceptions}
            >
              {processRun.isPending ? "Processing…" : "Process payroll"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Reject payroll</DialogTitle>
            <DialogDescription>Provide a reason so the submitter knows what to fix.</DialogDescription>
          </DialogHeader>
          <FormField label="Reason" required>
            <Textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="What must be corrected?" rows={4} />
          </FormField>
          <FormFooter
            onCancel={() => setRejectOpen(false)}
            onSubmit={() =>
              transitionRun.mutate({ status: "rejected", reason: rejectReason.trim() }, {
                onSuccess: () => { setRejectOpen(false); setRejectReason(""); },
              })
            }
            submitLabel="Reject payroll"
            destructive
            saving={transitionRun.isPending}
            disabledReason={!rejectReason.trim() && "Enter a reason first"}
          />
        </DialogContent>
      </Dialog>

      <div className="rounded-3xl border border-border/70 bg-card shadow-sm">
        <div className="overflow-x-auto overscroll-x-contain rounded-b-3xl [scrollbar-gutter:stable] [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/40 [&::-webkit-scrollbar-track]:bg-muted/30">
          <table
            data-payroll-register
            className="w-max min-w-full table-auto text-sm whitespace-nowrap"
          >
            <thead className="border-b border-border/60 bg-secondary/40">
              <tr className="text-left text-xs uppercase tracking-[0.16em] text-muted-foreground">
                {showHoldColumn && (
                  <th className="px-3 py-3 font-medium w-[44px]">
                    <input
                      type="checkbox"
                      aria-label="Include all employees"
                      disabled={isProcessed}
                      checked={holdDraft.size === 0}
                      ref={(el) => {
                        if (el) el.indeterminate = holdDraft.size > 0 && holdDraft.size < rows.length;
                      }}
                      onChange={(e) =>
                        setHoldDraft(e.target.checked ? new Set() : new Set(rows.map((r) => r.id)))
                      }
                      className="h-4 w-4 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </th>
                )}
                <th className="px-4 py-3 font-medium w-[60px]"></th>
                <th className="px-4 py-3 font-medium">Emp ID</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Designation</th>
                <th className="px-4 py-3 font-medium" title="Present duty days">P Days</th>
                {showExtraDutyDays && <th className="px-4 py-3 font-medium" title="Extra Duty expressed in duty days">ED Days</th>}
                {showPhDays && <th className="px-4 py-3 font-medium" title="Paid holiday days">PH Days</th>}
                <th className="px-4 py-3 font-medium" title="Total paid days (P + PH + ED)">Total Paid Days</th>
                {earningCols.map((n) => (
                  <th key={`h-e-${n}`} className="px-4 py-3 text-left font-medium" title={`Earned ${n}`}>{n}</th>
                ))}
                {additionCols.map((n) => (
                  <th key={`h-a-${n}`} className="px-4 py-3 text-left font-medium" title={`Employee addition: ${n}`}>{n}</th>
                ))}
                <th className="px-4 py-3 text-left font-medium" title="Sum of every earned wage line, including extra duty and paid holiday">Earned gross</th>
                {deductionCols.map((g) => (
                  <th key={`h-d-${g.header}`} className="px-4 py-3 text-left font-medium" title={g.names.join(", ")}>{g.header}</th>
                ))}
                <th className="px-4 py-3 text-left font-medium">Total deductions</th>
                <th className="px-4 py-3 text-left font-medium">Net pay</th>
                {employerCols.map((g) => (
                  <th key={`h-r-${g.header}`} className="px-4 py-3 text-left font-medium" title={g.names.join(", ")}>{g.header}</th>
                ))}
                {showEmployerCols && <th className="px-4 py-3 text-left font-medium">Employer cost</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {isLoading ? (
                <tr><td colSpan={registerColCount} className="px-4 py-10 text-center text-muted-foreground">Computing wages…</td></tr>
              ) : error ? (
                <tr><td colSpan={registerColCount} className="px-4 py-10 text-center text-destructive">{errorText(error, "Failed")}</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={registerColCount} className="px-4 py-10 text-center text-muted-foreground">No employees mapped to this unit.</td></tr>
              ) : pg.pageRows.map((r) => {
                const isHighlighted = highlightCandidate === r.id;
                const isExpanded = expandedRows.has(r.rowKey);
                return (
                <Fragment key={r.rowKey}>
                <tr
                  id={isHighlighted ? `payroll-row-${r.id}` : `payroll-row-${r.rowKey}`}

                  className={`hover:bg-muted/40 ${isHighlighted ? "bg-emerald-50 ring-2 ring-emerald-400 dark:bg-emerald-950/40" : ""}`}
                >
                  {showHoldColumn && (
                    <td className="px-3 py-3">
                      {isProcessed ? (
                        holdDraft.has(r.id) ? (
                          canProcess ? (
                            <Button size="sm" variant="outline" className="h-8 gap-1.5 text-amber-700 dark:text-amber-300" onClick={() => setReleaseId(r.id)} aria-label={`Release the held salary of ${r.name}`}>
                              <PauseCircle className="h-4 w-4" /> Release
                            </Button>
                          ) : (
                            <PauseCircle className="h-4 w-4 text-amber-600" aria-label="On hold" />
                          )
                        ) : (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Paid" />
                        )
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={`Include ${r.name} in payroll`}
                          checked={!holdDraft.has(r.id)}
                          onChange={() => toggleHold(r.id)}
                          className="h-4 w-4 cursor-pointer accent-primary"
                        />
                      )}
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={isExpanded ? `Collapse pay sheet for ${r.name}` : `Expand pay sheet for ${r.name}`}
                      onClick={() => {
                        setExpandedRows((current) => {
                          const next = new Set(current);
                          if (next.has(r.rowKey)) next.delete(r.rowKey);
                          else next.add(r.rowKey);
                          return next;
                        });
                      }}
                      className="h-7 w-7"
                    >
                      {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </Button>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">{r.employeeCode || "—"}</td>
                  <td className="px-4 py-3 font-medium">
                    <div className="flex items-center gap-2">
                      <span>{r.name}</span>
                      {r.wages && isProcessed && (
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          title="Download Form XVI wage slip"
                          aria-label={`Download wage slip for ${r.name}`}
                          onClick={() => downloadSlip(r)}
                          disabled={slipBusy !== null}
                          className="h-7 w-7 text-muted-foreground"
                        >
                          {slipBusy === r.rowKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                        </Button>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {r.designation}
                    {r.isReliever && (
                      <span
                        className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                        title="Marked as a reliever (Extra Duty only) line in attendance."
                      >
                        Reliever
                      </span>
                    )}
                    {!r.wages && (
                      <span className="ml-2 text-xs text-amber-600">
                        not on contract<WhyHint why={whyNotOnContract(r.designation)} />
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-left tabular-nums">{formatDutyDays(r.totals.pDays)}</td>
                  {showExtraDutyDays && <td className="px-4 py-3 text-left tabular-nums">{formatDutyDays(r.totals.otDays)}</td>}
                  {showPhDays && <td className="px-4 py-3 text-left tabular-nums">{formatDutyDays(r.totals.phDays)}</td>}
                  <td className="px-4 py-3 text-left tabular-nums font-medium">
                    {r.totals.tDays}
                    {r.notCounted?.days ? (
                      <span
                        className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                        title={`Worked above the fixed days — paid as Extra Duty (OT) (Fixed 26 — Sunday top-up): ${r.notCounted.dates.join(", ")}`}
                      >
                        {r.notCounted.days} as OT
                      </span>
                    ) : null}
                  </td>
                  {earningCols.map((n) => (
                    <td key={`${r.rowKey}-e-${n}`} className="px-4 py-3 text-left tabular-nums">
                      {r.wages ? fmtINR(lookupAmount(r.wages.components as NamedAmount[], n)) : "—"}
                    </td>
                  ))}
                  {additionCols.map((n) => (
                    <td key={`${r.rowKey}-a-${n}`} className="px-4 py-3 text-left tabular-nums">
                      {r.wages ? fmtINR(lookupAmount((r.wages as unknown as { additions?: NamedAmount[] }).additions, n)) : "—"}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-left font-medium">{r.wages ? fmtINR(r.wages.earnedGross) : "—"}</td>
                  {deductionCols.map((g) => (
                    <td key={`${r.rowKey}-d-${g.header}`} className="px-4 py-3 text-left tabular-nums">
                      {r.wages ? fmtINR(sumAmounts(r.wages.deductions as NamedAmount[], g.names)) : "—"}
                      {zeroWhy(r, g.names, "deductions")}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-left">{r.wages ? fmtINR(r.wages.totalDeductions) : "—"}</td>
                  <td className="px-4 py-3 text-left font-semibold text-emerald-700">
                    {r.wages ? fmtINR(r.wages.netPay) : "—"}
                    {(r.wages?.shortfall ?? 0) > 0 && (
                      <span
                        className="ml-2 whitespace-nowrap rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300"
                      >
                        Short {fmtINR(r.wages!.shortfall!)}<WhyHint why={whyShortfall(r.wages!.shortfall!)} />
                      </span>
                    )}
                  </td>
                  {employerCols.map((g) => (
                    <td key={`${r.rowKey}-r-${g.header}`} className="px-4 py-3 text-left tabular-nums">
                      {r.wages ? fmtINR(sumAmounts(r.wages.employerContributions as NamedAmount[], g.names)) : "—"}
                      {zeroWhy(r, g.names, "employerContributions")}
                    </td>
                  ))}
                  {showEmployerCols && (
                    <td className="px-4 py-3 text-left">{r.wages ? fmtINR(r.wages.employerCost) : "—"}</td>
                  )}
                </tr>
                {isExpanded && r.wages && r.resource && (
                  <tr key={`${r.rowKey}-detail`} className="bg-secondary/20">
                    <td colSpan={registerColCount} className="px-4 py-0">
                      <PaySheetPanel
                        r={r as unknown as PaySheetRow}
                        versions={snapshots.filter((s) => s.candidate_id === r.id)}
                        otherSitesFor={{ unitId, periodEnd: end, candidateId: r.id }}
                      />

                    </td>
                  </tr>
                )}
                </Fragment>

                );
              })}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="border-t border-border/60 bg-secondary/30 text-sm font-semibold">
                <tr>
                  {showHoldColumn && <td className="px-3 py-3" />}
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3" colSpan={3}>Totals</td>
                  <td className="px-4 py-3 text-left tabular-nums">{formatDutyDays(dutyTotals.pDays)}</td>
                  {showExtraDutyDays && <td className="px-4 py-3 text-left tabular-nums">{formatDutyDays(dutyTotals.otDays)}</td>}
                  {showPhDays && <td className="px-4 py-3 text-left tabular-nums">{formatDutyDays(dutyTotals.phDays)}</td>}
                  <td className="px-4 py-3 text-left tabular-nums">{formatDutyDays(dutyTotals.tDays)}</td>
                  {earningCols.map((n) => (
                    <td key={`f-e-${n}`} className="px-4 py-3 text-left tabular-nums">
                      {fmtINR(rows.reduce((s, r) => s + lookupAmount(r.wages?.components as NamedAmount[] | undefined, n), 0))}
                    </td>
                  ))}
                  {additionCols.map((n) => (
                    <td key={`f-a-${n}`} className="px-4 py-3 text-left tabular-nums">
                      {fmtINR(rows.reduce((s, r) => s + lookupAmount((r.wages as unknown as { additions?: NamedAmount[] } | null)?.additions, n), 0))}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-left">{fmtINR(totals.earnedGross)}</td>
                  {deductionCols.map((g) => (
                    <td key={`f-d-${g.header}`} className="px-4 py-3 text-left tabular-nums">
                      {fmtINR(rows.reduce((s, r) => s + sumAmounts(r.wages?.deductions as NamedAmount[] | undefined, g.names), 0))}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-left">{fmtINR(totals.deductions)}</td>
                  <td className="px-4 py-3 text-left text-emerald-700">{fmtINR(totals.net)}</td>
                  {employerCols.map((g) => (
                    <td key={`f-r-${g.header}`} className="px-4 py-3 text-left tabular-nums">
                      {fmtINR(rows.reduce((s, r) => s + sumAmounts(r.wages?.employerContributions as NamedAmount[] | undefined, g.names), 0))}
                    </td>
                  ))}
                  {showEmployerCols && <td className="px-4 py-3 text-left">{fmtINR(totals.employerCost)}</td>}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <DataPagination {...pg} />
      </div>


      <div id="payroll-deductions-section" className="scroll-mt-24">
        <DeductionsSection rows={rows as unknown as DeductionSourceRow[]} />
      </div>

      <div id="payroll-employer-contrib-section" className="scroll-mt-24">
        <EmployerContribSection rows={rows as unknown as DeductionSourceRow[]} />
      </div>
    </div>
  );
}

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  // Payroll registers can span hundreds of rows. Smooth-scrolling across that
  // distance shows several seconds of empty page between sections and looks
  // like the register has unmounted. Jump directly and let scroll-margin keep
  // the destination clear of the sticky admin header.
  if (el) el.scrollIntoView({ behavior: "auto", block: "start" });
}

// --------------------------------------------------------------------------
// Deductions breakdown: one row per employee with every deduction bucketed
// into EPF / ESI / PT / Uniform / GPAIP / Recruitment fee / Other, searchable
// by employee or by deduction head.
// --------------------------------------------------------------------------
type DeductionSourceRow = {
  id: string;
  employeeCode: string;
  name: string;
  designation: string;
  wages: {
    deductions: { name: string; amount: number }[];
    employerContributions?: { name: string; amount: number }[];
  } | null;
};


const DEDUCTION_BUCKETS = [
  { key: "epf", label: "EPF", re: /\b(epf|pf|provident)\b/i },
  { key: "esi", label: "ESI", re: /\besi(c)?\b/i },
  { key: "pt", label: "PT", re: /professional\s*tax|\bpt\b/i },
  { key: "uniform", label: "Uniform", re: /uniform|kit\b/i },
  { key: "gpaip", label: "GPAIP", re: /gpaip|group\s*personal\s*accident/i },
  { key: "recruitment", label: "Recruitment fee", re: /recruit/i },
] as const;

type BucketKey = (typeof DEDUCTION_BUCKETS)[number]["key"] | "other";

function bucketOf(name: string): BucketKey {
  for (const b of DEDUCTION_BUCKETS) if (b.re.test(name)) return b.key;
  return "other";
}

function DeductionsSection({ rows }: { rows: DeductionSourceRow[] }) {
  const [search, setSearch] = useState("");
  const [head, setHead] = useState<BucketKey | "all">("all");

  const people = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        employeeCode: string;
        name: string;
        designations: Set<string>;
        buckets: Record<string, number>;
        lines: { name: string; amount: number }[];
        total: number;
      }
    >();
    for (const r of rows) {
      if (!r.wages) continue;
      let p = map.get(r.id);
      if (!p) {
        p = {
          id: r.id,
          employeeCode: r.employeeCode,
          name: r.name,
          designations: new Set<string>(),
          buckets: {},
          lines: [],
          total: 0,
        };
        map.set(r.id, p);
      }
      if (r.designation && r.designation !== "—") p.designations.add(r.designation);
      for (const d of r.wages.deductions) {
        const amt = Math.round((Number(d.amount) || 0) * 100) / 100;
        if (!amt) continue;
        const clean = cleanLedgerName(d.name) || d.name;
        const key = bucketOf(clean);
        p.buckets[key] = Math.round(((p.buckets[key] ?? 0) + amt) * 100) / 100;
        p.lines.push({ name: clean, amount: amt });
        p.total = Math.round((p.total + amt) * 100) / 100;
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      (a.employeeCode || a.name).localeCompare(b.employeeCode || b.name),
    );
  }, [rows]);

  const deferredSearch = useDeferredValue(search);
  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return people.filter((p) => {
      if (head !== "all" && !(p.buckets[head] > 0)) return false;
      if (!q) return true;
      return matchesSearch(q, [p.name, p.employeeCode, ...p.designations, ...p.lines.map((l) => l.name)]);
    });
  }, [people, deferredSearch, head]);

  const colTotals = useMemo(() => {
    const t: Record<string, number> = { other: 0, total: 0 };
    for (const p of filtered) {
      for (const b of DEDUCTION_BUCKETS) t[b.key] = Math.round(((t[b.key] ?? 0) + (p.buckets[b.key] ?? 0)) * 100) / 100;
      t.other = Math.round((t.other + (p.buckets.other ?? 0)) * 100) / 100;
      t.total = Math.round((t.total + p.total) * 100) / 100;
    }
    return t;
  }, [filtered]);

  if (people.length === 0) return null;

  const chip = (key: BucketKey | "all", label: string, amount?: number) => (
    <button
      key={key}
      onClick={() => setHead(head === key ? "all" : key)}
      className={cn(
        "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
        head === key
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border/60 bg-background text-muted-foreground hover:bg-muted",
      )}
    >
      {label}
      {amount !== undefined && <span className="ml-1.5 tabular-nums opacity-80">{fmtINR(amount)}</span>}
    </button>
  );

  return (
    <div className="rounded-3xl border border-border/70 bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Deductions</div>
          <div className="mt-0.5 text-sm text-muted-foreground">
            {filtered.length} employee{filtered.length === 1 ? "" : "s"} · {fmtINR(colTotals.total)} total
          </div>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search employee, designation or deduction (EPF, ESI, PT…)"
          className="h-9 w-full rounded-xl border border-border/60 bg-background px-3 text-sm md:w-96"
        />
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border/60 px-4 py-3">
        {chip("all", "All")}
        {DEDUCTION_BUCKETS.map((b) => chip(b.key, b.label, colTotals[b.key] ?? 0))}
        {chip("other", "Other", colTotals.other)}
      </div>

      <div className="min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-gutter:stable]">
        <table className="ios-table min-w-[1000px] table-auto text-sm whitespace-nowrap">
          <thead className="border-b border-border/60 bg-secondary/40">
            <tr className="text-left text-xs uppercase tracking-[0.16em] text-muted-foreground">
              <th className="px-4 py-3 font-medium">Emp ID</th>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Designation</th>
              {DEDUCTION_BUCKETS.map((b) => (
                <th key={b.key} className="px-4 py-3 text-left font-medium">{b.label}</th>
              ))}
              <th className="px-4 py-3 text-left font-medium">Other</th>
              <th className="px-4 py-3 text-left font-medium">Total deduction</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={DEDUCTION_BUCKETS.length + 5} className="px-4 py-10 text-center text-muted-foreground">
                  No deductions match this search.
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr key={p.id} className="hover:bg-muted/40">
                  <td className="px-4 py-3 font-mono text-xs">{p.employeeCode || "—"}</td>
                  <td className="px-4 py-3 font-medium">{p.name}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {Array.from(p.designations).join(", ") || "—"}
                  </td>
                  {DEDUCTION_BUCKETS.map((b) => (
                    <td key={b.key} className="px-4 py-3 text-left tabular-nums">
                      {p.buckets[b.key] ? fmtINR(p.buckets[b.key]) : "—"}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-left tabular-nums">
                    {p.buckets.other ? fmtINR(p.buckets.other) : "—"}
                  </td>
                  <td className="px-4 py-3 text-left font-semibold tabular-nums">{fmtINR(p.total)}</td>
                </tr>
              ))
            )}
          </tbody>
          {filtered.length > 0 && (
            <tfoot className="border-t border-border/60 bg-secondary/30 text-sm font-semibold">
              <tr>
                <td className="px-4 py-3" colSpan={3}>Totals</td>
                {DEDUCTION_BUCKETS.map((b) => (
                  <td key={b.key} className="px-4 py-3 text-left tabular-nums">{fmtINR(colTotals[b.key] ?? 0)}</td>
                ))}
                <td className="px-4 py-3 text-left tabular-nums">{fmtINR(colTotals.other)}</td>
                <td className="px-4 py-3 text-left tabular-nums">{fmtINR(colTotals.total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}


function Stat({ label, value, tone, onClick }: { label: string; value: string; tone?: "emerald" | "amber"; onClick?: () => void }) {
  const cls = tone === "emerald" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-foreground";
  const inner = (
    <>
      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      <div className={`mt-1 text-xl font-semibold ${cls}`}>{value}</div>
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="rounded-2xl border border-border/60 bg-background px-4 py-3 text-left transition-colors hover:border-primary/60 hover:bg-muted/60"
      >
        {inner}
      </button>
    );
  }
  return <div className="rounded-2xl border border-border/60 bg-background px-4 py-3">{inner}</div>;
}

// --------------------------------------------------------------------------
// Employer contribution breakdown: one row per employee, columns derived from
// the actual contribution heads present (EPF, EPS, ESI, LWF, bonus, …), with
// the same search + head-chip filtering as the deductions section.
// --------------------------------------------------------------------------
function EmployerContribSection({ rows }: { rows: DeductionSourceRow[] }) {
  const [search, setSearch] = useState("");
  const [head, setHead] = useState<string>("all");

  const { people, heads } = useMemo(() => {
    const headSet = new Set<string>();
    const map = new Map<
      string,
      {
        id: string;
        employeeCode: string;
        name: string;
        designations: Set<string>;
        heads: Record<string, number>;
        total: number;
      }
    >();
    for (const r of rows) {
      const lines = r.wages?.employerContributions ?? [];
      if (!r.wages) continue;
      let p = map.get(r.id);
      if (!p) {
        p = { id: r.id, employeeCode: r.employeeCode, name: r.name, designations: new Set<string>(), heads: {}, total: 0 };
        map.set(r.id, p);
      }
      if (r.designation && r.designation !== "—") p.designations.add(r.designation);
      for (const l of lines) {
        const amt = Math.round((Number(l.amount) || 0) * 100) / 100;
        if (!amt) continue;
        const label = cleanLedgerName(l.name) || l.name;
        headSet.add(label);
        p.heads[label] = Math.round(((p.heads[label] ?? 0) + amt) * 100) / 100;
        p.total = Math.round((p.total + amt) * 100) / 100;
      }
    }
    return {
      people: Array.from(map.values())
        .filter((p) => p.total > 0)
        .sort((a, b) => (a.employeeCode || a.name).localeCompare(b.employeeCode || b.name)),
      heads: Array.from(headSet).sort((a, b) => a.localeCompare(b)),
    };
  }, [rows]);

  const deferredSearch = useDeferredValue(search);
  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return people.filter((p) => {
      if (head !== "all" && !(p.heads[head] > 0)) return false;
      if (!q) return true;
      return matchesSearch(q, [p.name, p.employeeCode, ...p.designations, ...Object.keys(p.heads)]);
    });
  }, [people, deferredSearch, head]);

  const colTotals = useMemo(() => {
    const t: Record<string, number> = { total: 0 };
    for (const p of filtered) {
      for (const h of heads) t[h] = Math.round(((t[h] ?? 0) + (p.heads[h] ?? 0)) * 100) / 100;
      t.total = Math.round((t.total + p.total) * 100) / 100;
    }
    return t;
  }, [filtered, heads]);

  if (people.length === 0) return null;

  const chip = (key: string, label: string, amount?: number) => (
    <button
      key={key}
      onClick={() => setHead(head === key ? "all" : key)}
      className={cn(
        "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
        head === key
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border/60 bg-background text-muted-foreground hover:bg-muted",
      )}
    >
      {label}
      {amount !== undefined && <span className="ml-1.5 tabular-nums opacity-80">{fmtINR(amount)}</span>}
    </button>
  );

  return (
    <div className="rounded-3xl border border-border/70 bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Employer contribution</div>
          <div className="mt-0.5 text-sm text-muted-foreground">
            {filtered.length} employee{filtered.length === 1 ? "" : "s"} · {fmtINR(colTotals.total)} total
          </div>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search employee, designation or head (EPF, ESI, LWF…)"
          className="h-9 w-full rounded-xl border border-border/60 bg-background px-3 text-sm md:w-96"
        />
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border/60 px-4 py-3">
        {chip("all", "All")}
        {heads.map((h) => chip(h, h, colTotals[h] ?? 0))}
      </div>

      <div className="min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-gutter:stable]">
        <table className="ios-table min-w-[900px] table-auto text-sm whitespace-nowrap">
          <thead className="border-b border-border/60 bg-secondary/40">
            <tr className="text-left text-xs uppercase tracking-[0.16em] text-muted-foreground">
              <th className="px-4 py-3 font-medium">Emp ID</th>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Designation</th>
              {heads.map((h) => (
                <th key={h} className="px-4 py-3 text-left font-medium">{h}</th>
              ))}
              <th className="px-4 py-3 text-left font-medium">Total contribution</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={heads.length + 4} className="px-4 py-10 text-center text-muted-foreground">
                  No employer contributions match this search.
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr key={p.id} className="hover:bg-muted/40">
                  <td className="px-4 py-3 font-mono text-xs">{p.employeeCode || "—"}</td>
                  <td className="px-4 py-3 font-medium">{p.name}</td>
                  <td className="px-4 py-3 text-muted-foreground">{Array.from(p.designations).join(", ") || "—"}</td>
                  {heads.map((h) => (
                    <td key={h} className="px-4 py-3 text-left tabular-nums">
                      {p.heads[h] ? fmtINR(p.heads[h]) : "—"}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-left font-semibold tabular-nums">{fmtINR(p.total)}</td>
                </tr>
              ))
            )}
          </tbody>
          {filtered.length > 0 && (
            <tfoot className="border-t border-border/60 bg-secondary/30 text-sm font-semibold">
              <tr>
                <td className="px-4 py-3" colSpan={3}>Totals</td>
                {heads.map((h) => (
                  <td key={h} className="px-4 py-3 text-left tabular-nums">{fmtINR(colTotals[h] ?? 0)}</td>
                ))}
                <td className="px-4 py-3 text-left tabular-nums">{fmtINR(colTotals.total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}


// --------------------------------------------------------------------------
// Pay sheet panel: full per-employee breakdown rendered INLINE under the row.
// Every figure comes from the computed wage result, so the lines always add
// up to Earned Gross (Overtime / Paid Holiday / formula lines included).
// No horizontal scrolling — sections stack and wrap responsively.
// --------------------------------------------------------------------------
type Line = { name: string; amount: number };

type PaySheetRow = {
  totals: { pDays: number; otDays: number; phDays: number; otherPaidDays: number; tDays: number };
  pt?: { source: string; state?: string | null; regionLabel?: string | null; otherGross?: number; otherPt?: number; otherSites?: string[]; allocated?: boolean } | null;
  wages: {
    baseDays: number;
    contractGross: number;
    earnedGross: number;
    totalDeductions: number;
    netPay: number;
    employerCost: number;
    totalEmployerContributions: number;
    components: Line[];
    deductions: Line[];
    employerContributions: Line[];
    billingAddOns?: Line[];
    totalBillingAddOns?: number;
    additions?: Line[];
  };
  resource: {
    components: Line[];
    benefits?: Line[] | null;
    deductions?: Line[] | null;
    employerContributions?: Line[] | null;
  };
};

const normName = (s: string) => payItemKey(s);

function contractLookup(items: Line[] | null | undefined, name: string): number | null {
  if (!items) return null;
  const t = normName(name);
  const matches = items.filter((i) => normName(i.name) === t);
  return matches.length ? matches.reduce((sum, item) => sum + (Number(item.amount) || 0), 0) : null;
}

function BreakdownSection({
  title,
  tone,
  lines,
  contractOf,
  totalLabel,
  totalContract,
  totalEarned,
  note,
}: {
  title: string;
  tone: "emerald" | "rose" | "violet" | "amber";
  lines: Line[];
  contractOf: (name: string) => number | null;
  totalLabel: string;
  totalContract: number | null;
  totalEarned: number;
  note?: (name: string) => string | null;
}) {
  const toneMap = {
    emerald: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    rose: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
    violet: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
    amber: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  } as const;
  const visible = mergePayItems(lines).filter((l) => Math.abs(Number(l.amount) || 0) > 0.004);
  return (
    <div className="overflow-hidden rounded-2xl border border-border/60 bg-background">
      <div className={`flex items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] ${toneMap[tone]}`}>
        <span>{title}</span>
        <span className="flex gap-6 text-[10px] tracking-normal">
          <span className="w-20 text-right normal-case">Contract</span>
          <span className="w-24 text-right normal-case">Earned ₹</span>
        </span>
      </div>
      <div className="divide-y divide-border/40">
        {visible.length === 0 ? (
          <div className="px-3 py-3 text-center text-xs text-muted-foreground">None applicable.</div>
        ) : (
          visible.map((l) => {
            const contract = contractOf(l.name);
            const hint = note?.(l.name);
            return (
              <div key={l.name} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate">
                  {l.name}
                  {hint && <span className="ml-1.5 text-[10px] text-muted-foreground">{hint}</span>}
                </span>
                <span className="w-20 shrink-0 text-right tabular-nums text-muted-foreground">
                  {contract == null ? "—" : contract.toFixed(2)}
                </span>
                <span className="w-24 shrink-0 text-right tabular-nums font-medium">
                  {(Number(l.amount) || 0).toFixed(2)}
                </span>
              </div>
            );
          })
        )}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-muted/40 px-3 py-2 text-xs font-semibold">
        <span className="min-w-0 flex-1 truncate uppercase tracking-wide">{totalLabel}</span>
        <span className="w-20 shrink-0 text-right tabular-nums text-muted-foreground">
          {totalContract == null ? "—" : totalContract.toFixed(2)}
        </span>
        <span className="w-24 shrink-0 text-right tabular-nums">{totalEarned.toFixed(2)}</span>
      </div>
    </div>
  );
}

type PaySheetVersion = {
  version: number;
  paid_days: number;
  gross: number;
  total_deductions: number;
  total_employer?: number;
  net_pay: number;
  posted_at: string;
  earnings?: { name: string; amount: number }[];
  deductions?: { name: string; amount: number }[];
  employer_contributions?: { name: string; amount: number }[];
};

/** Head-by-head Before → After (Δ) for one amendment version, per register. */
function VersionHeadDiff({ prev, curr }: { prev: PaySheetVersion; curr: PaySheetVersion }) {
  const groups = [
    { title: "Earnings", tone: "text-emerald-700", before: prev.earnings, after: curr.earnings },
    { title: "Deductions", tone: "text-rose-700", before: prev.deductions, after: curr.deductions },
    {
      title: "Employer contributions",
      tone: "text-violet-700",
      before: prev.employer_contributions,
      after: curr.employer_contributions,
    },
  ]
    .map((g) => ({ ...g, lines: diffLines(g.before, g.after).filter((l) => Math.abs(l.delta) > 0.004) }))
    .filter((g) => g.lines.length > 0);

  if (groups.length === 0) return null;

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-indigo-200/70 bg-background/70 p-2">
      <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-indigo-800">
        v{curr.version} adjustment breakup — applied head by head in the next payroll
      </div>
      {groups.map((g) => (
        <div key={g.title} className="overflow-hidden rounded-md border border-border/60">
          <div className={cn("flex items-center justify-between bg-muted/50 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em]", g.tone)}>
            <span>{g.title}</span>
            <span className="flex gap-4 tracking-normal">
              <span className="w-20 text-right normal-case">Before</span>
              <span className="w-20 text-right normal-case">After</span>
              <span className="w-20 text-right normal-case">Δ</span>
            </span>
          </div>
          <div className="divide-y divide-border/40">
            {g.lines.map((l) => (
              <div key={l.name} className="flex items-center justify-between gap-3 px-2 py-1 text-[11px]">
                <span className="min-w-0 flex-1 truncate">{l.name}</span>
                <span className="w-20 shrink-0 text-right tabular-nums text-muted-foreground">{l.before.toFixed(2)}</span>
                <span className="w-20 shrink-0 text-right tabular-nums">{l.after.toFixed(2)}</span>
                <span
                  className={cn(
                    "w-20 shrink-0 text-right font-semibold tabular-nums",
                    l.delta > 0 ? "text-emerald-700" : "text-rose-700",
                  )}
                >
                  {l.delta > 0 ? "+" : "−"}
                  {Math.abs(l.delta).toFixed(2)}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 bg-muted/30 px-2 py-1 text-[11px] font-semibold">
              <span className="min-w-0 flex-1 truncate uppercase tracking-wide">Net {g.title.toLowerCase()} change</span>
              <span className="w-20 shrink-0" />
              <span className="w-20 shrink-0" />
              <span className="w-20 shrink-0 text-right tabular-nums">
                {(() => {
                  const t = Math.round(g.lines.reduce((s, l) => s + l.delta, 0) * 100) / 100;
                  return `${t >= 0 ? "+" : "−"}${Math.abs(t).toFixed(2)}`;
                })()}
              </span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}


function PaySheetPanel({ r: row, versions = [], otherSitesFor }: { r: PaySheetRow; versions?: PaySheetVersion[]; otherSitesFor?: { unitId: string; periodEnd: string; candidateId: string } }) {
  // "Also worked at …" in the PT note is display-only, so it loads here, off
  // the payroll calculation's critical path, once the pay sheet is opened.
  const otherSitesQ = useQuery({
    queryKey: ["payroll-other-sites-worked", otherSitesFor?.unitId, otherSitesFor?.periodEnd, otherSitesFor?.candidateId],
    enabled: !!row.pt && !!otherSitesFor,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { unitId, periodEnd, candidateId } = otherSitesFor!;
      return (await fetchOtherSitesWorked([candidateId], unitId, periodEnd)).get(candidateId) ?? [];
    },
  });
  const r: PaySheetRow = row.pt && otherSitesQ.data ? { ...row, pt: { ...row.pt, otherSites: otherSitesQ.data } } : row;
  const w = r.wages;
  const contractComponents = [...(r.resource.components ?? []), ...(r.resource.benefits ?? [])];
  const contractGrossTotal = contractComponents.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const additions = w.additions ?? [];
  const additionsTotal = additions.reduce((s, a) => s + (Number(a.amount) || 0), 0);

  const dayChips = [
    { label: "Contract days", value: w.baseDays },
    { label: "Present", value: r.totals.pDays },
    { label: "Paid holiday", value: r.totals.phDays },
    { label: "Other paid", value: r.totals.otherPaidDays },
    { label: "Extra duty days", value: r.totals.otDays },
    { label: "Total paid days", value: r.totals.tDays },
  ];

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap gap-1.5">
        {dayChips.map((c) => (
          <span
            key={c.label}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background px-2.5 py-1 text-[11px]"
          >
            <span className="text-muted-foreground">{c.label}</span>
            <span className="font-semibold tabular-nums">{c.value}</span>
          </span>
        ))}
      </div>

      {versions.length > 1 && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-2.5">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-indigo-800">
            Pay sheet versions
          </div>
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-muted-foreground">
                <th className="px-2 py-1 text-left font-medium">Version</th>
                <th className="px-2 py-1 text-left font-medium">Settlement</th>
                <th className="px-2 py-1 text-right font-medium">Paid days</th>
                <th className="px-2 py-1 text-right font-medium">Gross</th>
                <th className="px-2 py-1 text-right font-medium">Deductions</th>
                <th className="px-2 py-1 text-right font-medium">Net</th>
                <th className="px-2 py-1 text-right font-medium">Posted</th>
              </tr>
            </thead>
            <tbody>
              {versions.map((v, i) => {
                const prev = versions[i - 1];
                const delta = prev ? Math.round((v.net_pay - prev.net_pay) * 100) / 100 : 0;
                return (
                  <tr key={v.version} className="border-t border-indigo-200/60">
                    <td className="px-2 py-1 font-semibold">
                      v{v.version}
                      {delta !== 0 && (
                        <span className={cn("ml-1.5 font-medium", delta > 0 ? "text-emerald-700" : "text-rose-700")}>
                          {delta > 0 ? "+" : "−"}{fmtINR(Math.abs(delta))}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1">
                      {i === 0 ? (
                        <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-800 dark:text-emerald-300">
                          Paid this period · wage slip issued
                        </span>
                      ) : (
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full px-2 py-0.5 font-medium",
                            delta >= 0 ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-rose-500/15 text-rose-800 dark:text-rose-300",
                          )}
                        >
                          {delta >= 0 ? "Arrear" : "Recovery"} · applied in next payroll
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">{v.paid_days}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{fmtINR(v.gross)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{fmtINR(v.total_deductions)}</td>
                    <td className="px-2 py-1 text-right font-semibold tabular-nums">{fmtINR(v.net_pay)}</td>
                    <td className="px-2 py-1 text-right text-muted-foreground">
                      {v.posted_at ? new Date(v.posted_at).toLocaleDateString("en-IN") : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {versions.slice(1).map((v, i) => (
            <VersionHeadDiff key={`diff-${v.version}`} prev={versions[i]} curr={v} />
          ))}

          <p className="mt-1.5 text-[11px] leading-relaxed text-indigo-900/80">
            The wage slip for this period stays frozen at <span className="font-semibold">v1</span> — the amount actually
            paid. The v2 difference is carried as an open arrear/recovery and will appear on the next month&rsquo;s payroll
            and wage slip, tagged &ldquo;previous period&rdquo;.
          </p>
        </div>
      )}



      <div className="grid gap-3 lg:grid-cols-2">
        <BreakdownSection
          title="Earnings"
          tone="emerald"
          lines={w.components}
          contractOf={(n) => contractLookup(contractComponents, n)}
          totalLabel="Earned gross"
          totalContract={contractGrossTotal}
          totalEarned={w.earnedGross}
        />
        <BreakdownSection
          title="Deductions"
          tone="rose"
          lines={w.deductions}
          contractOf={(n) =>
            // PT is never the contract's stored figure: it comes from the
            // Control Center slab for the client's state, gender and gross.
            /\bprofessional\s*tax\b|\bp\.?\s*tax\b|\bpt\b/i.test(n) && r.pt
              ? contractLookup(w.deductions, n)
              : contractLookup(r.resource.deductions, n)
          }
          totalLabel="Total deductions"
          totalContract={null}
          totalEarned={w.totalDeductions}
          note={(n) => {
            if (/\besi(c)?\b/i.test(n)) return "0.75% of earned gross − washing − conveyance";
            if (/\bprofessional\s*tax\b|\bp\.?\s*tax\b|\bpt\b/i.test(n)) {
              if (!r.pt) return null;
              if (r.pt.allocated) {
                const sites = r.pt.otherSites?.length ? ` Also worked at ${r.pt.otherSites.join(", ")}.` : "";
                return `One monthly PT per person — charged at the site where Pages charged it this month.${sites}`;
              }
              if (r.pt.source === "resolved" && ((r.pt.otherGross ?? 0) > 0 || (r.pt.otherSites?.length ?? 0) > 0)) {
                const sites = r.pt.otherSites?.length ? ` Also worked at ${r.pt.otherSites.join(", ")}.` : "";
                return (r.pt.otherGross ?? 0) > 0
                  ? `${r.pt.state ?? ""} slab on combined gross ${fmtINR(w.earnedGross + (r.pt.otherGross ?? 0))} minus ${fmtINR(r.pt.otherPt ?? 0)} PT already charged at other sites.${sites}`
                  : `Per ${r.pt.state ?? ""} slab.${sites} Other site not processed yet — PT there is reduced when processed after this one.`;
              }
              return r.pt.source === "resolved"
                ? `Per ${r.pt.state ?? ""} slab`
                : r.pt.source === "no_state"
                ? "Client state not set"
                : "No matching slab";
            }
            return null;
          }}
        />
        {additions.length > 0 && (
          <BreakdownSection
            title="Additions"
            tone="amber"
            lines={additions}
            contractOf={() => null}
            totalLabel="Total additions"
            totalContract={null}
            totalEarned={additionsTotal}
          />
        )}
        <BreakdownSection
          title="Employer contributions"
          tone="violet"
          lines={w.employerContributions}
          contractOf={(n) => contractLookup(r.resource.employerContributions, n)}
          totalLabel="Employer total"
          totalContract={null}
          totalEarned={w.totalEmployerContributions}
        />
        {(w.billingAddOns?.length ?? 0) > 0 && (
          <BreakdownSection
            title="Reliever & management fee (billed to client — not a contribution)"
            tone="amber"
            lines={w.billingAddOns ?? []}
            contractOf={(n) => contractLookup(r.resource.employerContributions, n)}
            totalLabel="Billing add-ons"
            totalContract={null}
            totalEarned={w.totalBillingAddOns ?? 0}
          />
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <SummaryCell label="Earned gross" value={w.earnedGross} />
        <SummaryCell label="Net pay" value={w.netPay} tone="emerald" />
        <SummaryCell label="CTC (employer cost)" value={w.employerCost} tone="amber" />
      </div>
    </div>
  );
}

function SummaryCell({ label, value, tone }: { label: string; value: number; tone?: "emerald" | "amber" }) {
  const cls = tone === "emerald" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-foreground";
  return (
    <div className="rounded-2xl border border-border/60 bg-background px-3 py-2">
      <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
      <div className={`mt-0.5 text-base font-semibold tabular-nums ${cls}`}>{fmtINR(value)}</div>
    </div>
  );
}



function ProcessLineItem({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("tabular-nums", strong ? "text-base font-semibold" : "font-medium")}>{value}</span>
    </div>
  );
}

/** The step after processing: the bank file, with how many people still miss bank details. */
function PrepareBankFile({ runId, month, next }: { runId: string; month: string; next: boolean }) {
  const { data: missing = 0 } = useMissingBankDetails(runId, true);
  return (
    <>
      {missing > 0 && (
        <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
          {missing} {missing === 1 ? "person misses" : "people miss"} bank details
        </span>
      )}
      <Button asChild size="sm" variant={next ? "default" : "outline"}>
        <Link to="/admin/payroll/bank-file" search={{ run: runId, month }}>
          <Landmark className="mr-1.5 h-4 w-4" /> Prepare bank file
        </Link>
      </Button>
    </>
  );
}
