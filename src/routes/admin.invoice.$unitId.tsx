import { clientGstin } from "@/lib/gstin";
import { WhyHint } from "@/components/WhyHint";
import { amendmentPending, whyCannotGenerate } from "@/lib/why";
import { PeriodStepBar } from "@/components/PeriodStepBar";
import { ReopenRequest } from "@/components/ReopenRequest";
import { allocateInvoicePresent, invoiceCapPool, invoicePresentLimit, invoicePoolStrength } from "@/lib/invoice-present-cap";
import { runExport, type ExportProgress } from "@/lib/export-progress";
import { unitPartyName } from "@/lib/unit-alias";
import { TempIdNotice } from "@/components/TempIdNotice";
import { InvoiceAttendanceCard } from "@/components/AttendanceCardSection";
import { CorrectionButton, CorrectionHistory } from "@/components/AttendanceCorrection";
import { resolveContractDesignation } from "@/lib/designation-match";
import { mergePayItems } from "@/lib/pay-item-names";
import { formatDutyQty, roundDutyDays } from "@/lib/duty-days";
import { fetchAttendedCandidateIds } from "@/lib/period-roster";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Download, Eye, FileCheck2, FileText, Loader2, RotateCcw, Upload } from "lucide-react";
import { useFileViewer } from "@/components/FileViewer";
import { z } from "zod";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import { TaxInvoiceScreen } from "@/components/TaxInvoiceScreen";
import type { TaxInvoiceData } from "@/components/TaxInvoiceSheet";
import { InvoiceExtraChargesCard, resolveExtraCharges, useInvoiceExtraCharges } from "@/components/InvoiceExtraCharges";
import { ArrearsBeforeFinalDialog, PendingArrearsPanel, usePendingArrears } from "@/components/PendingArrearsPanel";

import { supabase } from "@/integrations/supabase/client";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import {
  applyEpfBreakdownToWageComputation,
  applyEmployeeAdditions,
  applyLwfToWageComputation,
  applyPtToWageComputation,
  computeAttendanceTotals,
  computeWages,
  fmtINR,
  resolvePtAmount,
  type AttendanceCodeLike,
  type AttendanceEntryLike,
  type ContractResourceLike,
  normalizeOtEsi,
} from "@/lib/payroll-calc";
import { resolveLwf } from "@/lib/lwf-lookup";
import { writeXlsx } from "@/lib/csv-export";
import { buildMisSheet, loadMisDisabledCustomerIds, loadMisTemplateForCustomer, loadMisUnitValues } from "@/lib/mis-template";
import { loadPeriodExperienceMonths, onIncrementRate } from "@/lib/contract-gst";
import { misBillingLine, misExtraChargeRow } from "@/lib/mis-billing";
import { DOUBLE_SHIFT_LINE_KIND, exactDayRateFor, invoiceDutyBillingLines, splitInvoiceDuties } from "@/lib/invoice-duty-rates";
import { gstinStateCode } from "@/lib/gstin";
import { fetchAttendanceEntriesForPeriod } from "@/lib/attendance-fetch";
import { buildTallyVoucherRows, tallyBranchName, writeTallyBillingXlsx } from "@/lib/tally-billing";
import { normShift, shiftKey } from "@/lib/shift-resources";
import { applyRateRevisionsForPeriod, rateSegmentsForPeriod } from "@/lib/rate-revisions";
import { hydrateFormulasFromMaster } from "@/lib/contract-hydrate";
import { isPlacedAsOrdinaryLine, refreshBillingAddOns } from "@/lib/contract-billing-addons";
import { resolvePayrollDayCount } from "@/lib/payroll-days";
import { useOrgSettings } from "@/lib/org-settings";
import { finalInvoiceGrandTotal, invoiceDateLabel, isIntraStateSupply } from "@/lib/gst-tax";
import { supplierAddresses, resolveGstBillingBranch, taxSplit, useGstBillingBranches } from "@/lib/gst-billing";
import { logActivity } from "@/lib/activity-log";
import { useCurrentPermissions } from "@/lib/rbac";
import { PERIOD_STATUS_QK } from "@/lib/period-status";
import { INVOICE_SYNC_TOLERANCE } from "@/lib/finance-totals";
import { FINAL_INVOICE_QK, reopenFinalInvoice, useFinalInvoicesForUnits, unitPeriodKey } from "@/lib/final-invoice";
import { PreApprovalCheck } from "@/components/month-check/PreApprovalCheck";
import { checkInvoiceLines, type CheckInvoice } from "@/lib/pre-approval-check";
import { FinalInvoiceDialog, type FinalInvoiceTarget } from "@/components/FinalInvoiceDialog";
import { InvoicePaymentsCard } from "@/components/InvoicePayments";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_SPLIT,
  EXCLUDE,
  INVOICE_ED_UNITS,
  INVOICE_ITEMS,
  isSplit,
  loadOrgInvoiceSplit,
  OT_PART,
  withoutEmptyOtPart,
  totalsForPart,
  type InvoiceEdUnit,
} from "@/lib/invoice-split";
import { contractMonthlyBilling, invoiceMonthlyRateLabel } from "@/lib/contract-rate-display";
import { invoiceQueryFreshness } from "@/lib/invoice-query-freshness";
import { OldMonthGate } from "@/components/old-months/OldMonthGate";
import { ActiveClientBoundary } from "@/components/ActiveClientBoundary";
import { computeInvoiceUnit, contractHeadCounts, invoiceLineMath, invoicePartRows, invoiceUnitTaxable, unbilledInvoiceRows, loadFormulaMastersFor, loadInvoiceGlobals, loadInvoiceUnitData } from "@/lib/invoice-engine";
import { errorMessage, errorText } from "@/lib/form-copy";

/** Dated rates store wages only; Extra Duty settings always come from the contract line. */
function contractOtFields(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ["ot_basis", "ot_formula", "ot_multiplier", "ot_hourly_rate", "ot_hourly_esic", "ot_esi"]) if (k in r) out[k] = r[k];
  return out;
}

const searchSchema = z.object({
  start: z.string().date().catch(""),
  end: z.string().date().catch(""),
  candidate: z.string().optional(),
});

export const Route = createFileRoute("/admin/invoice/$unitId")({
  validateSearch: (s) => searchSchema.parse(s),
  // A link without a proper period opens the list instead of an error page.
  beforeLoad: ({ search }) => {
    if (!search.start || !search.end) throw redirect({ to: "/admin/invoice" });
  },
  head: () => ({ meta: [
    { title: "Client Invoice | Radiant Guard Services" },
    { name: "description", content: "Review client-period billing, attendance and the Radiant invoice rate breakdown." },
    { property: "og:title", content: "Client Invoice | Radiant Guard Services" },
    { property: "og:description", content: "Review client-period billing, attendance and the Radiant invoice rate breakdown." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: ActiveInvoicePage,
});

function ActiveInvoicePage() {
  const { unitId } = Route.useParams();
  const { end } = Route.useSearch();
  return (
    <OldMonthGate client={unitId} ym={end ? end.slice(0, 7) : null} what="invoice">
      <ActiveClientBoundary unitId={unitId}><PayrollUnitPage /></ActiveClientBoundary>
    </OldMonthGate>
  );
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Ledger names for one-off additions/deductions are stored as
// "<code> - <name> - <date>". Only the middle "<name>" segment is user-facing.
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
const hasConfiguredFormula = (item: { formulaExpression?: string | null }) =>
  !!String(item?.formulaExpression ?? "").trim();
/** ESI rows fall back to the statutory calc only when no formula is configured. */
const isStatutoryEsi = (item: { name?: unknown; formulaExpression?: string | null }) =>
  isEsiItem(item) && !hasConfiguredFormula(item);
const contractTotalAmount = (item: { name?: unknown; amount?: unknown }) =>
  isEsiItem(item) || isPtItem(item) ? 0 : Number(item.amount) || 0;

type RateCardItem = {
  name?: unknown;
  amount?: unknown;
  calcType?: string | null;
  percentage?: number | string | null;
  baseComponents?: { label: string; operator: "+" | "-" }[] | null;
  capAmount?: number | string | null;
  capFlatAmount?: number | string | null;
  formulaMode?: string | null;
  formulaExpression?: string | null;
};

/**
 * Full-month statutory ESI on the contract rate card (same maths the client
 * contract card uses): percentages / ceiling come from the configured ESI
 * rows, base is gross minus washing & conveyance.
 */
function contractEsiAmounts(resource: {
  components: RateCardItem[];
  benefits?: RateCardItem[];
  deductions?: RateCardItem[];
  employerContributions?: RateCardItem[];
}): { employee: number; employer: number } {
  const sum = (list: RateCardItem[] | undefined) =>
    (list ?? []).reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const gross = sum(resource.components) + sum(resource.benefits);
  const washing = (resource.components ?? [])
    .filter((c) => /\bwashing\b/i.test(String(c.name ?? "")))
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const conveyance = (resource.components ?? [])
    .filter((c) => /\bconveyance\b|\bconv\.?\b/i.test(String(c.name ?? "")))
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const base = Math.max(0, gross - washing - conveyance);
  const empItem = (resource.deductions ?? []).find(isEsiItem);
  const erItem = (resource.employerContributions ?? []).find(isEsiItem);
  const empPct = empItem && Number(empItem.percentage) > 0 ? Number(empItem.percentage) : 0.75;
  const erPct = erItem && Number(erItem.percentage) > 0 ? Number(erItem.percentage) : 3.25;
  const cap =
    (empItem && Number(empItem.capAmount) > 0 && Number(empItem.capAmount)) ||
    (erItem && Number(erItem.capAmount) > 0 && Number(erItem.capAmount)) ||
    21000;
  const eligible = base > 0 && base <= cap;
  return {
    employee: eligible ? Math.ceil(base * (empPct / 100)) : 0,
    employer: eligible ? Math.ceil(base * (erPct / 100)) : 0,
  };
}

/** Billing add-ons that sit after Total CTC on the contract rate card. */
// A reliever / fee placed as an ordinary line (earnings, contribution…) is not an add-on.
const isRelieverLine = (x: { name?: unknown }) => /reliever/i.test(String(x?.name ?? "")) && !isPlacedAsOrdinaryLine(x);
const isMgmtFeeLine = (x: { name?: unknown }) =>
  /management\s*fee|\bmgmt\s*fee\b/i.test(String(x?.name ?? "")) && !isPlacedAsOrdinaryLine(x);
const isBillingAddOn = (x: { name?: unknown }) => isRelieverLine(x) || isMgmtFeeLine(x);

/**
 * Contracted value per head per month = exactly the saved contract card's
 * FINAL BILLING RATE. The contract editor has already evaluated and saved all
 * formulas, caps and add-ons; invoices must consume those saved amounts and
 * must never independently recalculate them.
 */
function contractBillableMonthly(resource: {
  components: RateCardItem[];
  benefits?: RateCardItem[];
  deductions?: RateCardItem[];
  employerContributions?: RateCardItem[];
  roundOffFinal?: boolean;
  roundOffTotals?: Record<string, boolean>;
}): number {
  // Same helper as the contract card, so "Round off final billing rate"
  // gives the identical monthly value (and per-day rate) on the invoice.
  return contractMonthlyBilling(resource);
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

function PayrollUnitPage() {
  const { unitId } = Route.useParams();
  const { start, end, candidate: highlightCandidate } = Route.useSearch();
  const queryClient = useQueryClient();
  const tallyInvoiceInputRef = useRef<HTMLInputElement>(null);
  const [uploadingTallyInvoice, setUploadingTallyInvoice] = useState(false);
  const { can, canAction, isSuperAdmin } = useCurrentPermissions();
  const canUploadTallyInvoice = canAction("invoice", "upload_tally", "edit");
  const canFinaliseInvoice = canAction("invoice", "finalise", "edit");
  // Invoice numbers only exist once the invoice has been finalised.
  const finalInvoicesQ = useFinalInvoicesForUnits([unitId]);
  // Contract invoice-split rules: each part is its own invoice with its own number.
  const [activePart, setActivePart] = useState<string>("main");
  const finalInvoice = finalInvoicesQ.data?.get(unitPeriodKey(unitId, start, end, activePart)) ?? null;
  const [finalDialogOpen, setFinalDialogOpen] = useState(false);
  const [arrearsGateOpen, setArrearsGateOpen] = useState(false);
  const arrears = usePendingArrears(unitId, start, end);
  const periodDates = useMemo(() => buildDates(start, end), [start, end]);

  // Public-holiday credit, unit PH settings, WO-as-Present / exact-day-rate,
  // PT slabs, pincode ranges and LWF are all read by the shared invoice engine
  // inside the compute query below (the same reads the dashboard uses). The
  // page used to fetch each of them a second time just to gate that query.
  const { data: unit, isSuccess: unitReady, error: unitError, refetch: refetchUnit } = useQuery({
    // Own key: the payroll page caches a different unit shape under "payroll-unit".
    queryKey: ["invoice-unit", unitId],
    queryFn: async () => {
      await supabaseSessionReady();
      const { data: rawUnit, error: unitErr } = await supabase
        .from("units")
        .select(
          "id, code, name, real_name_source, customer_id, epf_cap_enabled, gst_number, zone, branch_sap_code, billing_address1, billing_address2, billing_city, billing_district, billing_state, billing_pincode, billing_country, pt_state" as never,
        )
        .eq("id", unitId)
        .maybeSingle();
      if (unitErr) throw unitErr;
      const data = (rawUnit ?? null) as {
        id: string;
        code: string | null;
        name: string | null;
        customer_id: string | null;
        epf_cap_enabled: boolean | null;
        gst_number: string | null;
        zone: string | null;
        branch_sap_code: string | null;
        billing_address1: string | null;
        billing_address2: string | null;
        billing_city: string | null;
        billing_district: string | null;
        billing_state: string | null;
        billing_pincode: string | null;
        billing_country: string | null;
      } | null;
      if (!data) return null;
      const [{ data: cust, error: custErr }, { data: gsts, error: gstErr }] = await Promise.all([
        supabase
          .from("customers")
          .select(
            "name, billing_address1, billing_address2, billing_city, billing_district, billing_state, billing_pincode, billing_country",
          )
          .eq("id", data.customer_id ?? "")
          .maybeSingle(),
        supabase
          .from("customer_gst_numbers")
          .select("gstin, state_name")
          .eq("customer_id", data.customer_id ?? ""),
      ]);
      if (custErr) throw custErr;
      if (gstErr) throw gstErr;
      const stateGstin = clientGstin(gsts ?? [], data.billing_state, data.gst_number);
      return {
        ...data,
        customer_name: cust?.name ?? "",
        customer: cust ?? null,
        gstin: stateGstin,
      };
    },
  });

  // Organizations marked "MIS not applicable" get no MIS download at all.
  const { data: misDisabledCustomers } = useQuery({
    queryKey: ["admin", "mis-disabled-customers"],
    queryFn: loadMisDisabledCustomerIds,
    staleTime: 5 * 60 * 1000,
  });
  const misApplicable = !misDisabledCustomers?.has(String(unit?.customer_id ?? ""));

  const { data: sheet, isPending: sheetPending, error: sheetError } = useQuery({
    queryKey: ["payroll-sheet", unitId, start, end],
    ...invoiceQueryFreshness,
    queryFn: async () => {
      await supabaseSessionReady();
      const { data, error } = await supabase
        .from("attendance_sheets" as never)
        .select("id, status, amendment_status, approved_at, tally_invoice_path, tally_invoice_name, tally_invoice_uploaded_at, invoice_review_note")
        .eq("unit_id", unitId)
        .eq("period_start", start)
        .eq("period_end", end)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as {
        id: string;
        status: string;
        amendment_status: string | null;
        approved_at: string | null;
        tally_invoice_path: string | null;
        tally_invoice_name: string | null;
        tally_invoice_uploaded_at: string | null;
        invoice_review_note: string | null;
      } | null;
    },
  });

  const unitState = (unit as { billing_state?: string | null } | null | undefined)?.billing_state ?? null;
  const unitPincode = (unit as { billing_pincode?: string | null } | null | undefined)?.billing_pincode ?? null;
  // Professional Tax / LWF follow the site's work state (`pt_state`, same as Pages'
  // PT state) when set; billing_state is only the invoicing address (e.g. head office).
  const { data, isLoading, error, refetch: refetchInvoice, isFetching: invoiceFetching } = useQuery({
    // Every input (unit PT state / EPF cap / PH, period contract flags, master
    // tables) is read inside the engine, so the key is just site + period.
    queryKey: ["invoice-compute", unitId, start, end],
    // Re-read saved attendance on opening, returning from another tab, or reconnecting.
    ...invoiceQueryFreshness,
    queryFn: async () => {
      await supabaseSessionReady();
      // Shared invoice engine: the dashboard runs this same calculation.
      // Reference data (codes, day bases, PT/LWF …) loads alongside the site
      // data; formula masters follow once the contract lines are known.
      const sourceP = loadInvoiceUnitData(unitId, start, end);
      const globalsP = loadInvoiceGlobals([], null, sourceP.then((s) => loadFormulaMastersFor(s.resources, s.revisions)));
      globalsP.catch(() => {});
      const source = await sourceP;
      const globals = await globalsP;
      // Exact-day-rate comes from the same period contract that priced the invoice.
      return { ...computeInvoiceUnit(source, globals), exactDayRate: source.exactDayRate };
    },
  });
  const exactDayRate = data?.exactDayRate ?? false;

  const billingMode = data?.billingMode ?? "man_days";
  const contractId = data?.contractId ?? null;
  const gstOption = data?.gstOption;
  const gstEnabled = gstOption !== "none";
  const { data: savedInvoiceSplit = DEFAULT_SPLIT, isSuccess: splitRead, error: splitError, refetch: refetchSplit } = useQuery({
    queryKey: ["org-invoice-split", unit?.customer_id ?? null, contractId, start],
    ...invoiceQueryFreshness,
    enabled: !!data && (!!contractId || !!unit?.customer_id),
    queryFn: () => loadOrgInvoiceSplit(unit?.customer_id ?? null, contractId, start),
  });
  // No blank OT tab: the OT invoice shows only when this period has OT duties (or an OT invoice was issued).
  const invoiceSplit = useMemo(() => {
    const hasOt = invoicePartRows(data?.rows ?? [], savedInvoiceSplit, OT_PART, billingMode).length > 0
      || !!finalInvoicesQ.data?.get(unitPeriodKey(unitId, start, end, OT_PART));
    return withoutEmptyOtPart(savedInvoiceSplit, hasOt);
  }, [savedInvoiceSplit, data, billingMode, finalInvoicesQ.data, unitId, start, end]);
  const splitActive = isSplit(invoiceSplit);
  // Quick switch: every duty line shown per day or per hour (amounts unchanged); saved on the period contract.
  const canEditContract = isSuperAdmin || canAction("contracts", "client_contracts", "edit");
  const [savingEdUnit, setSavingEdUnit] = useState(false);
  const setEdUnit = async (unitChoice: InvoiceEdUnit) => {
    if (!contractId || savingEdUnit) return;
    setSavingEdUnit(true);
    try {
      const res = await supabase
        .from("client_contracts")
        .update({ invoice_ed_unit: unitChoice } as never)
        .eq("id", contractId)
        .select("id");
      if (res.error) throw res.error;
      if (!res.data?.length) throw new Error("You don't have permission to change this contract");
      await queryClient.invalidateQueries({ queryKey: ["org-invoice-split"] });
      await queryClient.invalidateQueries({ queryKey: ["invoice-compute", unitId] });
      toast.success(unitChoice === "hours" ? "Invoice rates now shown per hour" : "Invoice rates now shown per day");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSavingEdUnit(false);
    }
  };
  useEffect(() => {
    if (!invoiceSplit.parts.some((p) => p.key === activePart)) setActivePart(invoiceSplit.parts[0]?.key ?? "main");
  }, [invoiceSplit, activePart]);
  const activePartLabel = invoiceSplit.parts.find((p) => p.key === activePart)?.label ?? null;
  const rows = useMemo(() => invoicePartRows(data?.rows ?? [], invoiceSplit, activePart, billingMode), [data, invoiceSplit, activePart, billingMode]);
  // Attendance is the source of truth: every duty on the sheet must be on the invoice. A person who worked here but
  // whose designation has no rate on this site's contract (no wages, or wages from elsewhere but no contract line)
  // would bill 0 - list them and block finalising until the contract or the attendance designation is corrected.
  const unbilledRows = useMemo(() => unbilledInvoiceRows(data?.rows ?? []), [data]);
  // Every invoice part of this site + period (one part unless the contract splits the invoice).
  const allParts = useMemo(
    () => (splitActive ? invoiceSplit.parts : [{ key: activePart, label: "" }]),
    [splitActive, invoiceSplit, activePart],
  );
  const finalisedParts = useMemo(
    () =>
      allParts.flatMap((p) => {
        const inv = finalInvoicesQ.data?.get(unitPeriodKey(unitId, start, end, p.key));
        return inv ? [{ key: p.key, label: p.label, invoice: inv }] : [];
      }),
    [allParts, finalInvoicesQ.data, unitId, start, end],
  );
  const pendingParts = useMemo(
    () => allParts.filter((p) => !finalInvoicesQ.data?.get(unitPeriodKey(unitId, start, end, p.key))),
    [allParts, finalInvoicesQ.data, unitId, start, end],
  );
  const dutyCheck = useMemo(() => {
    const all = data?.rows ?? [];
    const attendance = all.reduce((sum, r) => sum + Number((r as { payrollTotals?: { tDays?: number } }).payrollTotals?.tDays ?? r.totals.tDays ?? 0), 0);
    const billed = all.filter((r) => r.wages && r.resource).reduce((sum, r) => sum + Number(r.totals.tDays ?? 0), 0);
    // The client's final OT replaces our count on the bill only: show our own duties beside it.
    const ownOt = data?.clientOt ? data.clientOt.ours - data.clientOt.duties : 0;
    return { attendance: Math.round((attendance + ownOt) * 1000) / 1000, billed: Math.round(billed * 1000) / 1000, ownOt };
  }, [data]);
  const shiftHoursByDesignation = data?.shiftHoursByDesignation ?? new Map<string, number>();
  const billingDayBaseByDesignation =
    data?.billingDayBaseByDesignation ?? new Map<string, NonNullable<ContractResourceLike["payrollDayBase"]>>();


  useEffect(() => {
    if (!highlightCandidate || rows.length === 0) return;
    const el = document.getElementById(`invoice-row-${highlightCandidate}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightCandidate, rows.length]);



  const { data: orgSettings, isSuccess: orgReady, error: orgError, refetch: refetchOrg } = useOrgSettings();
  const { data: gstBranches = [], isSuccess: gstReady, error: gstError, refetch: refetchGst } = useGstBillingBranches();
  const supplierBranch = resolveGstBillingBranch(gstBranches, unitState, orgSettings, gstOption);
  const COMPANY_STATE = (supplierBranch?.stateName ?? orgSettings?.company_state ?? "Maharashtra").trim();
  const COMPANY_STATE_SHORT = COMPANY_STATE.slice(0, 4);
  const isIntraState = isIntraStateSupply(unitState, COMPANY_STATE, gstOption);

  // ---------------------------------------------------------------------
  // SIMPLIFIED INVOICE MODEL
  // Contracted invoice = full contract billable value for the designation
  //   (all salary components + employer contributions).
  // Payroll days       = the contract's payroll-day base for this period
  //   (e.g. 26 fixed, actual days, actual minus weekly off) — never hard-coded.
  // Actual invoice     = contracted / payroll days × days actually billed
  //   (T days = present + paid holidays + other paid + OT days).
  // 26 days billed on a 26-day base → exactly the contract amount.
  // 28 days billed on a 26-day base → contract / 26 × 28.
  // ---------------------------------------------------------------------

  const invoiceMathFor = (r: (typeof rows)[number]) =>
    invoiceLineMath(r, {
      unitId,
      unitCode: unit?.code,
      customerName: unit?.customer_name,
      billingMode,
      invoiceSplit,
      periodDates,
      shiftHoursByDesignation,
      billingDayBaseByDesignation,
      exactDayRate,
    });



  const billableFor = (r: (typeof rows)[number]): number => invoiceMathFor(r).actual;


  const totals = useMemo(() => {
    return rows.reduce(
      (acc, r) => {
        if (!r.wages) return acc;
        const m = invoiceMathFor(r);
        acc.actualTotal += m.actual;
        acc.tDays += r.totals.tDays;
        acc.otHours += r.totals.otHours;
        // Day base only from lines that bill here — roster lines with no duties at this site are left out.
        const billsHere = billingMode === "lumpsum" || billingMode === "man_months" || (r.totals.tDays ?? 0) > 0;
        if (billsHere) {
          if (m.payrollDays > 0) acc.payrollDayBases.add(Math.round(m.payrollDays * 100) / 100);
        }
        return acc;
      },
      { actualTotal: 0, tDays: 0, otHours: 0, payrollDayBases: new Set<number>() },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, billingMode, invoiceSplit, exactDayRate, periodDates, unit?.code, unit?.customer_name]);

  /** One row per designation and billing unit, preserving each priced line's quantity. */
  const designationRows = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        designation: string;
        headcount: number;
        billedDays: number;
        billedHours: number;
        unitLabel: string;
        perHour: number;
        contracted: number;
        actual: number;
      }
    >();
    for (const r of rows) {
      if (!r.wages) continue;
      // Hide roles with zero attendance — fixed-value contracts still show.
      if (billingMode !== "lumpsum" && billingMode !== "man_months" && (r.totals.tDays ?? 0) <= 0) continue;
      const m = invoiceMathFor(r);
      for (const item of m.billingLines) {
        const groupingRate = invoiceSplit.edLines === false ? m.unitRate : item.rate;
        const key = `${r.designationId ?? "__none__"}|${m.shiftHours}|${groupingRate}|${item.unitLabel}|${item.kind}|${r.rateWindowLabel ?? ""}`;
        const existing = map.get(key) ?? {
          key,
          designation: `${item.kind ? `${r.designation} · ${item.kind}` : r.designation}${r.rateWindowLabel ? ` (${r.rateWindowLabel})` : ""}`,
          headcount: 0, billedDays: 0, billedHours: 0,
          unitLabel: item.unitLabel, perHour: item.rate, contracted: 0, actual: 0,
        };
        existing.headcount += 1;
        const lineHours = item.kind === "Extra Duty" ? m.extraDutyHours : m.shiftHours;
        const days = item.unitLabel === "hrs" ? item.quantity / lineHours : item.quantity;
        existing.billedDays = roundDutyDays(existing.billedDays + days);
        existing.billedHours = Math.round((existing.billedHours + days * lineHours) * 100) / 100;
        existing.contracted = Math.round((existing.contracted + (item.kind === "Extra Duty" || item.kind === DOUBLE_SHIFT_LINE_KIND ? 0 : m.contracted * (r.rateWindowShare ?? 1))) * 100) / 100;
        existing.actual = Math.round((existing.actual + item.amount) * 100) / 100;
        if (invoiceSplit.edLines === false) {
          const quantity = item.unitLabel === "hrs" ? existing.billedHours : existing.billedDays;
          if (quantity > 0) existing.perHour = existing.actual / quantity;
        }
        map.set(key, existing);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.designation.localeCompare(b.designation));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, billingMode, invoiceSplit, exactDayRate, periodDates, unit?.code, unit?.customer_name]);


  // Contracted total = exactly the designation table's Contracted column, so tile, table rows and Totals agree.
  const contractedTotal = Math.round(designationRows.reduce((sum, d) => sum + d.contracted, 0) * 100) / 100;

  const GST_RATE = gstEnabled ? 18 : 0;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  // Configured extra charges for this unit + period (e.g. Technical Allowance).
  const { data: extraCharges = [], isSuccess: extrasReady, error: extrasError, refetch: refetchExtras } = useInvoiceExtraCharges(unitId, start, end);
  // A numbered invoice needs everything that decides its lines, parties and tax: not loaded is not the same as none.
  const splitReady = splitRead || (!!data && !contractId && unitReady && !unit?.customer_id);
  const billInfoReady = unitReady && !!unit && splitReady && orgReady && gstReady && extrasReady && arrears.isReady;
  const billInfoError = unitError ?? splitError ?? orgError ?? gstError ?? extrasError ?? arrears.error;
  const retryBillInfo = () => {
    for (const again of [refetchUnit, refetchSplit, refetchOrg, refetchGst, refetchExtras, arrears.refetch]) void again();
  };
  const billedTotal = r2(totals.actualTotal);
  const configuredExtras = resolveExtraCharges(extraCharges, billedTotal).filter((c) => c.enabled && (!splitActive || invoiceSplit.assign.extras === activePart));
  const configuredExtrasTotal = r2(configuredExtras.reduce((s, c) => s + c.amount, 0));
  const activeExtras = configuredExtras;
  const extrasTotal = configuredExtrasTotal;
  const taxableValue = r2(billedTotal + extrasTotal);
  // One Generate for the whole site + period: a split contract issues one numbered invoice per part (each valued
  // exactly as its tab, same as bulk generation), all from a single click. Unsplit sites keep the page value.
  const generateTargets = useMemo<FinalInvoiceTarget[]>(() => {
    const base = {
      unitId,
      unitLabel: unit?.name || unit?.code || "Site",
      customerId: unit?.customer_id ?? null,
      customerName: unit?.customer_name ?? "",
      billingState: unitState ?? null,
      periodStart: start,
      periodEnd: end,
    };
    if (!splitActive) return pendingParts.length ? [{ ...base, taxableValue, partKey: activePart, partLabel: null }] : [];
    if (!data) return [];
    const taxable = invoiceUnitTaxable(
      data,
      { unitId, unitCode: unit?.code, customerName: unit?.customer_name, invoiceSplit, exactDayRate },
      extraCharges,
    );
    return pendingParts.flatMap((p) => {
      const t = taxable.parts.find((x) => x.part === p.key)?.taxable ?? 0;
      return t > 0 ? [{ ...base, taxableValue: t, partKey: p.key, partLabel: p.label }] : [];
    });
  }, [unitId, unit, unitState, start, end, splitActive, pendingParts, taxableValue, activePart, data, invoiceSplit, exactDayRate, extraCharges]);
  // "Check before you generate": the priced lines of the invoices about to be issued, only while the dialog is open.
  const invoiceCheck = useMemo<CheckInvoice | null>(() => {
    if (!finalDialogOpen || !data) return null;
    const engine = invoiceUnitTaxable(data, { unitId, unitCode: unit?.code, customerName: unit?.customer_name, invoiceSplit, exactDayRate }, extraCharges);
    const fixedAmount = billingMode === "lumpsum" || billingMode === "man_months";
    const targets = generateTargets.map((t) => {
      const part = t.partKey ?? "main";
      return { part, label: t.partLabel ?? "", amount: t.taxableValue, extras: (splitActive ? engine.parts.find((p) => p.part === part) : engine.parts[0])?.extras ?? 0 };
    });
    return { targets, lines: targets.flatMap((t) => checkInvoiceLines(invoicePartRows(data.rows, invoiceSplit, t.part, billingMode), t.part, invoiceMathFor, fixedAmount)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finalDialogOpen, data, generateTargets, invoiceSplit, extraCharges, billingMode, exactDayRate, splitActive, unitId, unit?.code, unit?.customer_name]);
  const tax = taxSplit(taxableValue, isIntraState, gstOption);
  const cgstAmount = tax.cgst;
  const sgstAmount = tax.sgst;
  const igstAmount = tax.igst;
  const gstAmount = tax.total;
  const grandTotal = r2(taxableValue + gstAmount);
  // Issued final invoice vs today's computation (single-site invoices; a group invoice's value covers other sites too).
  const invoiceSyncGap =
    finalInvoice && data && !isLoading && (finalInvoice.site_count ?? 1) === 1 && finalInvoice.taxable_value != null
      ? (() => { const g = r2(taxableValue - Number(finalInvoice.taxable_value)); return Math.abs(g) >= INVOICE_SYNC_TOLERANCE ? g : null; })()
      : null;
  // The payable total is a whole rupee with a "Rounding Off" line, as on every invoice the accounts team issues; rates and lines stay exact.
  const roundedGrandTotal = finalInvoiceGrandTotal(taxableValue, gstAmount);
  const roundingOff = r2(roundedGrandTotal - grandTotal);

  // Printed tax invoice: one line per designation × hourly rate, billed on hours.
  const invoiceSheetData: TaxInvoiceData | null = useMemo(() => {
    // Hide roles with zero attendance from the printed invoice — fixed-value
    // (lumpsum / man_months) contracts still bill their contracted value.
    const billable = rows.filter(
      (r) =>
        r.wages &&
        r.resource &&
        (billingMode === "lumpsum" || billingMode === "man_months" || (r.totals.tDays ?? 0) > 0),
    );
    if (billable.length === 0) return null;
    const hsn = orgSettings?.default_hsn_sac ?? "";
    type Group = {
      designation: string;
      rateWindowLabel: string | null;
      monthly: number;
      payrollDays: number;
      billingDays: number;
      shiftHours: number;
      unitRate: number;
      unitLabel: string;
      quantity: number;
      amount: number;
      /** Contract role's printed Extra Duty line text ({monthly} = monthly rate). */
      edLabel: string | null;
    };
    const groups = new Map<string, Group>();
    for (const r of billable) {
      const m = invoiceMathFor(r);
      for (const item of m.billingLines) {
        const designation = item.kind ? `${r.designation} · ${item.kind}` : r.designation;
        const groupingRate = invoiceSplit.edLines === false ? m.unitRate : item.rate;
        const key = `${designation}|${groupingRate}|${item.unitLabel}|${m.shiftHours}|${m.payrollDays}|${r.rateWindowLabel ?? ""}`;
        const g = groups.get(key) ?? {
          designation, rateWindowLabel: r.rateWindowLabel ?? null, monthly: m.contracted, payrollDays: m.payrollDays, billingDays: m.billingDays,
          shiftHours: m.shiftHours, unitRate: item.rate, unitLabel: item.unitLabel,
          quantity: 0, amount: 0,
          edLabel: item.kind === "Extra Duty" ? (r.resource?.invoiceEdLabel?.trim() || null) : null,
        };
        g.quantity = roundDutyDays(g.quantity + item.quantity);
        g.amount = r2(g.amount + item.amount);
        if (invoiceSplit.edLines === false && g.quantity > 0) g.unitRate = g.amount / g.quantity;
        groups.set(key, g);
      }
    }
    const list = Array.from(groups.values());
    // Days and hours are never added together: a day line beside an hourly OT line prints both totals.
    const lineQty = (hours: boolean) => roundDutyDays(list.filter((g) => (g.unitLabel === "hrs") === hours).reduce((s, g) => s + g.quantity, 0));
    // Only extra lines counted in duties/hours add to the total quantity (a lump-sum arrears line is not a duty).
    const extraQtyIn = (unit: "duty" | "hrs") =>
      activeExtras.reduce((n, c) => n + (c.calcMode !== "percent" && (c.perLabel || "Duty").trim().toLowerCase().replace(/s$/, "") === unit.replace(/s$/, "") ? c.quantity : 0), 0);
    const totalDuties = lineQty(false) + extraQtyIn("duty");
    const totalHours = lineQty(true) + extraQtyIn("hrs");
    // The bill month is the month the period ends in, as in the final invoice number.
    const monthIdx = Number(end.split("-")[1]) - 1;
    const monthAbbr = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"][monthIdx] ?? "";
    return {
      invoiceNumber:
        finalInvoice?.invoice_no ??
        `PROVISIONAL ${monthAbbr}${end.slice(2, 4)} ${(unit?.code ?? "UNIT").toUpperCase()}${splitActive && activePartLabel ? ` · ${activePartLabel}` : ""}`,
      // An issued invoice carries its own invoice date; a draft shows the period end.
      invoiceDate: invoiceDateLabel(finalInvoice?.invoice_date || end),
      periodLabel: `${start.split("-").reverse().join("-")} To ${end.split("-").reverse().join("-")}`,
      company: {
        name: orgSettings?.company_name ?? "",
        ...supplierAddresses(supplierBranch, orgSettings),
        gstin: supplierBranch?.gstin ?? orgSettings?.company_gstin ?? "",
        stateName: COMPANY_STATE,
        stateCode: supplierBranch?.stateCode ?? orgSettings?.company_state_code ?? "",
        cin: orgSettings?.cin ?? "",
        pan: orgSettings?.pan ?? "",
        email: orgSettings?.email ?? "",
        phone: orgSettings?.phone ?? "",
        bankName: orgSettings?.bank_name ?? "",
        bankAccountNo: orgSettings?.bank_account_no ?? "",
        bankBranch: orgSettings?.bank_branch ?? "",
        bankIfsc: orgSettings?.bank_ifsc ?? "",
        supplierType: orgSettings?.supplier_type ?? "",
        msmeUdyamNo: orgSettings?.msme_udyam_no ?? "",
        pfNumber: orgSettings?.pf_number ?? "",
        esicNumber: orgSettings?.esic_number ?? "",
        declaration: orgSettings?.invoice_declaration ?? "",
        note: orgSettings?.invoice_note ?? "",
      },
      party: {
        name: unitPartyName(unit as never),
        addressLines: [
          unit?.billing_address1 ?? unit?.customer?.billing_address1 ?? "",
          unit?.billing_address2 ?? unit?.customer?.billing_address2 ?? "",
          [
            unit?.billing_city ?? unit?.customer?.billing_city,
            unit?.billing_district ?? unit?.customer?.billing_district,
            unit?.billing_pincode ?? unit?.customer?.billing_pincode,
          ].filter(Boolean).join(", "),
        ],
        gstin: unit?.gstin ?? "",
        stateName: unitState ?? "",
        stateCode: gstinStateCode(unit?.gstin ?? "") || "",
      },
      lines: [
        ...list.map((g, i) => ({
          id: `${g.designation}-${i}`,
          description:
            g.rateWindowLabel && !g.designation.includes("· Extra Duty") && g.unitLabel !== "hrs"
              ? `${g.designation} @ Rs. ${g.monthly.toFixed(2)} Rate ${g.payrollDays} Days (${g.rateWindowLabel})`
              : g.rateWindowLabel
              ? `${g.designation} @ Rs. ${g.unitRate.toFixed(2)} Per ${g.unitLabel === "hrs" ? "Hour" : "Duty"} (${g.rateWindowLabel})`
              : g.edLabel
              ? g.edLabel.replace(/\{monthly\}/g, g.monthly.toFixed(2))
              : g.designation.includes("· Extra Duty") && g.unitLabel === "hrs"
              ? `${g.designation} @ Rs. ${g.unitRate.toFixed(2)} Per Hour`
              : g.unitLabel === "hrs"
              ? `${g.designation} @ Rs. ${g.unitRate.toFixed(2)} Per Hour for ${g.payrollDays} Days For ${String(g.shiftHours).padStart(2, "0")} Hrs Duty`
              : g.designation.includes("· Extra Duty") || invoiceSplit.perDutyLabel === true
                ? `${g.designation} @ Rs. ${g.unitRate.toFixed(2)} Per Duty`
                : `${g.designation} @ Rs. ${invoiceMonthlyRateLabel(g.monthly)} for ${Number(g.billingDays.toFixed(2))} Days`,
          hsnSac: hsn,
          quantityLabel: `${formatDutyQty(g.quantity)} ${g.unitLabel === "hrs" ? "hrs" : "Duty"}`,
          screen: {
            description: !g.rateWindowLabel && !g.edLabel && g.unitLabel !== "hrs" && !g.designation.includes("· Extra Duty") && invoiceSplit.perDutyLabel !== true
              ? `${g.designation} @ Rs ${invoiceMonthlyRateLabel(g.monthly)}/-` : undefined,
            quantityLabel: g.unitLabel === "hrs" ? undefined : formatDutyQty(g.quantity),
          },
          rate: g.unitRate,
          per: g.unitLabel === "hrs" ? "hrs" : "Duty",
          amount: g.amount,
        })),
        // Configured additional charges print as their own invoice lines.
        ...activeExtras.map((c) => ({
          id: c.id,
          description: c.description,
          hsnSac: c.hsnSac || hsn,
          quantityLabel: c.calcMode === "percent" ? `${c.percent}%` : `${c.quantity}`,
          rate: c.rate,
          per: c.calcMode === "percent" ? "%" : c.perLabel,
          amount: c.amount,
        })),
      ],
      totalQuantityLabel:
        // Duties and hours side by side have no common total, so the cell stays empty.
        totalDuties > 0 && totalHours > 0 ? "" : totalHours > 0 ? `${formatDutyQty(totalHours)} hrs` : `${formatDutyQty(totalDuties)} Duty`,
      screen: {
        invoiceDate: fmtPretty(finalInvoice?.invoice_date || end),
        totalQuantityLabel: [totalDuties > 0 || totalHours <= 0 ? `${formatDutyQty(totalDuties)} Duty` : "", totalHours > 0 ? `${formatDutyQty(totalHours)} hrs` : ""].filter(Boolean).join(" + "),
      },
      taxableValue,
      gstEnabled,
      cgstRate: GST_RATE / 2,
      sgstRate: GST_RATE / 2,
      cgst: cgstAmount,
      sgst: sgstAmount,
      igstRate: isIntraState ? 0 : GST_RATE,
      igst: igstAmount,
      roundingOff,
      grandTotal: roundedGrandTotal,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, invoiceSplit, billingMode, exactDayRate, periodDates, orgSettings, supplierBranch, unit, unitState, activeExtras, billedTotal, taxableValue, cgstAmount, sgstAmount, igstAmount, isIntraState, gstEnabled, roundingOff, roundedGrandTotal, start, end, finalInvoice, splitActive, activePartLabel]);


  /**
   * Manpower-wise MIS export — exactly the client MIS workbook layout
   * (Sr. No … Grand Total). Every value is pulled from the open client's own
   * roster, contract rate card and approved attendance for this period.
   */
  const exportMisFormat = async (progress: ExportProgress) => {
    if (error || !data) {
      toast.error("The invoice could not be calculated. Retry before exporting.");
      return false;
    }
    const dmy = (iso: string | null | undefined) => {
      const s = String(iso ?? "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
      const [y, m, d] = s.split("-");
      return `${d}-${m}-${y}`;
    };
    const monthAbbr = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
    const [ys, ms] = start.split("-").map(Number);
    const fyEnd = (ms >= 4 ? ys : ys - 1) + 1;
    // Only a finalised invoice has a number; plain exports leave it blank.
    void fyEnd;
    const invoiceNo = finalInvoice?.invoice_no ?? "";
    const entity = orgSettings?.company_name || "Radiant";
    const siteLabel = unit?.name || unit?.code || "";
    const clientLabel = unit?.customer_name ?? "";
    // The client's own MIS prints "<entity>, <branch>". Avoid repeating the client
    // name when the site name already carries it.
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const branchName =
      clientLabel && !norm(siteLabel).includes(norm(clientLabel))
        ? [clientLabel, siteLabel].filter(Boolean).join(", ")
        : siteLabel;
    const stateName = unit?.billing_state ?? "";
    const sapCode = (unit as { branch_sap_code?: string | null } | null | undefined)?.branch_sap_code ?? "";
    const zone = (unit as { zone?: string | null } | null | undefined)?.zone ?? "";
    const monthDays = periodDates.length;

    // Columns, order and headings come from the organization's MIS format
    // (Control Center → MIS); custom columns print the value saved for this site.
    const template = await loadMisTemplateForCustomer(unit?.customer_id ?? null);
    const unitValues = template ? await loadMisUnitValues(template.id, [unitId]) : undefined;

    const incrementMonths = (await loadPeriodExperienceMonths([{ unitId, periodStart: start, periodEnd: end }])).get(unitId);
    const billable = rows.filter((r) => r.wages && r.resource);
    const sourceRows = billable.map((r, i) => {
      const m = invoiceMathFor(r);
      // Everything below comes straight from the invoice: the per-duty rate the
      // invoice bills, and Extra Duty at that very same rate.
      const line = misBillingLine({
        perDay: m.perDay,
        billedDays: m.billedDays ?? 0,
        otDays: r.totals.otDays ?? 0,
        total: m.actual,
        intraState: isIntraState,
        gstOption,
        maxWorkingDays: r.invoicePresentCap || m.dutySplit ? null : m.billingDays,
        extraDutyRate: m.extraDutyRate,
      });

      const otDays = line.otDays;
      const workingDays = line.workingDays;
      const otHours = otDays;
      // "OT Rate (Per Hour)": the invoice's per-duty rate divided by the clock
      // hours one Extra Duty stands for.
      const otRate = r2(line.otRate / (m.extraDutyHours > 0 ? m.extraDutyHours : 8));
      const otAmount = line.otAmount;
      const regular = line.regularBilling;
      const otBilling = line.otBilling;
      const totalBilling = line.totalBilling;
      const { cgst, sgst, igst } = line;
      // Annexure sheets split duties between staff on the starting rate and
      // staff who have completed the contract's service limit (incremented rate).
      const hasIncrement = onIncrementRate(r.joiningDate, start, incrementMonths);
      return {
        unitId,
        values: {
          sr_no: i + 1,
          invoice_no: invoiceNo,
          invoice_date: dmy(finalInvoice?.invoice_date || end),
          emp_code: r.employeeCode,
          employee_name: r.name,
          regular_reliever: r.isRegular ? "Regular" : "Reliever",
          doj: dmy(r.joiningDate),
          entity,
          designation: `${r.designation} @ (${m.shiftHours})`,
          branch_name: branchName,
          state: stateName,
          branch_sap_code: sapCode,
          zone,
          month_days: monthDays,
          month_rate: m.payrollDays,
          billing_rate: r2(m.contracted),
          billing_rate_per_day: m.perDay,
          ot_rate: otRate,
          working_days: workingDays,
          ot_duties: otDays,
          ot_amount: otAmount,
          working_days_billing_with_ot: r2(regular + otBilling),
          total_regular_billing: regular,
          ot_billing: otBilling,
          total_billing: totalBilling,
          cgst,
          sgst,
          igst,
          grand_total: r2(totalBilling + line.gstTotal),
          // Billing-annexure fields (site-summary formats)
          cli_id: unit?.code ?? "",
          vendor_name: entity,
          district: unit?.billing_district ?? unit?.billing_city ?? "",
          pin_code: unit?.billing_pincode ?? "",
          address: [unit?.billing_address1, unit?.billing_address2].filter(Boolean).join(", "),
          gst_no: unit?.gst_number ?? "",
          invoice_month: `${dmy(start)} To ${dmy(end)}`,
          sg_count: 1,
          regular_rate: r2(m.contracted),
          increment_rate: hasIncrement ? r2(m.contracted) : 0,
          regular_duties: hasIncrement ? 0 : workingDays,
          increment_duties: hasIncrement ? workingDays : 0,
          regular_ot_hours: hasIncrement ? 0 : otHours,
          increment_ot_hours: hasIncrement ? otHours : 0,
          service_charge_claimed: totalBilling,
          gst_18: line.gstTotal,
          invoice_value: r2(totalBilling + line.gstTotal),
          total_duties: roundDutyDays(workingDays + otDays),
          total_ot_hours: otHours,
          remarks: "",
          sg_rate: r2(m.contracted),
          worked_days: roundDutyDays(workingDays + otDays),
          service_start_date: dmy(start),
          service_end_date: dmy(end),
          basic_billing_claimed: totalBilling,
        },
      };
    });

    // Extra charges are part of the invoice, so they get their own rows and the totals agree.
    const site = sourceRows[0]?.values;
    if (site) {
      for (const c of activeExtras) {
        if (c.amount) sourceRows.push({ unitId, values: { ...misExtraChargeRow(site, c, { intraState: isIntraState, gstOption }), sr_no: sourceRows.length + 1 } as never });
      }
    }

    const sheet = buildMisSheet({ template, sourceRows, unitValues });

    await writeXlsx({
      filename: `MIS_${(unit?.code || unitId).toUpperCase()}_${start}_to_${end}${splitActive && activePartLabel ? `_${activePartLabel.replace(/[^A-Za-z0-9]+/g, "-")}` : ""}`,
      rows: sheet.rows,
      columns: sheet.columns,
    }, progress);
  };

  const exportTallyBilling = async (progress: ExportProgress) => {
    if (!unit) return false;
    if (error || !data) {
      toast.error("The invoice could not be calculated. Retry before exporting.");
      return false;
    }
    // Service type of the contract that priced THIS period (not today's active one).
    const { data: periodContract } = contractId
      ? await supabase.from("client_contracts").select("service_type_id").eq("id", contractId).maybeSingle()
      : { data: null };
    const serviceTypeId = periodContract?.service_type_id ?? null;
    let serviceTypeName = "Security Guard";
    if (serviceTypeId) {
      const { data: serviceType } = await supabase
        .from("service_types")
        .select("name")
        .eq("id", serviceTypeId)
        .maybeSingle();
      if (serviceType?.name) serviceTypeName = String(serviceType.name);
    }

    const headCounts = contractHeadCounts(data.resources);
    const lines = rows
      .filter((row) => row.wages && row.resource)
      .flatMap((row) => {
        const math = invoiceMathFor(row);
        const role = {
          branch: tallyBranchName(unit.name ?? "", unit.customer_name ?? ""), designation: String(row.designation ?? ""), shiftHours: math.shiftHours,
          headCount: headCounts.get(shiftKey(String(row.designationId ?? ""), math.shiftHours)) ?? null,
        };
        if (billingMode === "lumpsum") {
          return [{ qty: 1, rate: math.actual, amount: math.actual, monthly: math.contracted, ...role }];
        }
        return math.billingLines.map((item) => ({
          qty: item.quantity, rate: item.rate, amount: item.amount, monthly: math.contracted, ...role, kind: item.kind, unitLabel: item.unitLabel,
        }));
      })
      .filter((line) => line.amount > 0);

    if (lines.length === 0) {
      toast.error("No billable rows for this period yet.");
      return false;
    }
    const stateCode = gstinStateCode(unit.gstin ?? "") || "00";
    await progress.step("Saving the file");
    await writeTallyBillingXlsx(
      `Billing File_${end}_${(unit.code || unitId).toUpperCase()}_${stateCode}${splitActive && activePartLabel ? `_${activePartLabel.replace(/[^A-Za-z0-9]+/g, "-")}` : ""}`,
      buildTallyVoucherRows({
        unit,
        companyState: COMPANY_STATE,
        periodStart: start,
        periodEnd: end,
        serviceTypeName,
        ot: activePart === "ed",
        // Once issued, the voucher carries the final invoice's own date.
        voucherDate: finalInvoice?.invoice_date,
        lines,
        gstOption,
        // Same GST type, extra charges and rounded total as the printed invoice.
        intraState: isIntraState,
        extraCharges: activeExtras.map((c) => ({ description: c.description, amount: c.amount })),
        grandTotal: roundedGrandTotal,
      }),
    );
  };

  const [editingReviewNote, setEditingReviewNote] = useState(false);
  const [reviewNoteDraft, setReviewNoteDraft] = useState("");
  const [savingReviewNote, setSavingReviewNote] = useState(false);
  /** Note on how this invoice differs from the client's real invoice (attendance_sheets.invoice_review_note). */
  const saveReviewNote = async (text: string) => {
    if (!sheet?.id || !canUploadTallyInvoice) return;
    const note = text.trim() || null;
    setSavingReviewNote(true);
    try {
      const { error: updateError } = await supabase
        .from("attendance_sheets" as never)
        .update({ invoice_review_note: note } as never)
        .eq("id", sheet.id);
      if (updateError) throw updateError;
      await logActivity({
        module: "Invoice",
        action: "update",
        entityType: "attendance_sheets",
        entityId: sheet.id,
        entityLabel: `${unit?.code ?? unitId} · ${start} to ${end}`,
        details: { field: "Difference from real invoice", note },
      });
      await queryClient.invalidateQueries({ queryKey: ["payroll-sheet", unitId, start, end] });
      setEditingReviewNote(false);
      toast.success(note ? "Note saved" : "Note removed");
    } catch (saveError) {
      toast.error(errorText(saveError, "Could not save the note"));
    } finally {
      setSavingReviewNote(false);
    }
  };

  const uploadTallyInvoice = async (file: File) => {
    if (!sheet?.id || !canUploadTallyInvoice) return;
    if (file.size > 20 * 1024 * 1024) {
      toast.error("The invoice file must be 20 MB or smaller");
      return;
    }
    const allowedTypes = new Set([
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ]);
    if (!allowedTypes.has(file.type)) {
      toast.error("Upload a PDF, image, XLS, or XLSX file");
      return;
    }
    if (!(await confirmAction({ title: sheet.tally_invoice_path ? "Replace the uploaded invoice?" : "Upload the real invoice?", description: `${file.name} will be kept as the real invoice for this period.`, confirmText: sheet.tally_invoice_path ? "Replace" : "Upload" }))) return;

    setUploadingTallyInvoice(true);
    const oldPath = sheet.tally_invoice_path;
    try {
      const rawExtension = file.name.split(".").pop()?.toLowerCase() ?? "pdf";
      const extension = rawExtension.replace(/[^a-z0-9]/g, "") || "pdf";
      const path = `${sheet.id}/tally-invoice-${Date.now()}.${extension}`;
      const uploadResult = await supabase.storage
        .from("tally-invoices")
        .upload(path, file, { upsert: false, contentType: file.type });
      if (uploadResult.error) throw uploadResult.error;

      const { data: auth } = await supabase.auth.getUser();
      const uploadedAt = new Date().toISOString();
      const updateResult = await supabase
        .from("attendance_sheets" as never)
        .update({
          tally_invoice_path: path,
          tally_invoice_name: file.name,
          tally_invoice_uploaded_at: uploadedAt,
          tally_invoice_uploaded_by: auth.user?.id ?? null,
        } as never)
        .eq("id", sheet.id);
      if (updateResult.error) {
        await supabase.storage.from("tally-invoices").remove([path]);
        throw updateResult.error;
      }
      if (oldPath && oldPath !== path) {
        await supabase.storage.from("tally-invoices").remove([oldPath]);
      }
      await logActivity({
        module: "Invoice",
        action: oldPath ? "update" : "upload",
        entityType: "attendance_sheets",
        entityId: sheet.id,
        entityLabel: `${unit?.code ?? unitId} · ${start} to ${end}`,
        details: { document: "Tally invoice", filename: file.name },
      });
      await queryClient.invalidateQueries({ queryKey: ["payroll-sheet", unitId, start, end] });
      await queryClient.invalidateQueries({ queryKey: [PERIOD_STATUS_QK] });
      toast.success(oldPath ? "Uploaded invoice replaced" : "Real invoice uploaded — invoice marked processed");
    } catch (uploadError) {
      toast.error(errorText(uploadError, "Could not upload the invoice"));
    } finally {
      setUploadingTallyInvoice(false);
      if (tallyInvoiceInputRef.current) tallyInvoiceInputRef.current.value = "";
    }
  };

  const viewFile = useFileViewer();
  const viewTallyInvoice = async () => {
    if (!sheet?.tally_invoice_path) return;
    const { data: signed, error: signedError } = await supabase.storage
      .from("tally-invoices")
      .createSignedUrl(sheet.tally_invoice_path, 300);
    if (signedError || !signed?.signedUrl) {
      toast.error("Could not open the uploaded invoice");
      return;
    }
    // Same in-app viewer as the attendance card (zoom / rotate / PDF pages).
    const ext = sheet.tally_invoice_path.split(".").pop()?.toLowerCase() ?? "";
    const mime = ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : null;
    viewFile({ url: signed.signedUrl, name: sheet.tally_invoice_name || "Real invoice", mime });
  };

  if (sheetPending || sheetError) {
    return (
      <div className="space-y-4" role="status">
        <Link to="/admin/invoice" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          <ChevronLeft className="h-4 w-4" /> Back to invoice list
        </Link>
        <p className="text-sm text-muted-foreground">
          {sheetError ? "Attendance status could not be checked. Please try again." : "Checking attendance approval…"}
        </p>
      </div>
    );
  }
  const invoiceUnlocked = sheet?.status === "approved";
  if (!invoiceUnlocked) {
    const attStatus = sheet?.status ?? null;
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/admin/invoice" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
            <ChevronLeft className="h-4 w-4" /> Back to invoice list
          </Link>
        </div>
        <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-8 text-amber-900 dark:text-amber-300 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-[0.16em]">Invoice locked</div>
          <h1 className="mt-1 text-2xl font-semibold">{unit?.name || unit?.code || "Client"}</h1>
          <p className="mt-3 text-sm">
            Invoice for {fmtPretty(start)} – {fmtPretty(end)} cannot be generated because attendance is
            {attStatus ? ` "${attStatus}"` : " not yet submitted"}. Invoices only run against <strong>approved</strong> attendance.
          </p>
          <div className="mt-4">
            <Link to="/admin/attendance/$unitId" params={{ unitId }} search={{ month: Number(end.slice(5, 7)) - 1, year: Number(end.slice(0, 4)), start, end }}>
              <Button size="sm">Open attendance sheet</Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PeriodStepBar unitId={unitId} start={start} end={end} current="invoice" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/admin/invoice"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" /> Back to invoice list
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={tallyInvoiceInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp,.xls,.xlsx"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadTallyInvoice(file);
            }}
          />
          {canUploadTallyInvoice && sheet?.id && (
            <Button
              variant="outline"
              size="sm"
              disabled={uploadingTallyInvoice}
              onClick={() => tallyInvoiceInputRef.current?.click()}
            >
              {uploadingTallyInvoice ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
              {sheet?.tally_invoice_path ? "Replace uploaded invoice" : "Upload real invoice"}
            </Button>
          )}
          {finalisedParts.length > 0 && can("invoice", "edit") && (
            <ReopenRequest target="invoice" unitId={unitId} start={start} end={end} invoiceNo={finalisedParts.map((fp) => fp.invoice.invoice_no).join(" + ")} />
          )}
          {sheet?.status === "approved" && (
            <CorrectionButton unitId={unitId} start={start} end={end} siteLabel={[unit?.code, unit?.name].filter(Boolean).join(" ")} />
          )}
          {canFinaliseInvoice && pendingParts.length > 0 && (generateTargets.length > 0 || finalisedParts.length === 0) && (
            <Button
              size="sm"
              disabled={sheet?.status !== "approved" || amendmentPending(sheet?.amendment_status) || !!error || !data || !billInfoReady || unbilledRows.length > 0 || generateTargets.length === 0}
              onClick={() => (arrears.undecided.length > 0 ? setArrearsGateOpen(true) : setFinalDialogOpen(true))}
            >
              <FileCheck2 className="mr-1.5 h-4 w-4" /> Generate final invoice{generateTargets.length > 1 ? ` (${generateTargets.length} parts)` : ""}
            </Button>
          )}
          {canFinaliseInvoice && pendingParts.length > 0 && (generateTargets.length > 0 || finalisedParts.length === 0) && (
            <WhyHint className="ml-0" why={whyCannotGenerate({ attendance: sheet?.status, amendment: sheet?.amendment_status, failed: !!error || !!billInfoError, loading: (!data && !error) || (!billInfoReady && !billInfoError), unbilled: unbilledRows.length, nothingLeft: generateTargets.length === 0 })} />
          )}
          {!!billInfoError && canFinaliseInvoice && <Button variant="outline" size="sm" onClick={retryBillInfo}>Some bill details did not load · Retry</Button>}
          <Button variant="outline" size="sm" disabled={!!error || !data} onClick={() => void runExport({ title: "Tally file" }, exportTallyBilling)}>
            <Download className="mr-1.5 h-4 w-4" /> Download Tally format
          </Button>
          {misApplicable && (
            <Button variant="outline" size="sm" disabled={!!error || !data} onClick={() => void runExport({ title: "MIS file" }, exportMisFormat)}>
              <Download className="mr-1.5 h-4 w-4" /> MIS format
            </Button>
          )}
        </div>
      </div>

      {/* Period documents: the client's attendance card and real invoice always sit side by side,
          each showing "not attached" when missing, so every invoice page has the same layout. */}
      <PendingArrearsPanel unitId={unitId} start={start} end={end} canEdit={canFinaliseInvoice} finalised={finalisedParts.length > 0 && pendingParts.length === 0} />

      <CorrectionHistory unitId={unitId} start={start} end={end} />

      <div className="grid gap-3 md:grid-cols-2">
      <InvoiceAttendanceCard unitId={unitId} periodStart={start} periodEnd={end} />
      {sheet && !sheet.tally_invoice_path && (
        <div className="h-full rounded-xl border border-primary/30 bg-primary/5 p-3">
          <div className="mb-2 flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Real invoice</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-background px-3 py-2.5">
            <span className="text-sm text-muted-foreground">No real invoice is attached to this period yet.</span>
            {canUploadTallyInvoice && (
              <Button size="sm" variant="outline" className="h-8" disabled={uploadingTallyInvoice} onClick={() => tallyInvoiceInputRef.current?.click()}>
                <Upload className="mr-1.5 h-4 w-4" /> Upload real invoice
              </Button>
            )}
          </div>
        </div>
      )}
      {sheet?.tally_invoice_path && (
        <div className="h-full rounded-xl border border-primary/30 bg-primary/5 p-3">
          <div className="mb-2 flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Real invoice</span>
          </div>
          <button
            type="button"
            onClick={() => void viewTallyInvoice()}
            className="flex w-full items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-left hover:bg-muted"
          >
            <FileText className="h-5 w-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{sheet.tally_invoice_name || "Uploaded invoice"}</span>
              <span className="block truncate text-xs text-muted-foreground">
                The client's invoice for this period
                {sheet.tally_invoice_uploaded_at ? ` · uploaded ${new Date(sheet.tally_invoice_uploaded_at).toLocaleDateString("en-GB")}` : ""}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground">
              <Eye className="h-4 w-4" /> <span className="max-sm:sr-only">View real invoice</span>
            </span>
          </button>
          {editingReviewNote ? (
            <div className="mt-2 space-y-2 rounded-lg border-2 border-amber-500 bg-amber-50 p-2.5 dark:bg-amber-500/10">
              <label htmlFor="invoice-review-note" className="block text-xs font-bold uppercase tracking-wide text-amber-900 dark:text-amber-200">
                Difference from real invoice
              </label>
              <textarea
                id="invoice-review-note"
                value={reviewNoteDraft}
                onChange={(e) => setReviewNoteDraft(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder="e.g. Real invoice bills 1,257 duties; ours 1,309 — receptionists billed separately."
                className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-sm"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" className="h-8" disabled={savingReviewNote} onClick={() => void saveReviewNote(reviewNoteDraft)}>
                  {savingReviewNote ? "Saving…" : "Save note"}
                </Button>
                <Button size="sm" variant="ghost" className="h-8" disabled={savingReviewNote} onClick={() => setEditingReviewNote(false)}>
                  Cancel
                </Button>
                {sheet.invoice_review_note ? (
                  <Button size="sm" variant="ghost" className="ml-auto h-8 text-destructive" disabled={savingReviewNote} onClick={() => void saveReviewNote("")}>
                    Remove note
                  </Button>
                ) : null}
              </div>
            </div>
          ) : sheet.invoice_review_note ? (
            <div role="note" className="mt-2 flex items-start gap-2 rounded-lg border-2 border-amber-500 bg-amber-100 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
              <div className="min-w-0 flex-1 whitespace-pre-wrap">
                <span className="mr-1 font-bold uppercase tracking-wide">Differs from real invoice:</span>
                {sheet.invoice_review_note}
              </div>
              {canUploadTallyInvoice ? (
                <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-amber-900 dark:text-amber-200" onClick={() => { setReviewNoteDraft(sheet.invoice_review_note ?? ""); setEditingReviewNote(true); }}>
                  Edit
                </Button>
              ) : null}
            </div>
          ) : canUploadTallyInvoice ? (
            <Button size="sm" variant="outline" className="mt-2 h-8" onClick={() => { setReviewNoteDraft(""); setEditingReviewNote(true); }}>
              Add note — difference from real invoice
            </Button>
          ) : null}
        </div>
      )}
      </div>

      <TempIdNotice unitId={unitId} periodStart={start} periodEnd={end} />

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          <div>
            <div className="font-semibold">This invoice could not be calculated</div>
            <div className="mt-0.5 text-xs">
              {errorText(error, "Contract, rate or attendance data failed to load.")} Amounts are hidden so a wrong invoice is never shown.
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={invoiceFetching} onClick={() => void refetchInvoice()}>
            {invoiceFetching && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Retry
          </Button>
        </div>
      )}

      {splitActive && (
        <div className="rounded-3xl border border-border/70 bg-card p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Split invoice · set on the contract
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {invoiceSplit.parts.map((p) => {
              const fi = finalInvoicesQ.data?.get(unitPeriodKey(unitId, start, end, p.key));
              const items = INVOICE_ITEMS.filter((it) => invoiceSplit.assign[it.key] === p.key).map((it) => it.label);
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setActivePart(p.key)}
                  aria-pressed={activePart === p.key}
                  className={`rounded-2xl border px-3 py-2 text-left text-sm transition ${activePart === p.key ? "border-primary bg-primary/10 text-foreground" : "border-border bg-secondary/30 text-muted-foreground hover:text-foreground"}`}
                >
                  <div className="font-semibold">{p.label}</div>
                  <div className="text-[11px]">{items.join(", ") || "Nothing assigned"}</div>
                  <div className="mt-0.5 text-[11px] font-medium tabular-nums">{fi ? `No. ${fi.invoice_no}` : "Not finalised"}</div>
                </button>
              );
            })}
          </div>
          {INVOICE_ITEMS.some((it) => invoiceSplit.assign[it.key] === EXCLUDE) && (
            <div className="mt-2 text-[11px] text-muted-foreground">
              Not billed: {INVOICE_ITEMS.filter((it) => invoiceSplit.assign[it.key] === EXCLUDE).map((it) => it.label).join(", ")}
            </div>
          )}
        </div>
      )}

      <div className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Customer invoice</div>
            <h1 className="mt-1 text-2xl font-semibold text-foreground">{unit?.name || unit?.code || "Client"}</h1>
            <div className="mt-1 text-sm text-muted-foreground">
              {unit?.customer_name} · Period {fmtPretty(start)} – {fmtPretty(end)}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {sheet?.status === "approved" && (
              <span className="inline-flex rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                Attendance approved
              </span>
            )}
            {finalInvoice ? (
              <span className="inline-flex rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                Invoice {finalInvoice.invoice_no} · {finalInvoice.invoice_date}
              </span>
            ) : (
              <span className="inline-flex rounded-full border border-dashed border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                Not finalised — no invoice number yet
              </span>
            )}
          </div>
        </div>

        {invoiceSyncGap != null && finalInvoice && (
          <div role="status" className="mt-3 rounded-2xl border border-amber-300/60 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            Updated since issue: {finalInvoice.invoice_no} was printed at {fmtINR(finalInvoice.taxable_value ?? 0)} (taxable); today's attendance and contract give {fmtINR(taxableValue)}
            ({invoiceSyncGap > 0 ? "+" : "−"}{fmtINR(Math.abs(invoiceSyncGap))}). Dashboard, margin and registers already use today's amount automatically.
            {" "}Reopen the invoice only if the printed document itself must change; it keeps its number.
          </div>
        )}

        {finalInvoice ? (
          <div className="mt-3">
            <InvoicePaymentsCard finalInvoiceId={finalInvoice.id} invoiceNo={finalInvoice.invoice_no}
              total={Number(finalInvoice.total_value ?? 0)} canEdit={can("invoice", "edit")} />
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-1 font-semibold uppercase tracking-wider text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200">
            Billing mode: {billingMode.replace("_", " ")}
          </span>
          {data ? (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold tabular-nums",
                Math.abs(dutyCheck.attendance - dutyCheck.ownOt - dutyCheck.billed) < 0.001
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                  : "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200",
              )}
              title="Total duties on the attendance sheet (present, holidays, weekly offs paid by contract, extra duty) against the duties priced on this invoice, all parts together."
            >
              Attendance {dutyCheck.attendance} duties · Invoice {dutyCheck.billed}
              {Math.abs(dutyCheck.attendance - dutyCheck.ownOt - dutyCheck.billed) < 0.001 ? " ✓" : ` · ${Math.round((dutyCheck.attendance - dutyCheck.ownOt - dutyCheck.billed) * 1000) / 1000} not billed`}
            </span>
          ) : null}
          {data?.clientOt ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-1 font-semibold tabular-nums text-sky-900 dark:bg-sky-500/20 dark:text-sky-200"
              title={`${data.clientOt.source ?? "Client's final OT"}. Only the invoice follows it: attendance and guards' pay stay as saved.`}
            >
              OT as per client's final sheet: {formatDutyQty(data.clientOt.duties)} · our count {formatDutyQty(data.clientOt.ours)}
            </span>
          ) : null}
          {contractId && (billingMode === "man_days" || billingMode === "man_hours") ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-border bg-background p-0.5 pl-2.5 font-semibold uppercase tracking-wider text-muted-foreground"
              title="Show every duty line on this invoice per day or per hour (quantity × rate) — the amounts are the same either way. Saved on the contract."
            >
              Rates
              {INVOICE_ED_UNITS.map((u) => {
                const current = invoiceSplit.edUnit ?? (billingMode === "man_hours" ? "hours" : "days");
                const on = current === u.value;
                return (
                  <button
                    key={u.value}
                    type="button"
                    disabled={!canEditContract || savingEdUnit}
                    onClick={() => !on && void setEdUnit(u.value)}
                    className={cn(
                      "rounded-full px-2 py-0.5 normal-case tracking-normal transition-colors",
                      on ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                    )}
                  >
                    {u.label}
                  </button>
                );
              })}
            </span>
          ) : null}
          <span
            className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 font-semibold uppercase tracking-wider text-slate-700 dark:bg-slate-800/60 dark:text-slate-200"
            title={`Company state: ${COMPANY_STATE} · Client state: ${unitState ?? "—"}`}
          >
            {!gstEnabled ? "No GST" : isIntraState ? "CGST 9% + SGST 9%" : "IGST 18%"}
          </span>
          {(supplierBranch?.gstin ?? orgSettings?.company_gstin) && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 font-mono font-semibold tracking-wider text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
              Company GSTIN: {supplierBranch?.gstin ?? orgSettings?.company_gstin}
            </span>
          )}
          {unit?.gstin && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-100 px-2.5 py-1 font-mono font-semibold tracking-wider text-teal-800 dark:bg-teal-500/20 dark:text-teal-200">
              Customer GSTIN: {unit.gstin}
            </span>
          )}
        </div>

        {!error && (<>
        {(() => {
          // Fixed 26 — Sunday top-up: Present days above the fixed days are billed as Extra Duty (owner 22-Dec).
          const over = rows.filter((r) => (r as { notCounted?: { days: number } | null }).notCounted?.days);
          if (!over.length || dutyCheck.ownOt) return null;
          const days = over.reduce((a, r) => a + ((r as { notCounted?: { days: number } | null }).notCounted?.days ?? 0), 0);
          return (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <span className="font-semibold">{formatDutyQty(days)} duty above the fixed days — billed as Extra Duty (OT).</span>{" "}
              {over
                .map((r) => {
                  const nc = (r as { notCounted?: { days: number; dates: string[] } | null }).notCounted!;
                  return `${r.name} ${formatDutyQty(nc.days)} (${nc.dates.map((d) => d.slice(8, 10) + "-" + d.slice(5, 7)).join(", ")})`;
                })
                .join(" · ")}
            </div>
          );
        })()}
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Days billed" value={formatDutyQty(totals.tDays)} />
          <Stat
            label="Payroll day base"
            value={(() => {
              const bases = [...totals.payrollDayBases].sort((a, b) => a - b);
              if (!bases.length) return "—";
              return bases.length === 1 ? `${bases[0]} days` : `${bases[0]}–${bases[bases.length - 1]} days`;
            })()}
          />
          <Stat label="Contracted invoice" value={fmtINR(contractedTotal)} />
          <Stat label="Actual invoice" value={fmtINR(totals.actualTotal)} tone="emerald" />
        </div>

        {/* Tiles stretch to close the last row, whatever the GST split. */}
        <div className="mt-3 grid grid-cols-2 gap-3 md:flex md:flex-wrap md:[&>*]:min-w-[30%] md:[&>*]:flex-1">
          <Stat label="Additional charges" value={fmtINR(extrasTotal)} />
          <Stat label="Taxable value" value={fmtINR(taxableValue)} tone="emerald" />
          {gstEnabled && (isIntraState ? <>
            <Stat label={`CGST @ ${GST_RATE / 2}%`} value={fmtINR(cgstAmount)} />
            <Stat label={`SGST @ ${GST_RATE / 2}%`} value={fmtINR(sgstAmount)} />
          </> : <Stat label={`IGST @ ${GST_RATE}%`} value={fmtINR(igstAmount)} />)}
          {gstEnabled && <Stat label={`Total GST @ ${GST_RATE}%`} value={fmtINR(gstAmount)} />}
          {roundingOff !== 0 && <Stat label="Round off" value={fmtINR(roundingOff)} />}
          {/* Same rupee-rounded figure the print and the saved final invoice use. */}
          <Stat label="Invoice grand total" value={fmtINR(roundedGrandTotal)} tone="emerald" />
        </div>
        </>)}
      </div>

      <div className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm">
        <div className="overflow-x-clip">
          <table className="ios-table min-w-full table-auto text-sm">
            <thead className="border-b border-border/60 bg-secondary/40">
              <tr className="text-left text-xs uppercase tracking-[0.16em] text-muted-foreground">
                <th className="px-4 py-3 font-medium">Designation</th>
                <th className="px-4 py-3 text-right font-medium" title="Number of resources billed under this designation">Count</th>
                <th className="px-4 py-3 text-right font-medium" title="Total days billed across all resources of this designation">Days billed</th>
                <th className="px-4 py-3 text-right font-medium" title="Quantity in the unit used to price this invoice line">Billing quantity</th>
                <th className="px-4 py-3 text-right font-medium" title="Saved contract rate per billing unit">Billing rate</th>
                <th className="px-4 py-3 text-right font-medium" title="Full contract value for this designation">Contracted invoice</th>
                <th className="px-4 py-3 text-right font-medium" title="Billing rate × billing quantity">Actual invoice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {isLoading ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">Computing invoice…</td></tr>
              ) : error ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-destructive">{errorText(error, "Failed")}</td></tr>
              ) : designationRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">No billable resources for this period.</td></tr>
              ) : designationRows.map((g) => (
                <tr key={g.key} className="hover:bg-muted/40">
                  <td className="px-4 py-3 font-medium">{g.designation}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{g.headcount}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{g.billedDays}</td>
                  <td className="px-4 py-3 text-right text-xs tabular-nums">{formatDutyQty(g.unitLabel === "hrs" ? g.billedHours : g.billedDays)} {g.unitLabel === "hrs" ? "hrs" : "days"}</td>
                  <td className="px-4 py-3 text-right text-xs tabular-nums">{fmtINR(g.perHour)} / {g.unitLabel === "hrs" ? "hour" : "day"}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{fmtINR(g.contracted)}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">{fmtINR(g.actual)}</td>
                </tr>
              ))}
            </tbody>
            {designationRows.length > 0 && (
              <tfoot className="border-t border-border/60 bg-secondary/30 text-sm font-semibold">
                <tr>
                  <td className="px-4 py-3">Totals</td>
                  <td className="px-4 py-3 text-right tabular-nums">{designationRows.reduce((s, g) => s + g.headcount, 0)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{roundDutyDays(designationRows.reduce((s, g) => s + g.billedDays, 0))}</td>
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3 text-right text-muted-foreground">{fmtINR(contractedTotal)}</td>
                  <td className="px-4 py-3 text-right text-emerald-700">{fmtINR(totals.actualTotal)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>


      <InvoiceExtraChargesCard
        unitId={unitId}
        contractId={contractId}
        start={start}
        end={end}
        charges={extraCharges}
        designationSubtotal={r2(totals.actualTotal)}
      />

      {invoiceSheetData && !error && <TaxInvoiceScreen data={invoiceSheetData} />}

      <FinalInvoiceDialog
        open={finalDialogOpen}
        onOpenChange={setFinalDialogOpen}
        targets={generateTargets}
        preview={invoiceSheetData}
        check={invoiceCheck && (
          <PreApprovalCheck unitId={unitId} start={start} end={end} stage="invoice" invoice={invoiceCheck} version={invoiceCheck.targets.map((t) => `${t.part}:${t.amount}`).join("|")} />
        )}
      />
      <ArrearsBeforeFinalDialog
        open={arrearsGateOpen}
        onOpenChange={setArrearsGateOpen}
        unitId={unitId}
        start={start}
        end={end}
        onContinue={() => setFinalDialogOpen(true)}
      />

      <div className="space-y-4">


        {(() => {
          // Only people who actually worked in the period are missing from the bill; posted staff with no
          // attendance (e.g. a reliever under another designation) are not billable and need no warning.
          const unmapped = unbilledRows;
          if (!unmapped.length) return null;
          return (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-900 dark:text-red-300">
              <span className="font-semibold">Invoice can&apos;t be finalised yet.</span> {unmapped.length} attendance line(s) have duties but
              their designation has no rate on this site&apos;s contract, so they would bill 0:{" "}
              {unmapped
                .map((r) => `${r.employeeCode ? `${r.employeeCode} ` : ""}${r.name} (${r.designation || "no designation"}, ${r.totals.tDays ?? 0} duties)`)
                .join("; ")}
              . Add the designation to the contract, or correct the employee&apos;s designation on the attendance sheet.
            </div>
          );
        })()}
      </div>
    </div>
  );
}


function Stat({ label, value, tone }: { label: string; value: string; tone?: "emerald" | "amber" }) {
  const cls = tone === "emerald" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-foreground";
  return (
    <div className="rounded-2xl border border-border/60 bg-background px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      <div className={`mt-1 whitespace-nowrap text-base font-semibold tabular-nums sm:text-xl ${cls}`}>{value}</div>
    </div>
  );
}
