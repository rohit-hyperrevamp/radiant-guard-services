import { WhyHint } from "@/components/WhyHint";
import { DutyCountSection } from "@/components/contracts/DutyCountSection";
import { postDaysFor } from "@/lib/weekly-off-top-up";
import { dutyPeriodAt } from "@/lib/duty-period";
import { dutyLimitLabel, normalizeDutyLimit } from "@/lib/duty-limit";
import { ESIC_RE, whyEsicLimit, whyNoSalaryStructure } from "@/lib/why";
import { DutyHoursSelectItems } from "@/components/DutyHoursSelectItems";
import { normShift } from "@/lib/shift-resources";
import { runExport } from "@/lib/export-progress";
import { saveWorkbook } from "@/lib/save-file";
import { normalizeBaseComponents, normalizeFormulaLineBases } from "@/lib/base-components";
import { ClientView, ContractEditAccess } from "@/components/sales/ClientView";
import { ClientRecordDialog } from "@/components/ClientRecordView";
import { SalesViewToggle } from "@/components/sales/SalesViewToggle";
import { addDaysISO, contractEndsWithin, todayIST } from "@/lib/contract-renewals";
import {
  INVOICE_ED_MODES,
  INVOICE_ED_UNITS,
  invoiceEdModeForSave,
  normalizeInvoiceEdMode,
  normalizeInvoiceEdUnit,
  type InvoiceEdMode,
  type InvoiceEdUnit,
} from "@/lib/invoice-split";
import { asFixedLine, asFormulaLine, PAYOUT_CYCLES, PAYOUT_LABEL, payoutOf, salaryLinesFromJson as salaryLinesFromJsonOf, salaryLinesToJson, type PayoutCycle } from "@/lib/salary-structure";
import { applyCtcPass, refreshBillingAddOns, formulaReferencesBillingBase, isBillingAddOn, isMgmtFeeLine, isRelieverLine, liveAddOnAmount as libLiveAddOnAmount } from "@/lib/contract-billing-addons";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { useUnitAliases } from "@/lib/unit-alias";
import { applyBillingAddOnRule, applyLineRule, asContractManualAmount, type LineRule, type LineRuleMode } from "@/lib/contract-line-override";
import { isHiddenAllowanceChoice, mergePayItems, payItemKey, standardPayItemName } from "@/lib/pay-item-names";
import { unknownFormulaVariables, normalizeOtEsi, esiCeilingDecision, zeroEsiAboveCeiling, type OtEsiSetting } from "@/lib/payroll-calc";
import { Switch } from "@/components/ui/switch";
import { Link as RouterLink } from "@tanstack/react-router";
import { createFileRoute } from "@tanstack/react-router";
import { ResourceRateRevisions } from "@/components/ResourceRateRevisions";
import { ContractHistoryPanel } from "@/components/ContractHistoryPanel";
import { Fragment, useDeferredValue, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StructureProofs } from "@/components/StructureProofs";
import * as XLSX from "xlsx";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { SearchSelect } from "@/components/SearchSelect";
import { ScrollingText } from "@/components/ScrollingText";
import { useDropdownSearch } from "@/components/dropdown-search";
import { ContractExportDialog } from "@/components/ContractExportDialog";
import {
  Check,
  CheckCircle2,
  ChevronsUpDown,
  ChevronDown,
  ChevronUp,
  Copy,
  Lock,
  Download,
  Edit2,
  Pencil,
  RotateCcw,
  Eye,

  FileSignature,
  FileSpreadsheet,
  FileText,
  Flag,
  MoreHorizontal,
  Plus,
  RefreshCcw,
  Search,
  ShieldAlert,
  Upload,
  Users,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { OrgUnitQuickCreateDialog } from "@/components/OrgUnitChain";
import { ContractApprovalDialog, type ApprovalMode } from "@/components/ContractApprovalDialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";

import { useCurrentPermissions, fetchRoles, type RoleRow } from "@/lib/rbac";
import { notifyApprovers } from "@/lib/notifications";
import { csvDate, downloadCsv, openExport } from "@/lib/csv-export";
import {
  evaluateFormula,
  parseFormulaConfig,
  presetToExpression,
  validateExpression,
  slugifyVar,
  type FormulaContext,
} from "@/lib/formula-engine";

import { useDependencyCounts } from "@/components/DeleteGuardButton";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { toast } from "sonner";
import { CopyableId } from "@/components/CopyableId";
import { confirmAction, notifySaved } from "@/components/ConfirmProvider";
import { PageHeader, PageInsights, PageStat } from "@/components/PageHeader";
import { InsightStrip } from "@/components/viz/InsightStrip";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu, type RegisterTab, type RowAction } from "@/components/RegisterCard";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { GuidedForm, SelfSavingArea, useGuidedFormCloseGuard, useGuidedFormDraft, type GuidedFormStep } from "@/components/GuidedForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContractCopySection } from "@/components/ContractCopySection";
import { RateAttachments } from "@/components/RateAttachments";
import { ClientAgreementDetails } from "@/components/ClientAgreementDetails";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { fetchAllPages, uniqueRowsById } from "@/lib/supabase-batch";
import { fetchActiveClientIds } from "@/lib/active-clients";
import { payrollPeriodForMonth } from "@/lib/payroll-period";
import { contractBillingTotals, contractMonthlyBilling, contractDailyBilling } from "@/lib/contract-rate-display";
import { periodDateList } from "@/lib/mis-billing";
import { generateNextContractCode, generateNextProspectCode, isUniqueViolation } from "@/lib/contract-codes";
import { useSessionState } from "@/lib/use-session-state";
import { RadiantOfficesToggle } from "@/components/RadiantOfficesToggle";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/contracts/client-contracts")({
  validateSearch: (search: Record<string, unknown>): { status?: string; tab?: "prospect" | "client"; renewals?: true | number; unit?: string } => ({
    status: typeof search.status === "string" ? search.status : undefined,
    tab: search.tab === "prospect" || search.tab === "client" ? search.tab : undefined,
    // renewals=true → the page's own 6-month window; renewals=<days> → the dashboard's "due in N days" rule.
    renewals:
      search.renewals === true || search.renewals === "true"
        ? true
        : Number(search.renewals) > 0
          ? Math.round(Number(search.renewals))
          : undefined,
    unit: typeof search.unit === "string" ? search.unit : undefined,
  }),
  head: () => ({ meta: [
    { title: "Client Contracts and Rates | Radiant Guard Services" },
    { name: "description", content: "Review Radiant client contracts, resource rates, billing periods and approval history." },
    { property: "og:title", content: "Client Contracts and Rates | Radiant Guard Services" },
    { property: "og:description", content: "Review Radiant client contracts, resource rates, billing periods and approval history." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: ClientContractsPage,
});


type GstOption = "csgst" | "igst" | "none" | "igst_always";
/** What the invoice really does with the saved choice ("csgst" / "igst" are both decided by state). */
const gstOptionLabel = (o: string | null | undefined) => (o === "none" ? "No GST" : o === "igst_always" ? "Always IGST" : "By state (CGST + SGST or IGST)");
type ContractStatus = "active" | "inactive" | "expired";
type ApprovalStatus = "pending" | "approved" | "rejected";
type RecordType = "prospect" | "client";
type ProspectStage =
  | "new"
  | "qualified"
  | "contract_sent"
  | "negotiation"
  | "closed"
  | "lost";
const PROSPECT_STAGES: { value: ProspectStage; label: string }[] = [
  { value: "new", label: "New" },
  { value: "qualified", label: "Qualified" },
  { value: "contract_sent", label: "Contract Sent" },
  { value: "negotiation", label: "Negotiation" },
  { value: "closed", label: "Closed" },
  { value: "lost", label: "Lost" },
];
const PROSPECT_STAGE_LABEL: Record<ProspectStage, string> = Object.fromEntries(
  PROSPECT_STAGES.map((s) => [s.value, s.label]),
) as Record<ProspectStage, string>;

// ---------------------------------------------------------------------------
// Unified status nomenclature — one vocabulary for clients AND prospects.
// ---------------------------------------------------------------------------
type UnifiedStatus = "active" | "inactive" | "expired" | "pending_approval" | "lost";

const STATUS_OPTIONS: { value: UnifiedStatus; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "expired", label: "Expired" },
  { value: "pending_approval", label: "Pending Approval" },
];

const STATUS_LABEL: Record<UnifiedStatus, string> = Object.fromEntries(
  STATUS_OPTIONS.map((s) => [s.value, s.label]),
) as Record<UnifiedStatus, string>;

function deriveStatus(c: {
  recordType: RecordType;
  status: ContractStatus;
  approvalStatus: ApprovalStatus;
  prospectStage: ProspectStage;
  endDate?: string;
}): UnifiedStatus {
  if (c.prospectStage === "lost") return "lost";
  if (c.recordType === "prospect") {
    if (c.approvalStatus === "pending") return "pending_approval";
    if (c.approvalStatus === "rejected") return "inactive";
  }
  // A live contract stays Active after its end date until it is renewed or closed (owner 21-Dec: one active-client
  // count everywhere); the Agreement column shows "Ended" so renewals stay visible.
  if (c.status === "expired") return "expired";
  if (c.status === "active") return "active";
  return "inactive";
}

/** List order: active on top, expired at the bottom. */
const STATUS_SORT_RANK: Record<UnifiedStatus, number> = {
  active: 0,
  pending_approval: 1,
  inactive: 2,
  lost: 3,
  expired: 4,
};
function contractStatusRank(s: UnifiedStatus): number {
  return STATUS_SORT_RANK[s] ?? 2;
}

type ClientContract = {
  id: string;
  /** Radiant's own site (office payroll) — kept out of client totals (owner 21-Dec). */
  ownCompany?: boolean;
  contractCode: string;
  prospectCode: string;
  recordType: RecordType;
  unitId: string;
  startDate: string;
  endDate: string;
  expiryDate: string;
  originalStartDate: string;
  renewalCount: number;
  description: string;
  serviceTypeId: string | null;
  payrollWindowId: string | null;
  billingTypeId: string | null;
  /** How Extra Duty shows on the invoice (null = combined). */
  invoiceEdMode?: InvoiceEdMode | null;
  /** Extra Duty line priced per day or per hour on the invoice (null = default per day). */
  invoiceEdUnit?: InvoiceEdUnit | null;
  /** Invoice: bill every whole Extra Duty day at the contract day rate (part-day hours stay at the ED rate). */
  invoiceWholeEdDayRate?: boolean;
  invoiceMainFillsPosts?: boolean;
  /** First invoice period where "deployment first" works on any billing days choice (null = 5th Sunday choice only). */
  invoiceMainFillsFrom?: string | null;
  /** First salary period where a guard's regular duties are counted over all his sites (null = off). */
  salaryGuardCountFrom?: string | null;
  salaryGuardSecondDuty?: "ot" | "regular";
  /** Regular duties per guard / per deployed person (see duty-limit). */
  salaryDutyLimit?: string;
  invoiceDutyLimit?: string;
  /** Rates by experience: attendance moves between each Regular/Increment role pair by the employee's service. */
  experienceRates?: boolean;
  /** Service up to this many months = Regular rate; beyond = Increment rate. */
  experienceMonths?: number;
  /** Billing earnings/contributions missing from a role's salary are added to its salary employer contributions on save (DB trigger). */
  salaryFillFromBilling?: boolean;
  /** Invoice: show a custom per-hour Extra Duty rate as days (rate × shift hours). */
  invoiceHourlyEdAsDays?: boolean;
  /** Invoice: print duty lines as "@ Rs. <day rate> Per Duty" instead of the monthly rate. */
  invoicePerDutyLabel?: boolean;
  /** Invoice: bill whole extra shifts on Present days as hours at 2x, for periods ending from..until (blank until = ongoing). */
  invoiceDoubleShift2x?: boolean;
  invoiceDoubleShiftFrom?: string | null;
  invoiceDoubleShiftUntil?: string | null;
  woAsPresent?: boolean;
  gstOption: GstOption;
  status: ContractStatus;
  approvalStatus: ApprovalStatus;
  prospectStage: ProspectStage;
  rejectionReason: string;
  createdBy: string | null;
  promotedAt: string | null;
  unitName?: string;
  unitCode?: string;
  orgName?: string;
  orgId?: string;
  stateLabel?: string;
  cityLabel?: string;
};

// Add N months to an ISO yyyy-mm-dd date string. Returns "" on empty input.
function addMonthsISO(iso: string, months: number): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !d) return "";
  const base = new Date(Date.UTC(y, m - 1, d));
  const targetMonth = base.getUTCMonth() + months;
  const target = new Date(Date.UTC(base.getUTCFullYear(), targetMonth, 1));
  // Clamp day to the last day of the target month
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

// Number of whole months between two ISO dates (end - start). Negative if invalid.
function monthsBetweenISO(startIso: string, endIso: string): number {
  if (!startIso || !endIso) return 0;
  const [sy, sm, sd] = startIso.split("-").map((n) => parseInt(n, 10));
  const [ey, em, ed] = endIso.split("-").map((n) => parseInt(n, 10));
  if (!sy || !ey) return 0;
  let months = (ey - sy) * 12 + (em - sm);
  if (ed < sd) months -= 1;
  return months;
}

type ApprovalPickerValue = "approved" | "rejected" | "lost" | null;

type ServiceType = { id: string; name: string };
type PayrollWindow = {
  id: string;
  label: string;
  windowStartDay: number;
  windowEndDay: number;
  processingDay: number;
};
type BillingType = { id: string; name: string };
type EsicBranch = { id: string; esicCode: string; location: string };
type Designation = { id: string; name: string; code: string };
export type AllowanceType = {
  id: string;
  name: string;
  displayName: string;
  shortName: string;
  isDefault: boolean;
  calcType: "fixed" | "percentage";
  percentage: number;
  baseComponents: { label: string; operator: "+" | "-" }[];
  capAmount: number | null;
  includeInOt: boolean;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  fixedCalcMethod?: "flat" | "per_duty";
  fixedDutyComponents?: ("p_days" | "ot_days" | "ph_days" | "other_paid_days")[];
  fixedDutyDivisor?: "base_days" | "days_in_month" | "payable_days" | "fixed_26";
};

export type ResourceComponent = {
  allowanceId: string;
  /** A reliever / fee placed in earnings keeps its master id. */
  costComponentId?: string | null;
  name: string;
  amount: number;
  calcType?: "fixed" | "percentage";
  includeInOt?: boolean;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  fixedCalcMethod?: "flat" | "per_duty";
  fixedDutyComponents?: ("p_days" | "ot_days" | "ph_days" | "other_paid_days")[];
  fixedDutyDivisor?: "base_days" | "days_in_month" | "payable_days" | "fixed_26";
  /** Round this line to the nearest rupee (contract, payroll and invoice). */
  roundOff?: boolean;
  /** Exact manual amount kept while roundOff is on, restored when it is turned off. */
  unroundedAmount?: number | null;
  /** Edited on this contract: the master never overwrites this line again. */
  contractOverride?: boolean;
  /** Salary (payroll) rule — absent = paid as billed (salary-structure). */
  /** Salary structure only: when this earning is paid (default monthly). */
  payout?: PayoutCycle | null;
  /** false = a reliever / management fee placed here as an ordinary line (counts in this section). */
  billingAddOn?: boolean;
};

type FixedCalcMethod = "flat" | "per_duty";
type FixedDutyBucket = "p_days" | "ot_days" | "ph_days" | "other_paid_days";
type FixedDutyDivisor = "base_days" | "days_in_month" | "payable_days" | "fixed_26";

export type BenefitItem = {
  costComponentId: string;
  name: string;
  calcType: "percentage" | "fixed";
  percentage: number;
  baseComponents: { label: string; operator: "+" | "-" }[];
  capAmount: number | null;
  capFlatAmount: number | null;
  amount: number; // computed (percentage) or manual (fixed)
  state: string;
  deductionCalcType?: "earned_salary" | "fixed_amount";
  fixedCalcMethod?: FixedCalcMethod;
  fixedDutyComponents?: FixedDutyBucket[];
  fixedDutyDivisor?: FixedDutyDivisor;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  /** Round this line to the nearest rupee (contract, payroll and invoice). */
  roundOff?: boolean;
  /** Exact manual amount kept while roundOff is on, restored when it is turned off. */
  unroundedAmount?: number | null;
  /** Edited on this contract: the master never overwrites this line again. */
  contractOverride?: boolean;
  /** Salary (payroll) rule — absent = paid as billed (salary-structure). */
  /** Salary structure only: when this earning is paid (default monthly). */
  payout?: PayoutCycle | null;
  /** false = a reliever / management fee placed here as an ordinary line (counts in this section). */
  billingAddOn?: boolean;
};

/** Toggle round-off on a line; manual amounts keep their exact value for un-toggling. */
export function toggleLineRoundOff<T extends { amount: number; roundOff?: boolean; unroundedAmount?: number | null }>(
  item: T,
  isComputed: boolean,
): T {
  const on = !item.roundOff;
  if (isComputed) return { ...item, roundOff: on, unroundedAmount: null };
  if (on) return { ...item, roundOff: true, unroundedAmount: Number(item.amount) || 0, amount: Math.round(Number(item.amount) || 0) };
  return { ...item, roundOff: false, amount: item.unroundedAmount ?? item.amount, unroundedAmount: null };
}


function withManualAmount<T extends { amount: number; roundOff?: boolean; unroundedAmount?: number | null }>(item: T, amount: number): T {
  return item.roundOff ? { ...item, unroundedAmount: amount, amount: Math.round(amount) } : { ...item, amount };
}


export type ContractResource = {
  id?: string;
  designationId: string;
  roleKey?: string | null;
  serviceTypeId: string;
  quantity: number;
  shiftHours: number;
  components: ResourceComponent[];
  payrollDayBaseId: string | null;
  billingDayBaseId: string | null;
  invoicePresentCap?: boolean;
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
  /** Round the final billing rate (Total CTC + reliever + management fee) to the nearest rupee. */
  roundOffFinal?: boolean;
  roundOffTotals?: Record<string, boolean>;
  /** Extra Duty multiplier (Pages "2X"): ED per duty = ED base ÷ payroll days × this. */
  otMultiplier?: number;
  otBasis?: "components" | "gross" | "earned_gross" | "formula" | "hourly";
  otFormula?: string;
  /** otBasis "hourly": ED wage per hour and ESIC per hour billed on top. */
  otHourlyRate?: number | null;
  otHourlyEsic?: number | null;
  /** Invoice only: per-duty Extra Duty billing rate formula (blank = the usual ED rate). */
  invoiceEdRateFormula?: string | null;
  invoiceDayRateFormula?: string | null;
  /** Invoice only: show this role's Extra Duty per hour. */
  invoiceEdPerHour?: boolean;
  /** Invoice only: printed text of this role's Extra Duty line ({monthly} = monthly rate). */
  invoiceEdLabel?: string | null;
  /** Payroll-only lines (own amounts/formulas, periodic payouts). null = salary follows billing. */
  salaryStructure?: SalaryLines | null;
  /** Rates by experience: this role's band (null = not banded). undefined = not read (save leaves it). */
  experienceBand?: "regular" | "increment" | null;
  /** Designation of the partner role (the other band) in the same contract. */
  experiencePairDesignationId?: string | null;
  /** Optional ESI charged on the Extra Duty amount (client exception). */
  otEsi?: OtEsiSetting | null;
};

function cloneBenefitItem(item: BenefitItem): BenefitItem {
  return {
    ...item,
    percentage: Number(item.percentage) || 0,
    amount: Number(item.amount) || 0,
    baseComponents: normalizeBaseComponents(item.baseComponents),
    capAmount: item.capAmount == null ? null : Number(item.capAmount),
    capFlatAmount: item.capFlatAmount == null ? null : Number(item.capFlatAmount),
  };
}

export function cloneContractResource(resource: ContractResource): ContractResource {
  return refreshBillingAddOns({
    id: resource.id,
    designationId: resource.designationId,
    roleKey: resource.roleKey ?? null,
    serviceTypeId: resource.serviceTypeId,
    quantity: Number(resource.quantity) || 1,
    shiftHours: normShift(Number(Number(resource.shiftHours))),
    components: (resource.components ?? []).map((c) => ({
      ...c,
      amount: Number(c.amount) || 0,
    })),
    payrollDayBaseId: resource.payrollDayBaseId ?? null,
    billingDayBaseId: resource.billingDayBaseId ?? null,
    invoicePresentCap: resource.invoicePresentCap === true,
    benefits: (resource.benefits ?? []).map(cloneBenefitItem),
    deductions: (resource.deductions ?? []).map(cloneBenefitItem),
    employerContributions: (resource.employerContributions ?? []).map(cloneBenefitItem),
    roundOffFinal: resource.roundOffFinal === true,
    roundOffTotals: { ...(resource.roundOffTotals ?? {}) },
    otMultiplier: Number(resource.otMultiplier) > 0 ? Number(resource.otMultiplier) : 1,
    otBasis: resource.otBasis ?? "components",
    otFormula: resource.otFormula ?? "",
    otHourlyRate: resource.otBasis === "hourly" ? Number(resource.otHourlyRate) || 0 : null,
    otHourlyEsic: resource.otBasis === "hourly" ? Number(resource.otHourlyEsic) || 0 : null,
    otEsi: resource.otEsi?.enabled ? { ...resource.otEsi } : null,
    invoiceEdRateFormula: resource.invoiceEdRateFormula?.trim() || null,
    invoiceDayRateFormula: resource.invoiceDayRateFormula?.trim() || null,
    invoiceEdPerHour: resource.invoiceEdPerHour === true,
    invoiceEdLabel: resource.invoiceEdLabel?.trim() || null,
    salaryStructure: resource.salaryStructure ? cloneSalaryLines(resource.salaryStructure) : null,
    experienceBand: resource.experienceBand,
    experiencePairDesignationId: resource.experiencePairDesignationId,
  });
}

function serializeContractResources(resources: ContractResource[]): string {
  return JSON.stringify(resources.map(cloneContractResource));
}

export type PayrollDayBase = {
  id: string;
  name: string;
  code: string;
  method: "actual_days" | "fixed_days" | "actual_minus_weekly_off" | "custom_weekdays" | "fixed_annual_average" | "actual_minus_days";
  fixedDays: number | null;
  weeklyOffDay: number | null;
  includedWeekdays: number[] | null;
  enabled: boolean;
  sortOrder: number;
  /** "Fixed 26 — Sunday top-up": Sundays fill a short month up to the fixed days. */
  weeklyOffTopUp?: boolean;
};

export type CostComponentOption = {
  id: string;
  name: string;
  code?: string;

  calcType: "percentage" | "fixed";
  percentage: number;
  baseComponents: { label: string; operator: "+" | "-" }[];
  capAmount: number | null;
  capFlatAmount: number | null;
  amount: number | null;
  state: string;
  description: string;
  party: "employee" | "employer" | "both";
  deductionCalcType: "earned_salary" | "fixed_amount";
  fixedCalcMethod: FixedCalcMethod;
  fixedDutyComponents: FixedDutyBucket[];
  fixedDutyDivisor: FixedDutyDivisor;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
};


const QK = ["admin", "client-contracts"] as const;
const QK_SVC = ["admin", "service-types", "enabled"] as const;
const QK_PAY = ["admin", "payroll-windows", "enabled"] as const;
const QK_BIL = ["admin", "billing-types", "enabled"] as const;
const QK_DSG = ["admin", "designations", "enabled"] as const;
const QK_ALW = ["admin", "allowance-types", "enabled"] as const;
const QK_PDB = ["admin", "payroll-day-bases", "enabled"] as const;
const QK_BDB = ["admin", "billing-day-bases", "enabled"] as const;
const QK_CC = ["admin", "cost-components", "enabled"] as const;
const QK_ESIC = ["admin", "esic-branches", "enabled"] as const;
const QK_CONTRACT_DIRECTORY = ["admin", "contract-directory"] as const;

type ContractDirectoryUnit = {
  id: string;
  code: string;
  name: string;
  customerId: string | null;
  contractStartDate: string;
  contractEndDate: string;
  panNumber: string;
  gstPayable: boolean;
  gstType: string;
  gstNumber: string;
};

type ContractDirectoryCustomer = { id: string; name: string };

function useContractDirectory(enabled = true, keepUnitId: string | null = null) {
  const { data } = useQuery({
    queryKey: QK_CONTRACT_DIRECTORY,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<{
      units: ContractDirectoryUnit[];
      customers: ContractDirectoryCustomer[];
    }> => {
      const [unitRows, customerRows] = await Promise.all([
        fetchAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("units" as never)
            .select("id,code,name,customer_id,contract_start_date,contract_end_date,pan_number,gst_payable,gst_type,gst_number")
            .eq("status", "active")
            .order("code", { ascending: true })
            .range(from, to),
        ),
        fetchAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("customers" as never)
            .select("id,name")
            .order("name", { ascending: true })
            .range(from, to),
        ),
      ]);
      return {
        units: unitRows.map((row) => ({
          id: String(row.id),
          code: String(row.code ?? ""),
          name: String(row.name ?? ""),
          customerId: row.customer_id ? String(row.customer_id) : null,
          contractStartDate: row.contract_start_date ? String(row.contract_start_date) : "",
          contractEndDate: row.contract_end_date ? String(row.contract_end_date) : "",
          panNumber: String(row.pan_number ?? ""),
          gstPayable: Boolean(row.gst_payable),
          gstType: String(row.gst_type ?? ""),
          gstNumber: String(row.gst_number ?? ""),
        })),
        customers: customerRows.map((row) => ({
          id: String(row.id),
          name: String(row.name ?? ""),
        })),
      };
    },
  });
  // The contract being edited keeps its own site in the list even when that site is not active
  // yet (a Sales draft's new site turns active only on approval) — otherwise the picker shows no
  // site and a similar-named active site gets chosen by mistake.
  const listed = !keepUnitId || (data?.units ?? []).some((u) => u.id === keepUnitId);
  const { data: kept } = useQuery({
    queryKey: [...QK_CONTRACT_DIRECTORY, "keep", keepUnitId],
    enabled: enabled && !!data && !listed,
    queryFn: async (): Promise<ContractDirectoryUnit | null> => {
      const { data: row, error } = await supabase
        .from("units" as never)
        .select("id,code,name,customer_id,contract_start_date,contract_end_date,pan_number,gst_payable,gst_type,gst_number")
        .eq("id", keepUnitId as string)
        .maybeSingle();
      if (error) throw error;
      const r = row as Record<string, unknown> | null;
      return r ? {
        id: String(r.id), code: String(r.code ?? ""), name: String(r.name ?? ""),
        customerId: r.customer_id ? String(r.customer_id) : null,
        contractStartDate: r.contract_start_date ? String(r.contract_start_date) : "",
        contractEndDate: r.contract_end_date ? String(r.contract_end_date) : "",
        panNumber: String(r.pan_number ?? ""), gstPayable: Boolean(r.gst_payable),
        gstType: String(r.gst_type ?? ""), gstNumber: String(r.gst_number ?? ""),
      } : null;
    },
  });
  const units = data?.units ?? [];
  return { units: !listed && kept ? [kept, ...units] : units, customers: data?.customers ?? [] };
}


function rowToContract(r: Record<string, unknown>): ClientContract {
  const unit = r.units && typeof r.units === "object" && !Array.isArray(r.units)
    ? (r.units as Record<string, unknown>)
    : null;
  const customer = unit?.customers && typeof unit.customers === "object" && !Array.isArray(unit.customers)
    ? (unit.customers as Record<string, unknown>)
    : null;
  return {
    id: String(r.id),
    contractCode: String(r.contract_code ?? ""),
    prospectCode: String(r.prospect_code ?? ""),
    recordType: (r.record_type as RecordType) ?? "prospect",
    unitId: String(r.unit_id ?? ""),
    startDate: r.start_date ? String(r.start_date) : "",
    endDate: r.end_date ? String(r.end_date) : "",
    expiryDate: r.expiry_date ? String(r.expiry_date) : "",
    originalStartDate: r.original_start_date ? String(r.original_start_date) : (r.start_date ? String(r.start_date) : ""),
    renewalCount: typeof r.renewal_count === "number" ? r.renewal_count : parseInt(String(r.renewal_count ?? "0"), 10) || 0,
    description: String(r.description ?? ""),
    serviceTypeId: r.service_type_id ? String(r.service_type_id) : null,
    payrollWindowId: r.payroll_window_id ? String(r.payroll_window_id) : null,
    billingTypeId: r.billing_type_id ? String(r.billing_type_id) : null,
    invoiceEdMode: normalizeInvoiceEdMode(r.invoice_ed_mode),
    invoiceEdUnit: normalizeInvoiceEdUnit(r.invoice_ed_unit),
    invoiceWholeEdDayRate: r.invoice_whole_ed_day_rate === true,
    invoiceMainFillsPosts: r.invoice_main_fills_posts === true,
    invoiceMainFillsFrom: r.invoice_main_fills_from ? String(r.invoice_main_fills_from).slice(0, 10) : null,
    salaryGuardCountFrom: r.salary_guard_count_from ? String(r.salary_guard_count_from).slice(0, 10) : null,
    salaryGuardSecondDuty: r.salary_guard_second_duty === "regular" ? "regular" : "ot",
    salaryDutyLimit: normalizeDutyLimit(r.salary_duty_limit),
    invoiceDutyLimit: normalizeDutyLimit(r.invoice_duty_limit),
    experienceRates: r.experience_rates === true,
    experienceMonths: Number(r.experience_months) > 0 ? Number(r.experience_months) : 12,
    salaryFillFromBilling: r.salary_fill_from_billing === true,
    invoiceHourlyEdAsDays: r.invoice_hourly_ed_as_days === true,
    invoicePerDutyLabel: r.invoice_per_duty_label === true,
    invoiceDoubleShift2x: r.invoice_double_shift_2x === true,
    invoiceDoubleShiftFrom: r.invoice_double_shift_from ? String(r.invoice_double_shift_from).slice(0, 10) : null,
    invoiceDoubleShiftUntil: r.invoice_double_shift_until ? String(r.invoice_double_shift_until).slice(0, 10) : null,
    gstOption: (r.gst_option as GstOption) ?? "csgst",
    woAsPresent: Boolean(r.wo_as_present),
    status: (r.status as ContractStatus) ?? "inactive",
    approvalStatus: (r.approval_status as ApprovalStatus) ?? "pending",
    prospectStage: (r.prospect_stage as ProspectStage) ?? "new",
    rejectionReason: String(r.rejection_reason ?? ""),
    createdBy: r.created_by ? String(r.created_by) : null,
    promotedAt: r.promoted_at ? String(r.promoted_at) : null,
    unitName: String(unit?.name ?? "—"),
    unitCode: String(unit?.code ?? ""),
    orgName: String(customer?.name ?? "—"),
    orgId: customer?.id ? String(customer.id) : "",
    ownCompany: unit?.own_company === true,
    stateLabel: String(unit?.billing_state ?? "").trim(),
    cityLabel: String(unit?.billing_city ?? "").trim(),
  };
}

function getApprovalPickerValue(contract: ClientContract | null): ApprovalPickerValue {
  if (!contract) return null;
  if (contract.prospectStage === "lost") return "lost";
  if (contract.approvalStatus === "approved") return "approved";
  if (contract.approvalStatus === "rejected") return "rejected";
  return null;
}

function applyApprovalPickerToPayload(
  payload: Omit<ClientContract, "id">,
  approvalValue: ApprovalPickerValue,
  current: ClientContract | null,
): Omit<ClientContract, "id"> {
  if (approvalValue === "approved") {
    return {
      ...payload,
      approvalStatus: "approved",
      status: "active",
      recordType: "client",
      prospectStage: "closed",
      rejectionReason: "",
    };
  }

  if (approvalValue === "rejected") {
    return {
      ...payload,
      approvalStatus: "rejected",
      status: "inactive",
      recordType: "prospect",
      prospectStage: current?.prospectStage === "lost" ? "new" : (current?.prospectStage ?? "new"),
    };
  }

  if (approvalValue === "lost") {
    return {
      ...payload,
      approvalStatus: "pending",
      status: "inactive",
      recordType: "prospect",
      prospectStage: "lost",
      rejectionReason: "",
    };
  }

  return payload;
}

/**
 * A unit may hold at most ONE active client contract at a time. Expired /
 * pending / lost contracts for the same unit are fine. Throws when another
 * active contract already exists for the unit.
 */
async function assertSingleActiveContract(unitId: string, excludeId?: string | null) {
  if (!unitId) return;
  let q = supabase
    .from("client_contracts" as never)
    .select("id, contract_code")
    .eq("unit_id", unitId)
    .eq("record_type", "client")
    .eq("status", "active");
  if (excludeId) q = q.neq("id", excludeId);
  const { data, error } = await q;
  if (error) throw error;
  const dup = ((data as unknown as Record<string, unknown>[]) ?? [])[0];
  if (dup) {
    throw new Error(
      `Client already has an active contract (${String(dup.contract_code ?? "—")}). Expire or end it before activating another one.`,
    );
  }
}


function nextProspectCode(existing: string[]): string {
  let max = 0;
  for (const code of existing) {
    const m = code?.match(/PROS-(\d+)/i);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `PROS-${String(max + 1).padStart(4, "0")}`;
}

const REGISTER_PAGE = 1000;
const REGISTER_CONCURRENCY = 6;

/**
 * Read every page of an ordered query: page 1 returns the exact row count,
 * then the remaining pages are fetched concurrently (bounded) and stitched
 * back in order. Same rows as a sequential page loop, far fewer round trips.
 */
async function fetchRegisterPagesParallel(
  build: (from: number, to: number, withCount: boolean) => PromiseLike<{ data: unknown; error: unknown; count?: number | null }>,
): Promise<Record<string, unknown>[]> {
  const first = await build(0, REGISTER_PAGE - 1, true);
  if (first.error) throw first.error;
  const head = (first.data ?? []) as Record<string, unknown>[];
  const total = first.count ?? head.length;
  if (head.length < REGISTER_PAGE || total <= REGISTER_PAGE) return head;
  const starts: number[] = [];
  for (let from = REGISTER_PAGE; from < total; from += REGISTER_PAGE) starts.push(from);
  const pages: Record<string, unknown>[][] = new Array(starts.length);
  let next = 0;
  const worker = async () => {
    while (next < starts.length) {
      const i = next++;
      const { data, error } = await build(starts[i], starts[i] + REGISTER_PAGE - 1, false);
      if (error) throw error;
      pages[i] = (data ?? []) as Record<string, unknown>[];
    }
  };
  await Promise.all(Array.from({ length: Math.min(REGISTER_CONCURRENCY, starts.length) }, worker));
  const rows = head.concat(...pages);
  // Rows inserted while paging can push the tail past the counted total.
  if (pages[pages.length - 1]?.length === REGISTER_PAGE) {
    rows.push(...(await fetchAllPages<Record<string, unknown>>((from, to) =>
      build(from + starts[starts.length - 1] + REGISTER_PAGE, to + starts[starts.length - 1] + REGISTER_PAGE, false) as PromiseLike<{ data: unknown; error: { message: string } | null }>,
    )));
  }
  return rows;
}

function useContracts({ load = true }: { load?: boolean } = {}) {
  const qc = useQueryClient();
  const contractsQuery = useQuery({
    queryKey: QK,
    enabled: load,
    retry: false,
    queryFn: async (): Promise<ClientContract[]> => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 12_000);
      try {
        // Keep the register request flat. The former nested
        // contracts -> units -> customers relationship intermittently stalled
        // in PostgREST, leaving every organisation/client cell blank even
        // though the contract rows had arrived. A flat register read plus the
        // narrow directory RPC is deterministic and avoids full unit records.
        const [contractRows, directoryResult, activeIds] = await Promise.all([
          // Pages are read in parallel once the row count is known (the
          // first page carries it): two round trips instead of ~17 in a row.
          fetchRegisterPagesParallel((from, to, withCount) =>
            supabase
              .from("client_contracts" as never)
              .select("id,contract_code,prospect_code,record_type,prospect_stage,promoted_at,unit_id,start_date,end_date,expiry_date,original_start_date,renewal_count,description,service_type_id,payroll_window_id,billing_type_id,invoice_ed_mode,invoice_ed_unit,invoice_whole_ed_day_rate,invoice_main_fills_posts,invoice_main_fills_from,salary_guard_count_from,salary_guard_second_duty,salary_duty_limit,invoice_duty_limit,experience_rates,experience_months,salary_fill_from_billing,invoice_hourly_ed_as_days,invoice_per_duty_label,invoice_double_shift_2x,invoice_double_shift_from,invoice_double_shift_until,gst_option,wo_as_present,status,approval_status,rejection_reason,created_by,created_at", withCount ? { count: "exact" } : undefined)
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
              .abortSignal(controller.signal),
          ),
          // The directory comes back as ONE jsonb array, so the server's
          // 1,000-row cap never truncates it (more than 1,000 sites have contracts).
          (supabase.rpc("contract_register_directory" as never) as any)
            .abortSignal(controller.signal),
          fetchActiveClientIds(),
        ]);
        if (directoryResult.error) throw directoryResult.error;
        const directoryRows = (Array.isArray(directoryResult.data)
          ? directoryResult.data
          : []) as Record<string, unknown>[];
        const unitsById = new Map(directoryRows.map((row) => [String(row.unit_id), row]));
        // Drafts from Sales sit on a new site that stays inactive until the deal is approved,
        // so prospects are listed whatever their site's status; live contracts follow active sites.
        return uniqueRowsById(contractRows.filter((row) => row.record_type === "prospect" || !row.unit_id || activeIds.has(String(row.unit_id))).map((row) => {
          const unit = unitsById.get(String(row.unit_id ?? ""));
          return rowToContract({
            ...row,
            units: unit ? {
              id: unit.unit_id,
              code: unit.unit_code,
              name: unit.unit_name,
              customer_id: unit.customer_id,
              own_company: unit.own_company === true,
              billing_state: unit.unit_state ?? "",
              billing_city: unit.unit_city ?? "",
              customers: unit.customer_id ? { id: unit.customer_id, name: unit.customer_name } : null,
            } : null,
          });
        }));
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error("Contracts took too long to load. Please try again.");
        }
        throw error;
      } finally {
        window.clearTimeout(timer);
      }
    },
  });
  // Clients only; "Radiant offices" switches to Radiant's own sites (owner 21-Dec).
  const [showOffices, setShowOffices] = useSessionState<boolean>("admin.contracts:offices", false);
  const allItems = contractsQuery.data ?? [];
  const officeCount = useMemo(() => new Set(allItems.filter((c) => c.ownCompany).map((c) => c.unitId)).size, [allItems]);
  const items = useMemo(() => allItems.filter((c) => (showOffices ? c.ownCompany : !c.ownCompany)), [allItems, showOffices]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: QK });
    qc.invalidateQueries({ queryKey: ["admin", "units"] });
    qc.invalidateQueries({ queryKey: QK_CONTRACT_DIRECTORY });
    void qc.invalidateQueries({ queryKey: ["invoice-compute"] });
    void qc.invalidateQueries({ queryKey: ["org-invoice-split"] });
    void qc.invalidateQueries({ queryKey: ["contract-gst-option"] });
  };

  const syncUnitDates = async (unitId: string, startDate: string, endDate: string) => {
    if (!unitId) return;
    const patch: Record<string, unknown> = {
      contract_start_date: startDate || null,
      contract_end_date: endDate || null,
    };
    const { error } = await supabase
      .from("units" as never)
      .update(patch as never)
      .eq("id", unitId);
    if (error) console.warn("Failed to sync unit contract dates:", error.message);
  };

  type Payload = Omit<ClientContract, "id">;
  const toRow = (p: Payload, opts: { isNew: boolean }) => {
    const base: Record<string, unknown> = {
      unit_id: p.unitId,
      start_date: p.startDate || null,
      end_date: p.endDate || null,
      expiry_date: p.expiryDate || null,
      original_start_date: p.originalStartDate || p.startDate || null,
      renewal_count: p.renewalCount ?? 0,
      description: p.description.trim(),
      service_type_id: p.serviceTypeId,
      payroll_window_id: p.payrollWindowId,
      billing_type_id: p.billingTypeId,
      invoice_ed_mode: invoiceEdModeForSave(p.invoiceEdMode),
      invoice_ed_unit: normalizeInvoiceEdUnit(p.invoiceEdUnit),
      invoice_whole_ed_day_rate: p.invoiceWholeEdDayRate === true,
      invoice_main_fills_posts: p.invoiceMainFillsPosts === true,
      invoice_main_fills_from: p.invoiceMainFillsPosts === true ? p.invoiceMainFillsFrom || null : null,
      salary_guard_count_from: p.salaryGuardCountFrom || null,
      salary_duty_limit: normalizeDutyLimit(p.salaryDutyLimit),
      invoice_duty_limit: normalizeDutyLimit(p.invoiceDutyLimit),
      salary_guard_second_duty: p.salaryGuardSecondDuty === "regular" ? "regular" : "ot",
      experience_rates: p.experienceRates === true,
      experience_months: Number(p.experienceMonths) > 0 ? Math.round(Number(p.experienceMonths)) : 12,
      salary_fill_from_billing: p.salaryFillFromBilling === true,
      invoice_hourly_ed_as_days: p.invoiceHourlyEdAsDays === true,
      invoice_per_duty_label: p.invoicePerDutyLabel === true,
      invoice_double_shift_2x: p.invoiceDoubleShift2x === true,
      invoice_double_shift_from: p.invoiceDoubleShift2x === true ? p.invoiceDoubleShiftFrom || null : null,
      invoice_double_shift_until: p.invoiceDoubleShift2x === true ? p.invoiceDoubleShiftUntil || null : null,
      gst_option: p.gstOption,
      wo_as_present: Boolean(p.woAsPresent),
    };
    if (opts.isNew) {
      // New entries are always prospects, inactive, pending approval.
      base.record_type = "prospect";
      base.prospect_code = p.prospectCode;
      base.status = "inactive";
      base.approval_status = "pending";
      base.prospect_stage = "new";
      // contract_code is intentionally null until promoted.
    }
    return base;
  };

  const addMut = useMutation({
    mutationFn: async (p: Payload): Promise<string> => {
      if (!p.unitId) throw new Error("Client is required");
      const uidRes = await supabase.auth.getUser();
      const insertRow: Record<string, unknown> = { ...toRow(p, { isNew: true }), created_by: uidRes.data.user?.id ?? null };
      // The suggested Contract ID comes from the rows on screen; if someone (or an older
      // record) already holds it, take the next free one from the whole table and retry.
      let data: unknown = null;
      for (let attempt = 0; ; attempt++) {
        const res = await supabase
          .from("client_contracts" as never)
          .insert(insertRow as never)
          .select("id")
          .single();
        if (!res.error) { data = res.data; break; }
        if (attempt < 3 && isUniqueViolation(res.error) && /prospect_code/i.test(String((res.error as { message?: string }).message ?? ""))) {
          insertRow.prospect_code = await generateNextProspectCode();
          p = { ...p, prospectCode: String(insertRow.prospect_code) };
          continue;
        }
        throw res.error;
      }
      const id = String((data as Record<string, unknown>).id);
      await syncUnitDates(p.unitId, p.startDate, p.endDate);
      void logActivity({ module: "Client Contracts", action: "create", entityType: "client_contracts", entityId: id, entityLabel: p.prospectCode, details: p as unknown as Record<string, unknown> });
      // Notify everyone with approve rights on contracts (fully RBAC-driven).
      void notifyApprovers({
        moduleKey: "contracts",
        type: "contract_pending_approval",
        title: `Contract draft ${p.prospectCode} awaiting approval`,
        message: "A new prospect contract has been submitted and needs your sign-off.",
        link: "/admin/contracts/client-contracts",
        entityType: "client_contracts",
        entityId: id,
      });
      return id;
    },
    onSuccess: invalidate,
  });

  const updateMut = useMutation({
    mutationFn: async ({
      id,
      p,
      canApproveApproval,
    }: {
      id: string;
      p: Payload;
      canApproveApproval: boolean;
    }) => {
      const beforeRes = await supabase
        .from("client_contracts" as never)
        .select(
          "contract_code,prospect_code,unit_id,start_date,end_date,expiry_date,description,service_type_id,payroll_window_id,billing_type_id,gst_option,status,record_type,approval_status,prospect_stage,rejection_reason,promoted_at,approved_by,approved_at",
        )
        .eq("id", id)
        .single();
      const before = (beforeRes.data ?? null) as Record<string, unknown> | null;
      const after = toRow(p, { isNew: false });

      const approvalChanged =
        String(before?.approval_status ?? "pending") !== p.approvalStatus ||
        String(before?.prospect_stage ?? "new") !== p.prospectStage ||
        String(before?.record_type ?? "prospect") !== p.recordType ||
        String(before?.status ?? "inactive") !== p.status;

      if (approvalChanged && !canApproveApproval) {
        throw new Error("You do not have permission to change approval.");
      }

      if (p.approvalStatus === "approved") {
        const unitId = p.unitId || String(before?.unit_id ?? "");
        await assertSingleActiveContract(unitId, id);


        let nextCode = p.contractCode || String(before?.contract_code ?? "");
        if (!nextCode) {
          // All codes (paged / DB function) — a plain select is capped at 1,000 rows.
          nextCode = await generateNextContractCode();
        }

        const uidRes = await supabase.auth.getUser();
        const uid = uidRes.data.user?.id ?? null;
        const nowIso = new Date().toISOString();
        // Editing an already-approved contract must not rewrite its original
        // approval trail — keep the first approver and timestamp intact.
        const wasApproved = String(before?.approval_status ?? "") === "approved";
        const approvedByRow = (before as Record<string, unknown> | null)?.["approved_by"];
        const approvedAtRow = (before as Record<string, unknown> | null)?.["approved_at"];

        Object.assign(after, {
          approval_status: "approved",
          approved_by: wasApproved && approvedByRow ? approvedByRow : uid,
          approved_at: wasApproved && approvedAtRow ? approvedAtRow : nowIso,
          status: "active",
          rejection_reason: "",
          rejected_by: null,
          rejected_at: null,
          record_type: "client",
          promoted_at: String(before?.promoted_at ?? "") || nowIso,
          contract_code: nextCode,
          prospect_stage: "closed",
        });
      } else {
        const beforeUnitId = String(before?.unit_id ?? "");
        const becameActiveClient =
          p.status === "active" &&
          p.recordType === "client" &&
          (String(before?.status ?? "") !== "active" ||
            String(before?.record_type ?? "") !== "client" ||
            (p.unitId || beforeUnitId) !== beforeUnitId);
        if (becameActiveClient) {
          await assertSingleActiveContract(p.unitId || String(before?.unit_id ?? ""), id);
        }
        Object.assign(after, {
          approval_status: p.approvalStatus,
          status: p.status,
          record_type: p.recordType,
          prospect_stage: p.prospectStage,
        });


        if (p.approvalStatus === "rejected") {
          const uidRes = await supabase.auth.getUser();
          const uid = uidRes.data.user?.id ?? null;
          Object.assign(after, {
            rejected_by: uid,
            rejected_at: new Date().toISOString(),
          });
        } else {
          Object.assign(after, {
            rejected_by: null,
            rejected_at: null,
          });
        }
      }

      const writeContract = () =>
        supabase
          .from("client_contracts" as never)
          .update(after as never)
          .eq("id", id)
          .select("id,start_date,end_date,expiry_date")
          .single();
      let { data: savedRow, error } = await writeContract();
      // A freshly generated code can be taken by someone approving at the same
      // moment — pick the next free one and retry (up to 2 more times).
      const generatedCode = !p.contractCode && !String(before?.contract_code ?? "") && "contract_code" in after;
      for (let i = 0; error && generatedCode && isUniqueViolation(error) && i < 2; i++) {
        (after as Record<string, unknown>).contract_code = await generateNextContractCode();
        ({ data: savedRow, error } = await writeContract());
      }
      if (error) throw error;
      const saved = savedRow as Record<string, unknown> | null;
      const savedStartDate = String(saved?.start_date ?? "");
      const savedEndDate = String(saved?.end_date ?? "");
      // expiry_date is set by the database to the end date (one date pair) — only start/end are checked.
      if (savedStartDate !== p.startDate || savedEndDate !== p.endDate) {
        throw new Error("The contract dates were not saved. Please try again.");
      }
      await syncUnitDates(p.unitId || String(before?.unit_id ?? ""), p.startDate, p.endDate);
      void logActivity({
        module: "Client Contracts",
        action: "update",
        entityType: "client_contracts",
        entityId: id,
        entityLabel: p.contractCode || p.prospectCode,
        before,
        after: after as unknown as Record<string, unknown>,
      });
    },
    onSuccess: invalidate,
  });

  /**
   * Duplicate a contract exactly (header + all resource lines) under the next
   * available contract / prospect code. The copy is always created inactive.
   */
  const duplicateMut = useMutation({
    mutationFn: async (id: string): Promise<{ id: string; code: string }> => {
      const { data: srcRow, error: srcErr } = await supabase
        .from("client_contracts" as never)
        .select("*")
        .eq("id", id)
        .single();
      if (srcErr) throw srcErr;
      const src = srcRow as unknown as Record<string, unknown>;

      // All codes across every page — a plain select is capped at 1,000 rows.
      const newContractCode = src.contract_code ? await generateNextContractCode() : null;
      const newProspectCode = await generateNextProspectCode();

      const uidRes = await supabase.auth.getUser();
      const copy: Record<string, unknown> = { ...src };
      delete copy.id;
      delete copy.created_at;
      delete copy.updated_at;
      Object.assign(copy, {
        contract_code: newContractCode,
        prospect_code: newProspectCode,
        status: "inactive",
        created_by: uidRes.data.user?.id ?? null,
        signed_at: null,
        company_signature_data: null,
        signed_pdf_url: null,
      });

      const insertCopy = () =>
        supabase.from("client_contracts" as never).insert(copy as never).select("id").single();
      let { data: inserted, error: insErr } = await insertCopy();
      // Codes taken by a concurrent save: regenerate and retry (up to 2 more times).
      for (let i = 0; insErr && isUniqueViolation(insErr) && i < 2; i++) {
        if (copy.contract_code) copy.contract_code = await generateNextContractCode();
        copy.prospect_code = await generateNextProspectCode();
        ({ data: inserted, error: insErr } = await insertCopy());
      }
      if (insErr) throw insErr;
      const newId = String((inserted as unknown as Record<string, unknown>).id);

      const { data: resRows, error: resErr } = await supabase
        .from("contract_resources" as never)
        .select("*")
        .eq("contract_id", id);
      if (resErr) throw resErr;
      const lines = ((resRows as unknown as Record<string, unknown>[]) ?? []).map((r) => {
        const line: Record<string, unknown> = { ...r, contract_id: newId };
        delete line.id;
        delete line.created_at;
        delete line.updated_at;
        return line;
      });
      if (lines.length > 0) {
        const { error: lineErr } = await supabase
          .from("contract_resources" as never)
          .insert(lines as never);
        if (lineErr) throw lineErr;
      }

      const code = String(newContractCode ?? newProspectCode);
      void logActivity({
        module: "Client Contracts",
        action: "duplicate",
        entityType: "client_contracts",
        entityId: newId,
        entityLabel: code,
        details: { duplicatedFrom: id, resourceLines: lines.length },
      });
      return { id: newId, code };
    },
    onSuccess: invalidate,
  });


  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("client_contracts" as never)
        .delete()
        .eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Client Contracts", action: "delete", entityType: "client_contracts", entityId: id });
    },
    onSuccess: invalidate,
  });

  const updateStageMut = useMutation({
    mutationFn: async ({ id, stage, label }: { id: string; stage: ProspectStage; label: string }) => {
      const { error } = await supabase
        .from("client_contracts" as never)
        .update({ prospect_stage: stage } as never)
        .eq("id", id);
      if (error) throw error;
      void logActivity({
        module: "Client Contracts",
        action: "stage-change",
        entityType: "client_contracts",
        entityId: id,
        entityLabel: label,
        details: { stage },
      });
    },
    onSuccess: invalidate,
  });

  const resubmitMut = useMutation({
    mutationFn: async ({ id, prospectCode }: { id: string; prospectCode: string }) => {
      const { error } = await supabase
        .from("client_contracts" as never)
        .update({
          approval_status: "pending",
          rejection_reason: "",
          rejected_by: null,
          rejected_at: null,
          status: "inactive",
        } as never)
        .eq("id", id);
      if (error) throw error;
      void logActivity({
        module: "Client Contracts",
        action: "resubmit",
        entityType: "client_contracts",
        entityId: id,
        entityLabel: prospectCode,
      });
      void notifyApprovers({
        moduleKey: "contracts",
        type: "contract_pending_approval",
        title: `Contract draft ${prospectCode} resubmitted for approval`,
        message: "A previously rejected prospect contract has been updated and resubmitted.",
        link: "/admin/contracts/client-contracts",
        entityType: "client_contracts",
        entityId: id,
      });
    },
    onSuccess: invalidate,
  });

  return {
    items,
    showOffices,
    setShowOffices,
    officeCount,
    isLoading: contractsQuery.isLoading,
    error: contractsQuery.error,
    refetch: contractsQuery.refetch,
    addMut,
    updateMut,
    deleteMut,
    duplicateMut,
    updateStageMut,
    resubmitMut,
  };
}

function useServiceTypes() {
  const { data = [] } = useQuery({
    queryKey: QK_SVC,
    queryFn: async (): Promise<ServiceType[]> => {
      const { data, error } = await supabase
        .from("service_types" as never)
        .select("id,name,enabled")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({ id: String(r.id), name: String(r.name) }));
    },
  });
  return data;
}

function usePayrollWindows() {
  const { data = [] } = useQuery({
    queryKey: QK_PAY,
    queryFn: async (): Promise<PayrollWindow[]> => {
      const { data, error } = await supabase
        .from("payroll_windows" as never)
        .select("id,label,window_start_day,window_end_day,processing_day,enabled")
        .order("window_start_day");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          label: String(r.label),
          windowStartDay: Number(r.window_start_day),
          windowEndDay: Number(r.window_end_day),
          processingDay: Number(r.processing_day),
        }));
    },
  });
  return data;
}

function useBillingTypes() {
  const { data = [] } = useQuery({
    queryKey: QK_BIL,
    queryFn: async (): Promise<BillingType[]> => {
      const { data, error } = await supabase
        .from("billing_types" as never)
        .select("id,name,enabled")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({ id: String(r.id), name: String(r.name) }));
    },
  });
  return data;
}

function useEsicBranches() {
  const { data = [] } = useQuery({
    queryKey: QK_ESIC,
    queryFn: async (): Promise<EsicBranch[]> => {
      const { data, error } = await supabase
        .from("esic_branches" as never)
        .select("id,esic_code,location,enabled")
        .order("esic_code");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          esicCode: String(r.esic_code ?? ""),
          location: String(r.location ?? ""),
        }));
    },
  });
  return data;
}


function useDesignations() {
  const { data = [] } = useQuery({
    queryKey: QK_DSG,
    queryFn: async (): Promise<Designation[]> => {
      const { data, error } = await supabase
        .from("designations" as never)
        .select("id,name,code,enabled")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code ?? ""),
        }));
    },
  });
  return data;
}

function useRolesList() {
  const { data = [] } = useQuery({
    queryKey: ["admin", "roles-list"],
    queryFn: async (): Promise<RoleRow[]> => fetchRoles(),
  });
  return data;
}


export function mapAllowanceTypeRow(r: Record<string, unknown>): AllowanceType {
  return ({
          id: String(r.id),
          name: String(r.name),
          displayName: String(r.display_name || r.name),
          shortName: String(r.short_name ?? ""),
          isDefault: Boolean(r.is_default),
          calcType: (String(r.calc_type ?? "fixed") as "fixed" | "percentage"),
          percentage: Number(r.percentage ?? 0),
          baseComponents: Array.isArray(r.base_components)
            ? (r.base_components as { label: string; operator: "+" | "-" }[])
            : [],
          capAmount: r.cap_amount == null ? null : Number(r.cap_amount),
          includeInOt: r.include_in_ot == null ? true : Boolean(r.include_in_ot),
          formulaMode: r.formula_mode == null ? null : String(r.formula_mode),
          formulaExpression: r.formula_expression == null ? null : String(r.formula_expression),
          formulaVersion: r.formula_version == null ? null : Number(r.formula_version),
          fixedCalcMethod: (String(r.fixed_calc_method ?? "flat") as "flat" | "per_duty"),
          fixedDutyComponents: Array.isArray(r.fixed_duty_components)
            ? ((r.fixed_duty_components as string[]).filter((b) =>
                ["p_days","ot_days","ph_days","other_paid_days"].includes(b),
              ) as ("p_days"|"ot_days"|"ph_days"|"other_paid_days")[])
            : [],
          fixedDutyDivisor: (["base_days","days_in_month","payable_days","fixed_26"].includes(String(r.fixed_duty_divisor))
            ? (r.fixed_duty_divisor as "base_days"|"days_in_month"|"payable_days"|"fixed_26")
            : "base_days"),
        });
}

export function useAllowanceTypes() {
  const { data = [] } = useQuery({
    queryKey: QK_ALW,
    queryFn: async (): Promise<AllowanceType[]> => {
      const { data, error } = await supabase
        .from("allowance_types" as never)
        .select("id,name,display_name,short_name,is_default,enabled,calc_type,percentage,base_components,cap_amount,include_in_ot,formula_mode,formula_expression,formula_version,fixed_calc_method,fixed_duty_components,fixed_duty_divisor,created_at")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map(mapAllowanceTypeRow);
    },
  });
  return data;
}

function useContractResources(contractId: string | null) {
  const { data = [] } = useQuery({
    queryKey: ["admin", "contract-resources", contractId ?? "none"],
    enabled: !!contractId,
    // Rates must always be read fresh when a contract opens: a cached copy
    // shows outdated rates and, if saved, writes them back over new ones.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<ContractResource[]> => {
      if (!contractId) return [];
      const { data, error } = await supabase
        .from("contract_resources" as never)
        .select(
          "id,designation_id,role_key,service_type_id,quantity,shift_hours,components,sort_order,payroll_day_base_id,billing_day_base_id,invoice_present_cap,benefits,deductions,employer_contributions,round_off_final,round_off_totals,ot_multiplier,ot_basis,ot_formula,ot_esi,ot_hourly_rate,ot_hourly_esic,invoice_ed_rate_formula,invoice_ed_per_hour,invoice_ed_label,invoice_day_rate_formula,salary_structure,experience_band,experience_pair_designation_id",
        )
        .eq("contract_id", contractId)
        .order("sort_order");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[]).map(mapContractResourceRow);
    },
  });
  return data;
}

/** One saved contract_resources row → ContractResource (also used by the rate audit). */
/** A role as its contract_resources row (without contract_id / sort_order) — the one mapping used by the
 *  contract save and by Sales proposals built with the same editor (copied into the contract as built). */
export function contractResourceToRow(r: ContractResource) {
  return {
    designation_id: r.designationId || null,
    role_key: r.roleKey || null,
    service_type_id: r.serviceTypeId || null,
    quantity: r.quantity,
    shift_hours: normShift(Number(r.shiftHours)),
    components: r.components,
    gross: r.components.reduce((s, c) => s + (Number(c.amount) || 0), 0),
    payroll_day_base_id: r.payrollDayBaseId || null,
    billing_day_base_id: r.billingDayBaseId || null,
    invoice_present_cap: r.invoicePresentCap === true,
    benefits: r.benefits,
    deductions: r.deductions,
    employer_contributions: r.employerContributions,
    round_off_final: r.roundOffFinal === true,
    round_off_totals: r.roundOffTotals ?? {},
    ot_multiplier: Number(r.otMultiplier) > 0 ? Number(r.otMultiplier) : 1,
    ot_basis: r.otBasis ?? "components",
    ot_formula: r.otBasis === "formula" ? (r.otFormula ?? "").trim() || null : null,
    ot_esi: r.otEsi?.enabled ? r.otEsi : null,
    ot_hourly_rate: r.otBasis === "hourly" ? Number(r.otHourlyRate) || 0 : null,
    ot_hourly_esic: r.otBasis === "hourly" ? Number(r.otHourlyEsic) || 0 : null,
    invoice_ed_rate_formula: r.invoiceEdRateFormula?.trim() || null,
    invoice_day_rate_formula: r.invoiceDayRateFormula?.trim() || null,
    invoice_ed_per_hour: r.invoiceEdPerHour === true,
    invoice_ed_label: r.invoiceEdLabel?.trim() || null,
    // Never wipe a salary structure a screen did not load (undefined). A deliberate "none" is
    // saved as {} — the database ignores a NULL over an existing structure (stale screens).
    ...(r.salaryStructure === undefined ? {} : { salary_structure: salaryLinesToJson(r.salaryStructure) ?? {} }),
    ...(r.experienceBand === undefined ? {} : {
      experience_band: r.experienceBand || null,
      experience_pair_designation_id: r.experienceBand ? r.experiencePairDesignationId || null : null,
    }),
  };
}

export function mapContractResourceRow(r: Record<string, unknown>): ContractResource {
  return ({
        id: String(r.id),
        designationId: r.designation_id ? String(r.designation_id) : "",
        roleKey: r.role_key ? String(r.role_key) : null,
        serviceTypeId: r.service_type_id ? String(r.service_type_id) : "",
        quantity: Number(r.quantity ?? 1),
        shiftHours: normShift(Number(Number(r.shift_hours ?? 8))),
        components: Array.isArray(r.components)
          ? (r.components as ResourceComponent[])
          : [],
        payrollDayBaseId: r.payroll_day_base_id ? String(r.payroll_day_base_id) : null,
        billingDayBaseId: r.billing_day_base_id ? String(r.billing_day_base_id) : null,
        invoicePresentCap: r.invoice_present_cap === true,
        benefits: normalizeFormulaLineBases<BenefitItem>(r.benefits),
        deductions: normalizeFormulaLineBases<BenefitItem>(r.deductions),
        employerContributions: normalizeFormulaLineBases<BenefitItem>(r.employer_contributions),
        roundOffFinal: r.round_off_final === true,
        roundOffTotals: (r.round_off_totals ?? {}) as Record<string, boolean>,
        otMultiplier: Number(r.ot_multiplier ?? 1) || 1,
        otFormula: (r as { ot_formula?: string | null }).ot_formula ?? "",
        otEsi: normalizeOtEsi((r as { ot_esi?: unknown }).ot_esi),
        otHourlyRate: (r as { ot_hourly_rate?: number | null }).ot_hourly_rate == null ? null : Number((r as { ot_hourly_rate?: number | null }).ot_hourly_rate),
        otHourlyEsic: (r as { ot_hourly_esic?: number | null }).ot_hourly_esic == null ? null : Number((r as { ot_hourly_esic?: number | null }).ot_hourly_esic),
        otBasis: ((r as { ot_basis?: string }).ot_basis ?? "components") as "components" | "gross" | "earned_gross" | "formula" | "hourly",
        invoiceEdRateFormula: (r as { invoice_ed_rate_formula?: string | null }).invoice_ed_rate_formula ?? null,
        invoiceDayRateFormula: (r as { invoice_day_rate_formula?: string | null }).invoice_day_rate_formula ?? null,
        invoiceEdPerHour: (r as { invoice_ed_per_hour?: boolean | null }).invoice_ed_per_hour === true,
        invoiceEdLabel: (r as { invoice_ed_label?: string | null }).invoice_ed_label ?? null,
        // undefined = this read did not load the column: saving then leaves it untouched.
        salaryStructure: "salary_structure" in r ? salaryLinesFromJson(r as Record<string, unknown>) : undefined,
        experienceBand: "experience_band" in r
          ? (r.experience_band === "regular" || r.experience_band === "increment" ? r.experience_band : null)
          : undefined,
        experiencePairDesignationId: r.experience_pair_designation_id ? String(r.experience_pair_designation_id) : null,
      });
}

export function useBillingDayBases() {
  const { data = [] } = useQuery({
    queryKey: QK_BDB,
    queryFn: async (): Promise<PayrollDayBase[]> => {
      const { data, error } = await supabase
        .from("billing_day_bases" as never)
        .select("id,name,code,method,fixed_days,weekly_off_day,included_weekdays,enabled,sort_order,weekly_off_top_up")
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code),
          method: r.method as PayrollDayBase["method"],
          fixedDays: r.fixed_days == null ? null : Number(r.fixed_days),
          weeklyOffDay: r.weekly_off_day == null ? null : Number(r.weekly_off_day),
          includedWeekdays: Array.isArray(r.included_weekdays)
            ? (r.included_weekdays as unknown[]).map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
            : null,
          enabled: Boolean(r.enabled ?? true),
          sortOrder: Number(r.sort_order ?? 0),
          weeklyOffTopUp: r.weekly_off_top_up === true,
        }));
    },
  });
  return data;
}

export function usePayrollDayBases() {
  const { data = [] } = useQuery({
    queryKey: QK_PDB,
    queryFn: async (): Promise<PayrollDayBase[]> => {
      const { data, error } = await supabase
        .from("payroll_day_bases" as never)
        .select("id,name,code,method,fixed_days,weekly_off_day,included_weekdays,enabled,sort_order,weekly_off_top_up")
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code),
          method: r.method as PayrollDayBase["method"],
          fixedDays: r.fixed_days == null ? null : Number(r.fixed_days),
          weeklyOffDay: r.weekly_off_day == null ? null : Number(r.weekly_off_day),
          includedWeekdays: Array.isArray(r.included_weekdays)
            ? (r.included_weekdays as unknown[]).map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
            : null,
          enabled: Boolean(r.enabled ?? true),
          sortOrder: Number(r.sort_order ?? 0),
          weeklyOffTopUp: r.weekly_off_top_up === true,
        }));
    },
  });
  return data;
}

export function mapCostComponentRow(r: Record<string, unknown>): CostComponentOption {
  return ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code ?? ""),
          calcType: (r.calc_type as "percentage" | "fixed") ?? "percentage",
          percentage: Number(r.percentage ?? 0),
          baseComponents: Array.isArray(r.base_components)
            ? (r.base_components as { label: string; operator: "+" | "-" }[])
            : [],
          capAmount: r.cap_amount == null ? null : Number(r.cap_amount),
          capFlatAmount: r.cap_flat_amount == null ? null : Number(r.cap_flat_amount),
          amount: r.amount == null ? null : Number(r.amount),
          state: String(r.state ?? "N/A"),
          description: String(r.description ?? "").trim(),
          party: (["employee", "employer", "both"].includes(String(r.party))
            ? (r.party as "employee" | "employer" | "both")
            : "both"),
          deductionCalcType:
            (String(r.deduction_calc_type ?? "earned_salary") as "earned_salary" | "fixed_amount"),
          fixedCalcMethod:
            (String(r.fixed_calc_method ?? "flat") as FixedCalcMethod),
          fixedDutyComponents: Array.isArray(r.fixed_duty_components)
            ? ((r.fixed_duty_components as string[]).filter((b) =>
                ["p_days","ot_days","ph_days","other_paid_days"].includes(b),
              ) as FixedDutyBucket[])
            : [],
          fixedDutyDivisor: (["base_days","days_in_month","payable_days","fixed_26"].includes(String(r.fixed_duty_divisor))
            ? (r.fixed_duty_divisor as FixedDutyDivisor)
            : "base_days"),
          formulaMode: r.formula_mode == null ? null : String(r.formula_mode),
          formulaExpression: r.formula_expression == null ? null : String(r.formula_expression),
          formulaVersion: r.formula_version == null ? null : Number(r.formula_version),
        });
}

export function useCostComponentOptions() {
  const { data = [] } = useQuery({
    queryKey: QK_CC,
    queryFn: async (): Promise<CostComponentOption[]> => {
      const { data, error } = await supabase
        .from("cost_components" as never)
        .select("id,name,code,calc_type,percentage,base_components,cap_amount,cap_flat_amount,amount,state,enabled,sort_order,deduction_calc_type,fixed_calc_method,fixed_duty_components,fixed_duty_divisor,description,formula_mode,formula_expression,formula_version,party")
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map(mapCostComponentRow);
    },

  });
  return data;
}

/** Compute total payable days for a resource in the current month, based on the payroll-day base rule. */
function computePayableDays(base: PayrollDayBase | undefined, ref: Date = new Date()): number {
  if (!base) return 0;
  const year = ref.getFullYear();
  const month = ref.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  if (base.method === "fixed_days") return Number(base.fixedDays) || 0;
  if (base.method === "fixed_annual_average") return 30.4166;
  if (base.method === "actual_days") return daysInMonth;
  if (base.method === "actual_minus_days") return Math.max(1, daysInMonth - (Number(base.fixedDays) || 0));
  if (base.method === "actual_minus_weekly_off") {
    const off = base.weeklyOffDay == null ? 0 : Number(base.weeklyOffDay); // 0=Sun..6=Sat
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      if (new Date(year, month, d).getDay() === off) count++;
    }
    return daysInMonth - count;
  }
  if (base.method === "custom_weekdays") {
    const allowed = base.includedWeekdays ?? [];
    if (allowed.length === 0) return 0;
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      if (allowed.includes(new Date(year, month, d).getDay())) count++;
    }
    return count;
  }
  return daysInMonth;
}

const ESI_CONTRACT_NOTE = "Calculated in payroll from earned gross minus washing/conveyance";
const ESI_COMPONENT_RE = /\b(?:e[er]\s*)?e?si(c)?\b/i;

function isEsiItem(item: { name?: unknown } | null | undefined): boolean {
  return ESI_COMPONENT_RE.test(String(item?.name ?? ""));
}

export function hasConfiguredFormula(item: { formulaExpression?: string | null }): boolean {
  return !!item.formulaExpression?.trim();
}

// ---- Canonical statutory masters -----------------------------------------
// EPF must be computed on (Gross − HRA) with the ₹15,000 wage ceiling, i.e.
// ₹1,800 employee / ₹1,950 employer once the base crosses the ceiling, and
// ESIC on (earned gross − washing − conveyance). Contract rows that still
// point at an uncapped EPF master, or at an ESI master with no formula, are
// re-linked to these canonical masters so every contract uses the correct
// statutory formula without manual re-selection.
const EPF_COMPONENT_RE = /(epf|provident\s*fund|\bpf\b)/i;

function isEpfItem(item: { name?: unknown } | null | undefined): boolean {
  return EPF_COMPONENT_RE.test(String(item?.name ?? ""));
}

const CANONICAL_STATUTORY_CODES = {
  employee: { epf: "EPFEMPLOYEECONTRIBUTIONGROSSHRA", esi: "ESIEMPLOYEECONTRIBUTIONGROSS" },
  employer: { epf: "EPFEMPLOYERCONTRIBUTIONGROSSHRA", esi: "ESIEMPLOYERCONTRIBUTIONNET" },
} as const;

function isEmployerStatutoryRow(item: { name?: unknown }): boolean {
  return /^\s*er\b|employer/i.test(String(item?.name ?? ""));
}

/**
 * Returns the canonical statutory master a row should use, or undefined when
 * the row is already correctly configured (capped EPF, or ESI with a formula).
 */
function canonicalStatutoryMaster(
  item: { name?: unknown; calcType?: string | null; capAmount?: number | null; formulaExpression?: string | null },
  masters: CostComponentOption[],
): CostComponentOption | undefined {
  // Exact source-card amounts are intentionally fixed. Keep their master link
  // for auditability without replacing the saved amount with a generic rule.
  if (item.calcType === "fixed" && !hasConfiguredFormula(item)) return undefined;
  const party = isEmployerStatutoryRow(item) ? "employer" : "employee";
  const byCode = (code: string) => masters.find((m) => (m.code ?? "").toUpperCase() === code);
  if (isEpfItem(item)) {
    const capped = Number(item.capAmount) > 0;
    if (capped || hasConfiguredFormula(item)) return undefined;
    return byCode(CANONICAL_STATUTORY_CODES[party].epf);
  }
  if (isEsiItem(item) && !hasConfiguredFormula(item)) {
    return byCode(CANONICAL_STATUTORY_CODES[party].esi);
  }
  return undefined;
}


// ESI rows fall back to the statutory calc only when no custom formula is set
// in Cost Component Manager. When a formula IS configured the row uses its own
// evaluated amount instead of the statutory 0.75% / 3.25% override.
// Statutory ESI = a percentage ESI line without its own formula. A line with no calculation
// type (e.g. "ESIC / Medical Insurance" ₹2,000 flat) is a saved amount, never recomputed.
function isStatutoryEsi(item: { name?: unknown; calcType?: string | null; formulaExpression?: string | null } | null | undefined): boolean {
  return isEsiItem(item) && item?.calcType === "percentage" && !hasConfiguredFormula(item ?? {});
}

function contractTotalAmount(item: { name?: unknown; amount?: unknown; formulaExpression?: string | null }): number {
  if (isStatutoryEsi(item)) return 0;
  return Number(item.amount) || 0;
}

export type EditorTotalsInput = {
  components: ResourceComponent[];
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
  roundOffFinal?: boolean;
  roundOffTotals?: Record<string, boolean>;
};

/**
 * Totals of one contract role as the rate editor shows them. Billing totals come from
 * `contractBillingTotals` after `refreshBillingAddOns` — the very calculation the resource
 * list and invoices use — so the figure inside a role always equals the figure outside.
 * Only statutory ESI lines (percentage, no formula) are filled with the live ESI amount,
 * and Save stores that same amount (`resolveStatutoryEsiLines`).
 */
export function contractEditorTotals(r: EditorTotalsInput, opts: { liveEsi?: boolean } = {}) {
  const resolved = resolveStatutoryEsiLines(r, opts.liveEsi === true);
  const refreshed = refreshBillingAddOns({
    components: resolved.components,
    benefits: resolved.benefits,
    deductions: resolved.deductions,
    employerContributions: resolved.employerContributions,
  });
  const totals = contractBillingTotals({
    components: refreshed.components,
    benefits: refreshed.benefits,
    employerContributions: refreshed.employerContributions,
    roundOffFinal: r.roundOffFinal === true,
    roundOffTotals: r.roundOffTotals ?? {},
  });
  const roundTotals = r.roundOffTotals ?? {};
  const rt = (k: string, v: number) => (roundTotals[k] ? Math.round(v) : v);
  const deductions = rt("deductions", resolved.deductions.reduce((s, b) => s + (Number(b.amount) || 0), 0));
  const net = rt("net", totals.gross - deductions);
  const addOns = [...refreshed.benefits, ...refreshed.employerContributions];
  return {
    ...totals,
    deductions,
    net,
    esiEmployeeAmount: resolved.esiEmployeeAmount,
    esiEmployerAmount: resolved.esiEmployerAmount,
    /** Add-on lines with the amounts billing uses (same order as saved). */
    relieverLines: addOns.filter(isRelieverLine) as BenefitItem[],
    mgmtFeeLines: addOns.filter(isMgmtFeeLine) as BenefitItem[],
  };
}

/**
 * Salary (payroll) column of the rate grid. Each line's salary rule (`salary-structure`)
 * is applied and the role is settled with the editor's own steps; "same as billing"
 * lines show the billing figure plus whatever another line's rule changed in their base
 * (settled salary − settled billing), so a role with no salary rule shows the billing
 * figures to the paisa. Billing add-ons (reliever, management fee) are billing only.
 */
/** A role's salary structure (payroll only), in editor shape. */
export type SalaryLines = {
  components: ResourceComponent[];
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
};

export function salaryLinesFromJson(row: Record<string, unknown> | null | undefined): SalaryLines | null {
  return salaryLinesFromJsonOf<ResourceComponent, BenefitItem>(row);
}

export function cloneSalaryLines(s: SalaryLines): SalaryLines {
  return {
    components: s.components.map((c) => ({ ...c, amount: Number(c.amount) || 0 })),
    benefits: s.benefits.map(cloneBenefitItem),
    deductions: s.deductions.map(cloneBenefitItem),
    employerContributions: s.employerContributions.map(cloneBenefitItem),
  };
}

export type SalarySettled = {
  lines: SalaryLines;
  gross: number;
  /** Quarterly / half-yearly / yearly earnings — not in the monthly gross, paid at cycle end. */
  periodic: number;
  deductions: number;
  net: number;
  employer: number;
  /** Monthly cost of the salary: gross + periodic + employer contributions. */
  cost: number;
  /** Reliever charges + management fee kept in the salary structure (same as billing). */
  addOns: number;
};

/**
 * The salary structure worked out the way payroll pays it: earnings settle on their own
 * formulas; deductions and contributions are worked out on the MONTHLY earnings only
 * (periodic lines are paid later and carry no PF/ESIC/PT); statutory ESI is live.
 */
export function settleSalaryLines(s: SalaryLines, allowanceTypes: AllowanceType[]): SalarySettled {
  const amt = (x: { amount?: unknown }) => Number(x.amount) || 0;
  let comps = s.components;
  for (let i = 0; i < 10; i++) {
    const next = settleStepComponents(comps, allowanceTypes);
    const stable = next.every((c, k) => Math.abs(amt(c) - amt(comps[k])) < 0.005);
    comps = next;
    if (stable) break;
  }
  const bens = settleStepBenefits(s.benefits, comps, allowanceTypes);
  const monthly = <L extends { payout?: unknown }>(l: L) => payoutOf(l) === "monthly";
  const mComps = comps.filter(monthly);
  const mBens = bens.filter(monthly);
  const deds = settleStepDeductions(s.deductions, mComps, mBens, allowanceTypes);
  const emp = settleStepEmployer(s.employerContributions.filter((b) => !isBillingAddOn(b)), mComps, mBens, allowanceTypes);
  const esiRaw = resolveStatutoryEsiLines({ components: mComps, benefits: mBens, deductions: deds, employerContributions: emp }, true);
  // Payroll's own ESIC limit (esiCeilingDecision): above it every ESI line is 0 on the
  // salary side, formula lines included — the screen must show what the payslip pays.
  const monthlyGross = mComps.reduce((x, c) => x + amt(c), 0);
  const esiLimit = esiCeilingDecision({
    deductions: esiRaw.deductions as never,
    employerContributions: esiRaw.employerContributions as never,
    rateComponents: mComps as never,
    earnedComponents: mComps as never,
    earnedGrossExcludingEd: monthlyGross,
    savedContractOnly: true,
  });
  const esiZeroed = esiLimit.hasSavedCeiling && esiLimit.above;
  const esi = esiZeroed
    ? { ...esiRaw, deductions: zeroEsiAboveCeiling(esiRaw.deductions as never) as typeof esiRaw.deductions, employerContributions: zeroEsiAboveCeiling(esiRaw.employerContributions as never) as typeof esiRaw.employerContributions }
    : esiRaw;
  const t = contractEditorTotals(
    { components: mComps, benefits: mBens, deductions: esi.deductions, employerContributions: esi.employerContributions, roundOffTotals: {} },
    { liveEsi: !esiZeroed },
  );
  const periodic = Math.round([...comps, ...bens].filter((l) => !monthly(l)).reduce((x, l) => x + amt(l), 0) * 100) / 100;
  // Reliever / management fee stay in the salary structure exactly as in billing (worked
  // out on the salary's own Total CTC) and keep their place in the list.
  const addOnsIn = s.employerContributions.filter((b) => isBillingAddOn(b));
  const refreshed = (refreshBillingAddOns({
    components: mComps as never,
    benefits: mBens as never,
    employerContributions: [...esi.employerContributions, ...addOnsIn] as never,
  }).employerContributions ?? []) as unknown as BenefitItem[];
  const settledAddOns = refreshed.slice(esi.employerContributions.length);
  let ai = 0;
  let ei = 0;
  const empOrdered = s.employerContributions.map((b) => (isBillingAddOn(b) ? settledAddOns[ai++] ?? b : esi.employerContributions[ei++] ?? b));
  for (; ei < esi.employerContributions.length; ei++) empOrdered.push(esi.employerContributions[ei]);
  const addOnTotal = Math.round(settledAddOns.reduce((x, l) => x + amt(l), 0) * 100) / 100;
  return {
    addOns: addOnTotal,
    lines: { components: comps, benefits: bens, deductions: esi.deductions, employerContributions: empOrdered },
    gross: t.gross,
    periodic,
    deductions: t.deductions,
    net: t.net,
    employer: t.employer,
    cost: Math.round((t.gross + periodic + t.employer) * 100) / 100,
  };
}

/** What the ESIC limit is tested on in a salary structure (monthly earnings only, as payroll does). */
export const salaryEsicInput = (l: SalaryLines) => ({
  deductions: l.deductions as never,
  employerContributions: l.employerContributions as never,
  rateLines: l.components.filter((c) => payoutOf(c) === "monthly") as never,
});

/** A fresh salary structure from the billing lines the user picked (copies — no link back). */
/** "section|pay-item name" keys of every billing line (matches the Salary tick's name rule). */
/** Stable fingerprint of one structure line (key order and numeric amounts normalised). */
function lineFingerprint(l: unknown): string {
  const o = (l ?? {}) as Record<string, unknown>;
  return JSON.stringify(Object.keys(o).sort().reduce<Record<string, unknown>>((acc, k) => {
    acc[k] = k === "amount" ? Number(o[k]) || 0 : o[k];
    return acc;
  }, {}));
}

/** Salary lines copied from billing, keyed "section|name" → fingerprint of the copy as placed in salary. */
function linkSalaryLines(lines: SalaryLines | null, keyOf: (l: { name?: string }) => string): Map<string, string> {
  const m = new Map<string, string>();
  if (!lines) return m;
  for (const sec of ["components", "benefits", "deductions", "employerContributions"] as const)
    for (const l of lines[sec] as { name?: string }[]) m.set(`${sec}|${keyOf(l)}`, lineFingerprint(l));
  return m;
}
const payKey = (l: { name?: string }) => standardPayItemName(String(l.name ?? "")).trim().toLowerCase().replace(/\s+/g, " ");

function billingKeysOf(b: SalaryLines): string[] {
  const k = (l: { name?: string }) => standardPayItemName(String(l.name ?? "")).trim().toLowerCase().replace(/\s+/g, " ");
  return (["components", "benefits", "deductions", "employerContributions"] as const).flatMap((sec) => (b[sec] as { name?: string }[]).map((l) => `${sec}|${k(l)}`));
}

/**
 * Links of a SAVED salary structure: every salary line still identical to its billing line
 * (same formula, amount, rounding…; the payout cycle ignored) follows billing while the role
 * is edited, like a spreadsheet — change billing Basic and the matching salary Basic moves too.
 * A line changed in salary has its own value and is never linked.
 */
export function linkIdenticalSalaryLines(salary: SalaryLines | null, billing: SalaryLines): Map<string, string> {
  const m = new Map<string, string>();
  if (!salary) return m;
  const noPayout = (l: unknown) => { const { payout: _p, ...rest } = (l ?? {}) as Record<string, unknown>; return lineFingerprint(rest); };
  const copies = salaryLinesFromBilling(billing, () => true);
  for (const sec of ["components", "benefits", "deductions", "employerContributions"] as const) {
    const fresh = copies[sec] as { name?: string }[];
    for (const l of salary[sec] as { name?: string }[]) {
      const b = fresh.find((x) => payKey(x) === payKey(l));
      if (b && noPayout(b) === noPayout(l)) m.set(`${sec}|${payKey(l)}`, lineFingerprint(l));
    }
  }
  return m;
}

export function salaryLinesFromBilling(
  billing: SalaryLines,
  pick: (section: keyof SalaryLines, line: ResourceComponent | BenefitItem) => boolean,
): SalaryLines {
  // The management fee (an add-on) is margin, never a salary cost (owner 15-Dec) — it is never copied into salary.
  // Reliever charges are copied: they are a real cost (paid to the relievers).
  const keep = (l: { name?: unknown }) => !isMgmtFeeLine(l);
  return cloneSalaryLines({
    components: billing.components.filter((c) => pick("components", c)),
    benefits: billing.benefits.filter((b) => keep(b) && pick("benefits", b)),
    deductions: billing.deductions.filter((b) => pick("deductions", b)),
    employerContributions: billing.employerContributions.filter((b) => keep(b) && pick("employerContributions", b)),
  });
}

/** Statutory ESI (percentage line without a formula) filled with the live ESI amount. */
export function resolveStatutoryEsiLines<T extends EditorTotalsInput>(r: T, liveEsi = true) {
  const components = r.components ?? [];
  const benefits = r.benefits ?? [];
  const deductions = r.deductions ?? [];
  const employerContributions = r.employerContributions ?? [];
  const sumOf = (lines: { amount?: unknown }[]) => lines.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const washing = sumOf(components.filter((c) => /\bwashing\b/i.test(c.name)));
  const conveyance = sumOf(components.filter((c) => /\bconveyance\b|\bconv\.?\b/i.test(c.name)));
  // Payroll's statutory ESI base: earned wage components (no benefits) − washing − conveyance.
  const esiBase = Math.max(0, sumOf(components) - washing - conveyance);
  const esiEmpItem = deductions.find(isEsiItem);
  const esiErItem = employerContributions.find(isEsiItem);
  const esiEmpPct = esiEmpItem && Number(esiEmpItem.percentage) > 0 ? Number(esiEmpItem.percentage) : 0.75;
  const esiErPct = esiErItem && Number(esiErItem.percentage) > 0 ? Number(esiErItem.percentage) : 3.25;
  const esiCap =
    (esiEmpItem && Number(esiEmpItem.capAmount) > 0 && Number(esiEmpItem.capAmount)) ||
    (esiErItem && Number(esiErItem.capAmount) > 0 && Number(esiErItem.capAmount)) ||
    21000;
  const esiEligible = esiBase > 0 && esiBase <= esiCap;
  // A role that has only been opened shows its saved statutory ESI (what the list, view and
  // invoice use). The live amount is filled in only once the user has changed a line.
  const savedEsi = (list: BenefitItem[]) => Number(list.find((b) => isStatutoryEsi(b))?.amount) || 0;
  const esiEmployeeAmount = !liveEsi ? savedEsi(deductions) : esiEligible ? Math.ceil(esiBase * (esiEmpPct / 100)) : 0;
  const esiEmployerAmount = !liveEsi ? savedEsi(employerContributions) : esiEligible ? Math.ceil(esiBase * (esiErPct / 100)) : 0;
  const fill = (list: BenefitItem[], amount: number) =>
    list.map((b) => (isStatutoryEsi(b) && Number(b.amount) !== amount ? { ...b, amount } : b));
  return {
    ...r,
    components,
    benefits,
    deductions: fill(deductions, esiEmployeeAmount),
    employerContributions: fill(employerContributions, esiEmployerAmount),
    esiEmployeeAmount,
    esiEmployerAmount,
  };
}

/** Editor-normalised copy of a saved role (one reliever + one management fee). */
export function normalizeResourceForEditor<T extends EditorTotalsInput>(r: T): T {
  const clone = (x: BenefitItem) => cloneBenefitItem(x);
  const n = normalizeBillingAddOns((r.benefits ?? []).map(clone), (r.employerContributions ?? []).map(clone));
  return { ...r, components: (r.components ?? []).map((c) => ({ ...c, amount: Number(c.amount) || 0 })), deductions: (r.deductions ?? []).map(clone), benefits: n.benefits, employerContributions: n.employerContributions };
}

function addFormulaAliases(ctx: FormulaContext, amount: number, labels: Array<string | null | undefined>) {
  const keys = new Set<string>();
  const compact = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const aliases: Record<string, string[]> = {
    splallow: ["spl_allow", "specialallowance", "special_allowance"],
    splallowance: ["spl_allowance", "specialallowance", "special_allowance"],
    specialallowance: ["special_allowance", "splallow", "spl_allow", "splallowance", "spl_allowance"],
    convallow: ["conv_allow", "conveyanceallowance", "conveyance_allowance"],
    conveyanceallowance: ["conveyance_allowance", "convallow", "conv_allow"],
    wa: ["washingallowance", "washing_allowance"],
    washingallowance: ["washing_allowance", "wa"],
    hra: ["houserentallowance", "house_rent_allowance"],
    houserentallowance: ["house_rent_allowance", "hra"],
    // Statutory PF bases are written as gross - hra - wa - bonus - lww, so the
    // long printed names must also feed the short formula variables.
    bonusexgratia: ["bonus", "exgratia", "bonus_exgratia"],
    exgratia: ["bonus", "exgratia"],
    bonus: ["bonus"],
    leavewithwages: ["lww", "leave_with_wages"],
    lww: ["leavewithwages", "leave_with_wages"],
    paidholiday: ["ph", "paid_holiday"],
    paidholidays: ["ph", "paid_holiday"],
    basicda: ["basic"],
  };
  for (const label of labels) {
    const raw = String(label ?? "").trim();
    if (!raw) continue;
    keys.add(slugifyVar(raw));
    keys.add(compact(raw));
    const canonical = raw
      .replace(/[\s\-_]*[\(\[]?\s*\d+(?:\.\d+)?\s*%\s*[\)\]]?\s*$/gi, "")
      .replace(/[\s\-_]+\d+(?:\.\d+)?\s*$/g, "")
      .trim();
    if (canonical) {
      keys.add(slugifyVar(canonical));
      keys.add(compact(canonical));
      for (const alias of aliases[compact(canonical)] ?? []) keys.add(alias);
    }
    // Source-card rows often carry extra qualifiers the statutory formulas
    // must still resolve, e.g. "HRA 40% (Basic+DA) Exact" → "hra". Strip any
    // parenthetical base, a trailing "Exact" marker and inline percentages,
    // then re-run the alias map so PF bases like Gross − HRA − Bonus see the
    // real amounts instead of ₹0.
    const stripped = raw
      .replace(/[\(\[][^\)\]]*[\)\]]/g, " ")
      .replace(/\bexact\b/gi, " ")
      .replace(/\d+(?:\.\d+)?\s*%/g, " ")
      .replace(/[\s\-_]+/g, " ")
      .trim();
    if (stripped && compact(stripped) !== compact(canonical)) {
      keys.add(slugifyVar(stripped));
      keys.add(compact(stripped));
      for (const alias of aliases[compact(stripped)] ?? []) keys.add(alias);
    }
  }
  for (const key of keys) {
    if (!key) continue;
    ctx[key] = Math.round(((ctx[key] ?? 0) + amount) * 100) / 100;
  }
}

function allowanceLabelKey(label: string | null | undefined): string {
  return String(label ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findAllowanceForResourceComponent(
  component: Pick<ResourceComponent, "allowanceId" | "name">,
  allowanceTypes: AllowanceType[],
): AllowanceType | undefined {
  const byId = allowanceTypes.find((a) => a.id === component.allowanceId);
  if (byId) return byId;

  const componentKey = allowanceLabelKey(component.name);
  if (!componentKey) return undefined;
  const exact = allowanceTypes.find((a) =>
    [a.name, a.displayName, a.shortName].some((label) => allowanceLabelKey(label) === componentKey),
  );
  if (exact) return exact;

  const stripSuffix = (label: string) =>
    allowanceLabelKey(
      label
        .replace(/[\s\-_]*[\(\[]?\s*\d+(?:\.\d+)?\s*%\s*[\)\]]?\s*$/gi, "")
        .replace(/[\s\-_]+\d+(?:\.\d+)?\s*$/g, ""),
    );
  const canonicalKey = stripSuffix(component.name);
  if (!canonicalKey) return undefined;
  const candidates = allowanceTypes.filter((a) =>
    [a.name, a.displayName, a.shortName].some((label) => stripSuffix(label) === canonicalKey),
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

function syncResourceComponentMasterFields(
  component: ResourceComponent,
  allowanceTypes: AllowanceType[],
): ResourceComponent {
  const at = findAllowanceForResourceComponent(component, allowanceTypes);
  if (!at) return { ...component };
  // Imported source-card rows can retain a master ID for traceability while
  // deliberately locking the exact printed amount. Do not put the generic
  // master formula back onto those rows when the contract editor opens.
  if (component.calcType === "fixed" && !hasConfiguredFormula(component)) {
    return { ...component };
  }
  return {
    ...component,
    allowanceId: at.id,
    // Keep the saved line name: other lines' formulas, payroll and invoices refer to pay
    // lines by it (e.g. a reliever on `paid_holiday`). Renaming to the master's short name
    // on open changed those formulas — CLI2949 reliever read Paid Holiday as ₹0.
    name: component.name?.trim() ? component.name : at.shortName || at.displayName || at.name,
    // Per-resource OT selection — keep the resource's own choice.
    includeInOt: component.includeInOt !== false,

    formulaMode: at.formulaMode ?? null,
    formulaExpression: at.formulaExpression ?? null,
    formulaVersion: at.formulaVersion ?? null,
  };
}

/**
 * Reliever charges and the management fee are billing add-ons, never wage or
 * CTC lines. They sit *after* Total CTC: CTC + reliever = Billing Rate,
 * + management fee = Final Billing Rate.
 */
/**
 * True when a formula uses Total CTC (`ctc`, `total_ctc`, `totalctc`).
 * `\bctc\b` alone misses `total_ctc` because `_` is a word character, which
 * made CTC-based lines (e.g. reliever = total_ctc / 6) evaluate before the
 * employer lines existed, so Total CTC collapsed to Gross.
 */
export function formulaReferencesCtc(expr: string | null | undefined): boolean {
  return formulaReferencesBillingBase(expr);
}
// One classifier for the whole app (contract-billing-addons).
export { isMgmtFeeLine, isRelieverLine };
const CUSTOM_MANAGEMENT_FEE_ID = "__custom_management_fee__";
const CUSTOM_RELIEVER_ID = "__custom_reliever_charges__";

function normalizeBillingAddOns(
  benefits: BenefitItem[],
  employerContributions: BenefitItem[],
): { benefits: BenefitItem[]; employerContributions: BenefitItem[] } {
  const all = [...employerContributions, ...benefits.filter(isBillingAddOn)];
  const relievers = all.filter(isRelieverLine);
  const managementFees = all.filter(isMgmtFeeLine);
  const referencesCtc = (item: BenefitItem) =>
    formulaReferencesCtc(item.formulaExpression) ||
    item.baseComponents.some((base) => /^(total\s+)?ctc$/i.test(base.label.trim()));
  const reliever = [...relievers].sort(
    (a, b) => Number(referencesCtc(b)) - Number(referencesCtc(a)),
  )[0];
  const managementFee = [...managementFees].sort((a, b) => {
    const customDifference =
      Number(b.costComponentId === CUSTOM_MANAGEMENT_FEE_ID) -
      Number(a.costComponentId === CUSTOM_MANAGEMENT_FEE_ID);
    if (customDifference) return customDifference;
    return (Number(b.amount) || 0) - (Number(a.amount) || 0);
  })[0];
  // Legacy contracts could hold the same billing add-on in both benefits and
  // employer contributions. Keep exactly one canonical row of each type.
  // If duplicate management rows include a real entered amount while formula
  // rows are zero, preserve that value as a custom fixed fee.
  const canonicalManagementFee =
    managementFees.length > 1 && managementFee && Number(managementFee.amount) > 0
      ? {
          ...managementFee,
          costComponentId: CUSTOM_MANAGEMENT_FEE_ID,
          name: "Custom Management Fee",
          calcType: "fixed" as const,
          percentage: 0,
          baseComponents: [],
          capAmount: null,
          capFlatAmount: null,
          formulaMode: null,
          formulaExpression: null,
        }
      : managementFee;
  // Only true duplicates (same master or same name as the kept line) are dropped. A distinct
  // line that billing also counts as a reliever — e.g. "Increment Hike 8% (on Sub Total B +
  // Reliever)" — stays, or opening and saving the role would delete billed money.
  const sameLine = (a: BenefitItem, b: BenefitItem) =>
    (!!a.costComponentId && a.costComponentId === b.costComponentId) ||
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
  const extraRelievers: BenefitItem[] = [];
  for (const line of relievers) {
    if (line === reliever) continue;
    if (reliever && sameLine(line, reliever)) continue;
    if (extraRelievers.some((kept) => sameLine(kept, line))) continue;
    extraRelievers.push(line);
  }
  return {
    benefits: benefits.filter((item) => !isBillingAddOn(item)),
    employerContributions: [
      ...employerContributions.filter((item) => !isBillingAddOn(item)),
      ...(reliever ? [reliever] : []),
      ...extraRelievers,
      ...(canonicalManagementFee ? [canonicalManagementFee] : []),
    ],
  };
}

/* ---------------- Readable formula descriptions ---------------- */

const FORMULA_VAR_LABELS: Record<string, string> = {
  earned_gross: "Earned Gross",
  earnedgross: "Earned Gross",
  earned_wages: "Earned Gross",
  gross: "Gross",
  basic: "Basic",
  da: "DA",
  hra: "HRA",
  ctc: "Total CTC",
  total_ctc: "Total CTC",
  wa: "WA",
  conv_allow: "Conv Allow",
  conveyance: "Conveyance",
  fixed_amount: "Fixed Amount",
  payable_days: "Payable Days",
  working_days: "Working Days",
  days_in_month: "Days in Month",
  other_allowance: "Other Allowance",
  management_fee: "Management Fee",
};

/** Small grey hint after a line in the salary preview: the formula in words, or "@ 12% of Basic + DA". Never "of —". */
function previewLineHint(b: BenefitItem): string {
  if (hasConfiguredFormula(b)) return humanizeFormulaExpression(String(b.formulaExpression ?? ""));
  if (b.calcType !== "percentage") return "";
  const bases = (b.baseComponents ?? []).map((x, i) => (i === 0 ? x.label : `${x.operator} ${x.label}`)).join(" ");
  const cap = b.capAmount ? ` (cap ₹${b.capAmount.toLocaleString("en-IN")})` : "";
  return bases ? `@ ${b.percentage}% of ${bases}${cap}` : `@ ${b.percentage}%${cap}`;
}

/** Turn a raw math expression into something a human can read. */
export function humanizeFormulaExpression(raw: string): string {
  const expr = String(raw ?? "").trim();
  if (!expr) return "";
  const pretty = (s: string) =>
    s
      .replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, (t) => {
        const key = t.toLowerCase();
        if (["min", "max", "round", "floor", "ceil"].includes(key)) return key;
        return (
          FORMULA_VAR_LABELS[key] ??
          key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
        );
      })
      .replace(/\s+/g, " ")
      .trim();

  // "X * 0.75 / 100" reads much better as "0.75% of X".
  const pct = expr.match(/^\s*\(?(.+?)\)?\s*\*\s*([\d.]+)\s*\/\s*100\s*$/);
  if (pct) {
    const base = pretty(pct[1]).replace(/^\((.*)\)$/, "$1");
    return `${Number(pct[2])}% of ${base}`;
  }
  const div = expr.match(/^\s*\(?(.+?)\)?\s*\/\s*([\d.]+)\s*$/);
  if (div && !/[+\-*/]/.test(div[1])) return `${pretty(div[1])} ÷ ${Number(div[2])}`;
  return pretty(expr);
}

/**
 * Best available human description for a component row: the description kept
 * on the Cost Component / Allowance master wins, then a readable rendering of
 * the configured formula, then the percentage/base summary. Raw formula JSON
 * is never shown.
 */
export function describeComponentFormula(
  b: {
    name?: string;
    calcType?: "percentage" | "fixed";
    percentage?: number;
    baseComponents?: { label: string; operator: "+" | "-" }[];
    capAmount?: number | null;
    formulaMode?: string | null;
    formulaExpression?: string | null;
  },
  masterDescription?: string | null,
): string {
  const desc = String(masterDescription ?? "").trim();
  if (desc) return desc;
  const cfg = parseFormulaConfig(b.formulaMode ?? null, b.formulaExpression ?? null);
  if (cfg) {
    try {
      const expr = cfg.mode === "preset" ? presetToExpression(cfg.preset) : cfg.expression;
      const readable = humanizeFormulaExpression(expr ?? "");
      if (readable) return readable;
    } catch {
      /* fall through to the percentage summary */
    }
  }
  if (b.calcType === "percentage" && Number(b.percentage) > 0) {
    const base = normalizeBaseComponents(b.baseComponents)
      .map((x, i) => (i === 0 ? x.label : `${x.operator} ${x.label}`))
      .join(" ");
    return `${b.percentage}%${base ? ` of ${base}` : ""}${
      b.capAmount ? ` (cap ₹${Number(b.capAmount).toLocaleString("en-IN")})` : ""
    }`;
  }
  return "";
}


/** Compute benefit amount from a percentage component using the resource's wage components. */
type BenefitAmountInput = Pick<BenefitItem, "calcType" | "percentage" | "baseComponents" | "capAmount" | "capFlatAmount" | "amount"> & {
  formulaMode?: string | null;
  formulaExpression?: string | null;
  name?: string;
  roundOff?: boolean;
};

export function computeBenefitAmount(
  benefit: BenefitAmountInput,
  wageComponents: ResourceComponent[],
  benefitItems: BenefitItem[] = [],
  allowanceTypes: AllowanceType[] = [],
  employerItems: BenefitItem[] = [],
): number {
  const amt = computeBenefitAmountExact(benefit, wageComponents, benefitItems, allowanceTypes, employerItems);
  return benefit.roundOff ? Math.round(amt) : amt;
}

function computeBenefitAmountExact(
  benefit: BenefitAmountInput,
  wageComponents: ResourceComponent[],
  benefitItems: BenefitItem[] = [],
  allowanceTypes: AllowanceType[] = [],
  employerItems: BenefitItem[] = [],
): number {
  // Formula-first: if the master record (allowance / cost component) has a
  // formula expression configured, evaluate it against a slugified context
  // built from the current wage components.
  const cfg = hasConfiguredFormula(benefit)
    ? parseFormulaConfig(benefit.formulaMode ?? null, benefit.formulaExpression ?? null)
    : null;
  if (cfg && !(cfg.mode === "advanced" && !cfg.expression?.trim())) {
    const componentsTotal = wageComponents.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    // Billing add-ons (reliever charges, management fee) sit above Total CTC and
    // must never inflate gross or CTC bases.
    const benefitsTotal = benefitItems
      .filter((b) => !isBillingAddOn(b))
      .reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const employerTotal = employerItems
      .filter((b) => !isBillingAddOn(b))
      .reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const relieverTotal = employerItems
      .filter(isRelieverLine)
      .reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const totalCtc = componentsTotal + benefitsTotal + employerTotal;
    const ctx: FormulaContext = {
      basic: 0,
      da: 0,
      // `gross` means what payroll means: the wage components only (payroll-calc
      // `baseFormulaCtx.gross`). Benefits such as Uniform Allowance are not in it —
      // a formula that needs them names them. Billing add-ons keep the wider gross
      // that `liveAddOnAmount` (list and invoice) uses.
      gross: isBillingAddOn(benefit as never) ? componentsTotal + benefitsTotal : componentsTotal,
      earned_gross: componentsTotal,
      earnedgross: componentsTotal,
      earned_wages: componentsTotal,
      earnedwages: componentsTotal,
      ctc: totalCtc,
      total_ctc: totalCtc,
      billing_rate: totalCtc + relieverTotal,
      billingrate: totalCtc + relieverTotal,
      reliever_charges: relieverTotal,
      reliever: relieverTotal,
      fixed_amount: Number(benefit.amount) || 0,
      days_in_month: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate(),
      working_days: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate(),
    };
    for (const c of wageComponents) {
      const amt = Number(c.amount) || 0;
      const at = allowanceTypes.find((a) => a.id === c.allowanceId);
      addFormulaAliases(ctx, amt, [c.name, at?.name, at?.displayName, at?.shortName]);
    }
    for (const b of benefitItems) {
      addFormulaAliases(ctx, Number(b.amount) || 0, [b.name]);
    }
    for (const b of employerItems) {
      addFormulaAliases(ctx, Number(b.amount) || 0, [b.name]);
    }
    // The reliever line's own name ("Reliever Charges") also aliases to these
    // keys and the alias helper adds, so restore the single reliever total —
    // otherwise "(total_ctc + reliever_charges) * x" counts the reliever twice.
    // A reliever PLACED in earnings (no reliever add-on) keeps its own amount, as in
    // payroll — e.g. ESIC "(gross - reliever_charges) * 0.0075" (CLI338, 20-Dec).
    if (employerItems.some(isRelieverLine)) {
      ctx.reliever_charges = relieverTotal;
      ctx.reliever = relieverTotal;
    }
    const r = evaluateFormula(cfg, ctx);
    if (!r.error) return r.amount;
  }
  if (benefit.calcType === "fixed") return Number(benefit.amount) || 0;
  const componentsTotal = wageComponents.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const benefitsTotal = benefitItems
    .filter((b) => !isBillingAddOn(b))
    .reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const employerTotal = employerItems
    .filter((b) => !isBillingAddOn(b))
    .reduce((s, b) => s + (Number(b.amount) || 0), 0);
  if (isEsiItem(benefit as { name?: unknown })) return 0;
  const norm = (s: string) => s.trim().toLowerCase();
  const compactNorm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const grossOf = (label: string): number => {
    const l = norm(label);
    if (l === "gross") {
      // Payroll's percentage base "Gross" is the wage components (benefitAmountFromConfig).
      return isBillingAddOn(benefit as never) ? componentsTotal + benefitsTotal : componentsTotal;
    }
    if (l === "ctc" || l === "total ctc") {
      return componentsTotal + benefitsTotal + employerTotal;
    }
    // Direct match on the wage component's stored name (often the short name)
    let match = wageComponents.find((c) => norm(c.name) === l);
    if (!match) match = wageComponents.find((c) => compactNorm(c.name) === compactNorm(label));
    if (!match) {
      // Source-card rows carry qualifiers like "HRA 40% (Basic+DA) Exact" —
      // strip parentheticals, the Exact marker and inline percentages so a
      // base label of "HRA" still resolves to the real row.
      const strippedKey = (s: string) =>
        compactNorm(
          s
            .replace(/[\(\[][^\)\]]*[\)\]]/g, " ")
            .replace(/\bexact\b/gi, " ")
            .replace(/\d+(?:\.\d+)?\s*%/g, " "),
        );
      const want = strippedKey(label);
      match = wageComponents.find((c) => strippedKey(c.name) === want);
    }
    if (match) return Number(match.amount) || 0;
    // Resolve via allowance type aliases: name / displayName / shortName -> allowanceId
    const at = allowanceTypes.find(
      (a) => norm(a.name) === l || norm(a.displayName) === l || norm(a.shortName) === l,
    );
    if (at) {
      match = wageComponents.find((c) => c.allowanceId === at.id);
      if (match) return Number(match.amount) || 0;
    }
    // Resolve against benefit / employer item names
    const benefitMatch = benefitItems.find((b) => norm(b.name) === l);
    if (benefitMatch) return Number(benefitMatch.amount) || 0;
    const employerMatch = employerItems.find((b) => norm(b.name) === l);
    if (employerMatch) return Number(employerMatch.amount) || 0;
    return 0;
  };
  const base = normalizeBaseComponents(benefit.baseComponents).reduce((sum, b) => {
    const v = grossOf(b.label);
    return b.operator === "-" ? sum - v : sum + v;
  }, 0);
  let amt = (Number(benefit.percentage) || 0) * base / 100;
  if (benefit.capAmount != null && benefit.capAmount > 0 && base > benefit.capAmount) {
    amt =
      benefit.capFlatAmount != null && benefit.capFlatAmount > 0
        ? Number(benefit.capFlatAmount)
        : (Number(benefit.percentage) || 0) * benefit.capAmount / 100;
  }
  return Math.round(amt * 100) / 100;
}


// ---- Editor settle steps ---------------------------------------------------
// Each step is the body of one ResourceEditor effect (pure, so it can be tested).
// They run only after the user changes a line: a role opens with its saved lines.

export function settleStepComponents(prev: ResourceComponent[], allowanceTypes: AllowanceType[]): ResourceComponent[] {
      let changed = false;
      const next = prev.map((c) => {
        // A source-card amount marked fixed is authoritative. The allowance
        // master may use a generic formula that is valid for new contracts but
        // must not recalculate this imported contract line.
        if (c.calcType === "fixed" && !hasConfiguredFormula(c)) return c;
        if (c.contractOverride) return c;
        const master = findAllowanceForResourceComponent(c, allowanceTypes);
        if (!master) {
          // A line with its own formula and no master (custom / imported, e.g. HRA = basic * 0.05)
          // follows the lines it names, like a spreadsheet cell — billing and salary alike.
          if (!hasConfiguredFormula(c)) return c;
          const own = computeBenefitAmount({ ...(c as unknown as BenefitItem), percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null }, prev.filter((x) => x !== c), [], allowanceTypes);
          if (Math.abs((Number(c.amount) || 0) - own) < 0.005) return c;
          changed = true;
          return { ...c, amount: own };
        }
        // A line keeps the formula it was saved with. A Control Center edit reaches existing
        // contracts only through "Apply to existing contracts" (a dated rate revision), never
        // because someone happened to edit another line of this role.
        const at: AllowanceType = hasConfiguredFormula(c)
          ? { ...master, formulaMode: c.formulaMode ?? null, formulaExpression: c.formulaExpression ?? null, formulaVersion: c.formulaVersion ?? null }
          : master;
        const hasFormula = hasConfiguredFormula(at);
        if (!hasFormula && at.calcType !== "percentage") return c;
        const others = prev.filter((x) => x !== c);
        const newAmt = computeBenefitAmount(
          {
            calcType: at.calcType,
            percentage: at.percentage,
            baseComponents: at.baseComponents,
            capAmount: at.capAmount,
            capFlatAmount: null,
            amount: 0,
            formulaMode: at.formulaMode ?? null,
            formulaExpression: at.formulaExpression ?? null,
            name: at.shortName || at.displayName || at.name,
            roundOff: c.roundOff,
          },
          others,
          [],
          allowanceTypes,
        );
        const synced = {
          ...c,
          // includeInOt is a per-resource OT choice — never overwritten by the master
          includeInOt: c.includeInOt !== false,
          formulaMode: at.formulaMode ?? null,
          formulaExpression: at.formulaExpression ?? null,
          formulaVersion: at.formulaVersion ?? null,
          amount: newAmt,
        };
        const metaChanged =
          c.allowanceId !== synced.allowanceId ||
          c.name !== synced.name ||
          c.formulaMode !== synced.formulaMode ||
          c.formulaExpression !== synced.formulaExpression ||
          c.formulaVersion !== synced.formulaVersion;
        if (!metaChanged && Math.abs((Number(c.amount) || 0) - newAmt) < 0.005) return c;
        changed = true;
        return synced;
      });
      return changed ? next : prev;
  return changed ? next : prev;
}

export function settleStepBenefits(prev: BenefitItem[], components: ResourceComponent[], allowanceTypes: AllowanceType[]): BenefitItem[] {
  return prev.map((b) =>
    b.calcType === "percentage" || hasConfiguredFormula(b)
      ? { ...b, amount: computeBenefitAmount(b, components, [], allowanceTypes) }
      : b,
  );
}

export function settleStepDeductions(prev: BenefitItem[], components: ResourceComponent[], benefits: BenefitItem[], allowanceTypes: AllowanceType[]): BenefitItem[] {
  return prev.map((b) =>
    b.calcType === "percentage" || hasConfiguredFormula(b)
      ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
      : b,
  );
}

export function settleStepEmployer(prev: BenefitItem[], components: ResourceComponent[], benefits: BenefitItem[], allowanceTypes: AllowanceType[]): BenefitItem[] {
  const hasFormula = (b: BenefitItem) => hasConfiguredFormula(b);
  const refsCtc = (b: BenefitItem) =>
    formulaReferencesCtc(b.formulaExpression) ||
    b.baseComponents.some((x) => {
      const l = x.label.trim().toLowerCase();
      return l === "ctc" || l === "total ctc";
    });
  const firstPass = prev.map((b) =>
    (b.calcType === "percentage" || hasFormula(b)) && !refsCtc(b)
      ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
      : b,
  );
  const ctcBase = firstPass.filter((b) => !refsCtc(b) && !isBillingAddOn(b));
  const settled = applyCtcPass(firstPass, ctcBase, (b, base) =>
    computeBenefitAmount(b, components, benefits, allowanceTypes, base),
    (b) => (b.calcType === "percentage" || hasFormula(b)) && refsCtc(b),
  );
  // Reliever / management fee: the very calculation the resource list and invoices use, so an
  // edited role still shows the list's figure (it sees other employer lines such as a fixed
  // "Service Charge to the Agency" — CLI2369 reliever 3816, not 3666).
  const refreshed = refreshBillingAddOns({ components, benefits, employerContributions: settled } as never) as { employerContributions: BenefitItem[] };
  return settled.map((b, i) => (isBillingAddOn(b) ? { ...b, amount: refreshed.employerContributions[i].amount } : b));
}

export function settleStepOverlay(
  costComponents: CostComponentOption[],
  components: ResourceComponent[],
  benefits: BenefitItem[],
  allowanceTypes: AllowanceType[],
): {
  benefits: (prev: BenefitItem[]) => BenefitItem[];
  deductions: (prev: BenefitItem[]) => BenefitItem[];
  employer: (prev: BenefitItem[]) => BenefitItem[];
} {
  const byId = new Map(costComponents.map((c) => [c.id, c]));
  const componentNameKey = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const findMaster = (b: BenefitItem) => {
    // Lines edited on this contract belong to the contract, not the master.
    if (b.contractOverride) return undefined;
    // Do not hydrate source-locked fixed rows from a generic master formula. A saved amount
    // with no calculation type counts as fixed too — e.g. "ESIC / Medical Insurance" ₹2,000
    // (CLI2157), which payroll and invoices pay as is; re-linking it made it ₹335 on any edit.
    if ((b.calcType === "fixed" || !b.calcType) && !hasConfiguredFormula(b)) return undefined;
    // Custom (manually entered) billing add-ons have synthetic ids and must
    // never be re-linked to a master formula.
    if (String(b.costComponentId).startsWith("__")) return undefined;
    const resolved = (() => {
      const byStoredId = byId.get(b.costComponentId);
      if (byStoredId) return byStoredId;
      const key = componentNameKey(b.name);
      if (!key) return undefined;
      const exactName = costComponents.find((c) => componentNameKey(c.name) === key);
      if (exactName) return exactName;
      if (isRelieverLine(b)) {
        return costComponents.find((c) => componentNameKey(c.name) === "relievercharges");
      }
      return undefined;
    })();
    // EPF without the ₹15,000 ceiling, or ESI without a formula, is upgraded
    // to the canonical statutory master (capped Gross − HRA EPF / gross-based
    // ESIC) so the contract shows ₹1,800 / ₹1,950 and the correct ESIC.
    const canonical = canonicalStatutoryMaster(resolved ?? b, costComponents);
    return canonical ?? resolved;
  };


  const overlay = (b: BenefitItem): BenefitItem => {
    // Older contract rows may carry a deleted/replaced component ID. Recover
    // the current master by its stable display name so formula updates apply.
    const m = findMaster(b);
    if (!m) return b;
    const synced: BenefitItem = {
      ...b,
      costComponentId: m.id,
      name: m.name,
      calcType: m.calcType,
      percentage: m.percentage,
      baseComponents: m.baseComponents,
      capAmount: m.capAmount,
      capFlatAmount: m.capFlatAmount,
      formulaMode: m.formulaMode ?? null,
      formulaExpression: m.formulaExpression ?? null,
      formulaVersion: m.formulaVersion ?? null,
    };
    const unchanged =
      b.costComponentId === synced.costComponentId &&
      b.name === synced.name &&
      b.calcType === synced.calcType &&
      b.percentage === synced.percentage &&
      JSON.stringify(b.baseComponents) === JSON.stringify(synced.baseComponents) &&
      b.capAmount === synced.capAmount &&
      b.capFlatAmount === synced.capFlatAmount &&
      b.formulaMode === synced.formulaMode &&
      b.formulaExpression === synced.formulaExpression &&
      b.formulaVersion === synced.formulaVersion;
    return unchanged ? b : synced;
  };
  const benefitsStep = (prev: BenefitItem[]) => {
    const next = prev.map(overlay);
    return next.some((b, i) => b !== prev[i]) ? next : prev;
  };
  const deductionsStep = (prev: BenefitItem[]) => {
    const next = prev.map((b) => {
      const synced = overlay(b);
      if (synced === b) return b;
      return synced.calcType === "percentage" || hasConfiguredFormula(synced)
        ? { ...synced, amount: computeBenefitAmount(synced, components, benefits, allowanceTypes) }
        : synced;
    });
    return next.some((b, i) => b !== prev[i]) ? next : prev;
  };

  const employerStep = (prev: BenefitItem[]) => {
    const synced = prev.map(overlay);
    const referencesCtc = (b: BenefitItem) =>
      formulaReferencesCtc(b.formulaExpression) ||
      b.baseComponents.some((base) => /^(total\s+)?ctc$/i.test(base.label.trim()));
    const firstPass = synced.map((b) =>
      (b.calcType === "percentage" || hasConfiguredFormula(b)) && !referencesCtc(b)
        ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
        : b,
    );
    const ctcContributions = firstPass.filter((b) => !referencesCtc(b) && !isBillingAddOn(b));
    const next = applyCtcPass(firstPass, ctcContributions, (b, base) =>
      computeBenefitAmount(b, components, benefits, allowanceTypes, base),
      (b) => (b.calcType === "percentage" || hasConfiguredFormula(b)) && referencesCtc(b),
    );
    return next.some((b, i) => b !== prev[i]) ? next : prev;
  };
  return { benefits: benefitsStep, deductions: deductionsStep, employer: employerStep };
}

/** Lines a saved role starts with when the editor opens (before the settle steps). */
export function loadResourceLinesForEditor(initial: ContractResource, allowanceTypes: AllowanceType[]) {
  const components = initial.components.map((c) => syncResourceComponentMasterFields(c, allowanceTypes));
  const loadedBenefits = initial.benefits.map(cloneBenefitItem);
  const deductions = (initial.deductions ?? []).map(cloneBenefitItem);
  const loadedEmployer = (initial.employerContributions ?? []).map(cloneBenefitItem);
  const addOns = normalizeBillingAddOns(loadedBenefits, loadedEmployer);
  return { components, benefits: addOns.benefits, deductions, employerContributions: addOns.employerContributions };
}

async function persistResources(contractId: string, resources: ContractResource[]) {
  // Store reliever / management fee exactly as the editor shows them (CTC -> reliever -> fee),
  // so the saved list, invoices and payroll never drift from the editor total.
  const normalizedResources = resources.map(cloneContractResource);
  const capPools = new Map<string, ContractResource>();
  for (const resource of normalizedResources) {
    if (resource.invoicePresentCap && !resource.billingDayBaseId) throw new Error("Select Billing Days for the invoice Present limit.");
    const key = `${resource.designationId}|${resource.shiftHours}`;
    const prior = capPools.get(key);
    if (prior && (prior.invoicePresentCap || resource.invoicePresentCap) &&
      (prior.invoicePresentCap !== resource.invoicePresentCap || prior.billingDayBaseId !== resource.billingDayBaseId)) {
      throw new Error("Use the same invoice Present limit and Billing Days for duplicate lines of one designation and duty length.");
    }
    capPools.set(key, resource);
  }
  const prev = await supabase
    .from("contract_resources" as never)
    .select("id,designation_id,service_type_id,quantity,shift_hours,components,benefits,deductions,employer_contributions,payroll_day_base_id,billing_day_base_id,invoice_present_cap,sort_order")
    .eq("contract_id", contractId)
    .order("sort_order");
  if (prev.error) throw prev.error;
  const beforeRows = (prev.data ?? []) as Record<string, unknown>[];
  if (normalizedResources.length === 0) {
    if (beforeRows.length > 0) {
      throw new Error("This contract already has resource lines. Remove them individually before saving an empty contract.");
    }
    return;
  }
  const rows = normalizedResources.map((r, idx) => ({ contract_id: contractId, sort_order: idx, ...contractResourceToRow(r) }));
  // Save first and delete stale rows only after every write succeeds. The old
  // delete-then-insert sequence could permanently empty a contract whenever
  // an insert failed or a stale client submitted an empty resource array.
  const savedRows: Record<string, unknown>[] = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    const resource = normalizedResources[idx];
    const row = rows[idx];
    const previous = beforeRows.find((saved) => String(saved.id) === resource.id);
    const updateRow: Record<string, unknown> = { ...row };
    if (previous && previous.payroll_day_base_id === row.payroll_day_base_id) delete updateRow.payroll_day_base_id;
    if (previous && previous.designation_id === row.designation_id) delete updateRow.designation_id;
    const write = resource.id
      ? await supabase
          .from("contract_resources" as never)
          .update(updateRow as never)
          .eq("id", resource.id)
          .eq("contract_id", contractId)
          .select("id,designation_id,service_type_id,quantity,shift_hours,components,benefits,deductions,employer_contributions,payroll_day_base_id,billing_day_base_id,invoice_present_cap,sort_order")
          .single()
      : await supabase
          .from("contract_resources" as never)
          .insert(row as never)
          .select("id,designation_id,service_type_id,quantity,shift_hours,components,benefits,deductions,employer_contributions,payroll_day_base_id,billing_day_base_id,invoice_present_cap,sort_order")
          .single();
    if (write.error) throw write.error;
    savedRows.push(write.data as unknown as Record<string, unknown>);
  }

  const savedIds = new Set(savedRows.map((row) => String(row.id)));
  const staleIds = beforeRows
    .map((row) => String(row.id))
    .filter((id) => !savedIds.has(id));
  for (const staleId of staleIds) {
    const removed = await supabase
      .from("contract_resources" as never)
      .delete()
      .eq("id", staleId)
      .eq("contract_id", contractId);
    if (removed.error) throw removed.error;
  }

  savedRows.sort(
    (a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0),
  );
  if (savedRows.length !== rows.length) {
    throw new Error("Could not verify saved resources. Please try again.");
  }
  const normalizeForCompare = (arr: unknown): string => {
    const list = Array.isArray(arr) ? arr : [];
    return JSON.stringify(
      list.map((it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        return Object.keys(o)
          .sort()
          .reduce<Record<string, unknown>>((acc, k) => {
            const v = o[k];
            acc[k] = typeof v === "number" ? Number(v) : v;
            return acc;
          }, {});
      }),
    );
  };
  rows.forEach((row, idx) => {
    const saved = savedRows[idx];
    if (row.invoice_present_cap !== saved?.invoice_present_cap) {
      throw new Error("Invoice Present limit was not saved correctly. Please try again.");
    }
    if (normalizeForCompare(row.deductions) !== normalizeForCompare(saved?.deductions)) {
      throw new Error("Resource deductions were not saved correctly. Please try again.");
    }
  });
  void logActivity({
    module: "Contract Resources",
    action: "update",
    entityType: "contract_resources",
    entityId: contractId,
    before: { count: beforeRows.length, resources: beforeRows },
    after: { count: rows.length, resources: rows },
  });
}

// ============= Excel export / import =============

const CONTRACT_FIELDS = [
  "contract_code",
  "unit_id",
  "start_date",
  "end_date",
  "expiry_date",
  "description",
  "service_type_id",
  "payroll_window_id",
  "billing_type_id",
  
  "gst_option",
  "status",
] as const;

/** One contract as an Excel file, with the shared export progress card. */
const exportContractToXlsx = (contract: ClientContract) =>
  runExport({ title: `Contract · ${contract.contractCode || contract.prospectCode || "draft"}` }, async (progress) => {
    await progress.step("Reading the rates");
    await writeContractXlsx(contract);
  });

async function writeContractXlsx(contract: ClientContract): Promise<void> {
  const { data: resData, error } = await supabase
    .from("contract_resources" as never)
    .select(
      "designation_id,service_type_id,quantity,shift_hours,payroll_day_base_id,components,benefits,deductions,employer_contributions,sort_order",
    )
    .eq("contract_id", contract.id)
    .order("sort_order");
  if (error) throw error;
  const resources = (resData as unknown as Record<string, unknown>[]) ?? [];

  // Resolve lookup labels in parallel
  const [unitsRes, desigRes, svcRes, pwRes, btRes, pdbRes, esicRes] = await Promise.all([
    supabase.from("units" as never).select("id,code,name").eq("id", contract.unitId).maybeSingle(),
    supabase.from("designations" as never).select("id,name,code"),
    supabase.from("service_types" as never).select("id,name"),
    supabase.from("payroll_windows" as never).select("id,label"),
    supabase.from("billing_types" as never).select("id,name"),
    supabase.from("payroll_day_bases" as never).select("id,name,code"),
    supabase.from("esic_branches" as never).select("id,esic_code,location"),
  ]);
  const unitRow = unitsRes.data as Record<string, unknown> | null;
  const nameMap = (rows: unknown, key = "name"): Map<string, string> => {
    const m = new Map<string, string>();
    ((rows as Record<string, unknown>[]) ?? []).forEach((r) =>
      m.set(String(r.id), String(r[key] ?? "")),
    );
    return m;
  };
  const desigMap = nameMap(desigRes.data);
  const svcMap = nameMap(svcRes.data);
  const pwMap = nameMap(pwRes.data, "label");
  const btMap = nameMap(btRes.data);
  const pdbMap = nameMap(pdbRes.data);
  const esicMap = new Map<string, string>();
  ((esicRes.data as Record<string, unknown>[]) ?? []).forEach((r) =>
    esicMap.set(String(r.id), `${String(r.esic_code ?? "")} — ${String(r.location ?? "")}`),
  );

  const sumArr = (arr: unknown): number =>
    Array.isArray(arr)
      ? (arr as { name?: unknown; amount?: unknown }[]).reduce((s, x) => s + contractTotalAmount(x), 0)
      : 0;

  // ---- Sheet 1: Summary
  const summaryRows: Array<[string, string | number]> = [];
  summaryRows.push(["Contract Code", contract.contractCode]);
  summaryRows.push([
    "Client",
    unitRow ? `${String(unitRow.code ?? "")} — ${String(unitRow.name ?? "")}` : contract.unitId,
  ]);
  summaryRows.push(["Start Date", contract.startDate]);
  summaryRows.push(["End Date", contract.endDate]);
  summaryRows.push(["Status", contract.status]);
  summaryRows.push(["Description", contract.description]);
  summaryRows.push(["Service Type", svcMap.get(contract.serviceTypeId ?? "") ?? ""]);
  summaryRows.push(["Payroll Window", pwMap.get(contract.payrollWindowId ?? "") ?? ""]);
  summaryRows.push(["Billing Type", btMap.get(contract.billingTypeId ?? "") ?? ""]);
  
  summaryRows.push(["GST Option", gstOptionLabel(contract.gstOption)]);

  let totalHeadcount = 0;
  let totalMonthlyCTC = 0;
  let totalGross = 0;
  let totalBenefits = 0;
  let totalDeductions = 0;
  let totalEmployer = 0;
  // Same totals as the resource list, the rate editor and invoices (contractBillingTotals):
  // reliever charges and management fee are billing add-ons, never employer cost or CTC.
  const billingOf = (r: (typeof resources)[number]) => {
    const asLines = (v: unknown) => (Array.isArray(v) ? (v as { name: string; amount: number }[]) : []);
    const refreshed = refreshBillingAddOns({
      components: asLines(r.components),
      benefits: asLines(r.benefits),
      employerContributions: asLines(r.employer_contributions),
    });
    return contractBillingTotals({
      components: refreshed.components ?? [],
      benefits: refreshed.benefits,
      employerContributions: refreshed.employerContributions,
      roundOffFinal: (r as { round_off_final?: boolean }).round_off_final === true,
      roundOffTotals: ((r as { round_off_totals?: Record<string, boolean> }).round_off_totals ?? {}),
    });
  };
  let totalBilling = 0;
  resources.forEach((r) => {
    const qty = Number(r.quantity ?? 1) || 1;
    const t = billingOf(r);
    const ben = sumArr(r.benefits);
    const ded = sumArr(r.deductions);
    totalHeadcount += qty;
    totalGross += t.gross * qty;
    totalBenefits += ben * qty;
    totalDeductions += ded * qty;
    totalEmployer += t.employer * qty;
    totalMonthlyCTC += t.ctc * qty;
    totalBilling += t.final * qty;
  });
  summaryRows.push(["", ""]);
  summaryRows.push(["Resource Lines", resources.length]);
  summaryRows.push(["Total Headcount", totalHeadcount]);
  summaryRows.push(["Total Monthly Gross", totalGross]);
  summaryRows.push(["Total Monthly Benefits (in gross)", totalBenefits]);
  summaryRows.push(["Total Monthly Deductions", totalDeductions]);
  summaryRows.push(["Total Monthly Employer Contribution", totalEmployer]);
  summaryRows.push(["Total Monthly CTC (Gross + Employer)", totalMonthlyCTC]);
  summaryRows.push(["Total Monthly Net Payable (Gross - Deductions)", totalGross - totalDeductions]);
  summaryRows.push(["Total Monthly Billing (CTC + Reliever + Management Fee)", totalBilling]);

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.aoa_to_sheet([["Field", "Value"], ...summaryRows]);
  wsSummary["!cols"] = [{ wch: 42 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Summary");

  // ---- Sheet 2: Resources (human-readable)
  const resHeader = [
    "#",
    "Designation",
    "Service Type",
    "Quantity",
    "Payroll Day Basis",
    "Wage Components Total",
    "Benefits Total",
    "Gross (Wage + Benefits)",
    "Deductions Total",
    "Net Payable",
    "Employer Contribution Total",
    "Monthly CTC",
    "Annual CTC",
    "Line Monthly CTC (× Qty)",
    "Line Annual CTC (× Qty)",
    "Reliever Charges",
    "Management Fee",
    "Monthly Billing Rate",
    "Line Monthly Billing (× Qty)",
  ];
  const resHumanRows = resources.map((r, idx) => {
    const qty = Number(r.quantity ?? 1) || 1;
    const t = billingOf(r);
    const wage = sumArr(r.components);
    const ben = sumArr(r.benefits);
    const ded = sumArr(r.deductions);
    const emp = t.employer;
    const gross = t.gross;
    const ctc = t.ctc;
    return [
      idx + 1,
      desigMap.get(String(r.designation_id ?? "")) ?? "",
      svcMap.get(String(r.service_type_id ?? "")) ?? "",
      qty,
      pdbMap.get(String(r.payroll_day_base_id ?? "")) ?? "",
      wage,
      ben,
      gross,
      ded,
      gross - ded,
      emp,
      ctc,
      ctc * 12,
      ctc * qty,
      ctc * qty * 12,
      t.reliever,
      t.mgmtFee,
      t.final,
      t.final * qty,
    ];
  });
  const wsRes = XLSX.utils.aoa_to_sheet([resHeader, ...resHumanRows]);
  wsRes["!cols"] = resHeader.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  XLSX.utils.book_append_sheet(wb, wsRes, "Resources");

  // ---- Sheet 3: Salary Breakdown (long format)
  const breakdownHeader = [
    "Resource #",
    "Designation",
    "Quantity",
    "Section",
    "Component",
    "Calc Type",
    "Percentage",
    "State",
    "Monthly Amount",
    "Line Total (× Qty)",
  ];
  const breakdownRows: (string | number)[][] = [];
  resources.forEach((r, idx) => {
    const qty = Number(r.quantity ?? 1) || 1;
    const desig = desigMap.get(String(r.designation_id ?? "")) ?? "";
    const pushSection = (section: string, items: unknown) => {
      if (!Array.isArray(items)) return;
      (items as Array<Record<string, unknown>>).forEach((it) => {
        const amt = contractTotalAmount(it);
        breakdownRows.push([
          idx + 1,
          desig,
          qty,
          section,
          String(it.name ?? ""),
          String(it.calcType ?? ""),
          Number(it.percentage ?? 0) || 0,
          String(it.state ?? ""),
          amt,
          amt * qty,
        ]);
      });
    };
    pushSection("Wage", r.components);
    pushSection("Benefit", r.benefits);
    pushSection("Deduction", r.deductions);
    pushSection("Employer Contribution", r.employer_contributions);
  });
  const wsBreak = XLSX.utils.aoa_to_sheet([breakdownHeader, ...breakdownRows]);
  wsBreak["!cols"] = breakdownHeader.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  XLSX.utils.book_append_sheet(wb, wsBreak, "Salary Breakdown");

  // ---- Sheet 4: Contract (raw, importable)
  const contractRow: Record<string, string | number> = {
    contract_code: contract.contractCode,
    unit_id: contract.unitId,
    start_date: contract.startDate,
    end_date: contract.endDate,
    expiry_date: contract.expiryDate,
    description: contract.description,
    service_type_id: contract.serviceTypeId ?? "",
    payroll_window_id: contract.payrollWindowId ?? "",
    billing_type_id: contract.billingTypeId ?? "",
    
    gst_option: contract.gstOption,
    status: contract.status,
  };
  const wsContract = XLSX.utils.json_to_sheet([contractRow], {
    header: [...CONTRACT_FIELDS],
  });
  XLSX.utils.book_append_sheet(wb, wsContract, "Contract");

  // ---- Sheet 5: Resources_Raw (importable JSON columns)
  const resourceRawRows = resources.map((r, idx) => ({
    sort_order: Number(r.sort_order ?? idx),
    designation_id: r.designation_id ? String(r.designation_id) : "",
    service_type_id: r.service_type_id ? String(r.service_type_id) : "",
    quantity: Number(r.quantity ?? 1),
    shift_hours: normShift(Number(Number(r.shift_hours ?? 8))),
    payroll_day_base_id: r.payroll_day_base_id ? String(r.payroll_day_base_id) : "",
    components_json: JSON.stringify(r.components ?? []),
    benefits_json: JSON.stringify(r.benefits ?? []),
    deductions_json: JSON.stringify(r.deductions ?? []),
    employer_contributions_json: JSON.stringify(r.employer_contributions ?? []),
  }));
  const wsRaw = XLSX.utils.json_to_sheet(resourceRawRows, {
    header: [
      "sort_order",
      "designation_id",
      "service_type_id",
      "quantity",
      "shift_hours",
      "payroll_day_base_id",
      "components_json",
      "benefits_json",
      "deductions_json",
      "employer_contributions_json",
    ],
  });
  XLSX.utils.book_append_sheet(wb, wsRaw, "Resources_Raw");

  await saveWorkbook(XLSX, wb, `${contract.contractCode || "contract"}.xlsx`);
}

type ImportedContract = {
  contractRow: Record<string, unknown>;
  resourceRows: Record<string, unknown>[];
};

function parseContractWorkbook(buf: ArrayBuffer): ImportedContract {
  const wb = XLSX.read(buf, { type: "array" });
  const cSheet = wb.Sheets["Contract"];
  if (!cSheet) throw new Error("Workbook is missing a 'Contract' sheet");
  const cRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(cSheet, {
    defval: "",
  });
  if (cRows.length === 0) throw new Error("'Contract' sheet has no rows");
  const contractRow = { ...cRows[0] };

  // Allow user to edit the human-readable Summary sheet (Contract Code, Status,
  // Description, GST Option). When those values diverge from the raw Contract
  // sheet, the Summary edits win — that's the sheet users actually look at.
  const sSheet = wb.Sheets["Summary"];
  if (sSheet) {
    const sRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sSheet, {
      header: 1,
      defval: "",
    }) as unknown as Array<Array<unknown>>;
    const sMap = new Map<string, string>();
    for (const row of sRows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const k = String(row[0] ?? "").trim();
      const v = row[1];
      if (k) sMap.set(k.toLowerCase(), v == null ? "" : String(v));
    }
    const apply = (label: string, field: string) => {
      const v = sMap.get(label.toLowerCase());
      if (v != null && v !== "") contractRow[field] = v;
    };
    apply("Contract Code", "contract_code");
    apply("Status", "status");
    apply("Description", "description");
    apply("GST Option", "gst_option");
    apply("Start Date", "start_date");
    apply("End Date", "end_date");
    apply("Expiry Date", "expiry_date");
  }

  // Summary values are human-readable ("Inactive", "CSGST", "1 to 30/31"),
  // but the DB has strict lowercase checks — normalise before use.
  contractRow.status = normalizeStatus(contractRow.status);
  contractRow.gst_option = normalizeGstOption(contractRow.gst_option);

  const rSheet = wb.Sheets["Resources_Raw"] ?? wb.Sheets["Resources"];
  const rRows = rSheet
    ? XLSX.utils.sheet_to_json<Record<string, unknown>>(rSheet, { defval: "" })
    : [];
  return { contractRow, resourceRows: rRows };
}

function normalizeStatus(v: unknown): ContractStatus {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "active" || s === "inactive" || s === "expired") return s;
  if (s === "lost" || s === "rejected" || s === "pending") return "inactive";
  return "active";
}

function normalizeGstOption(v: unknown): "csgst" | "igst" | "none" {
  const s = String(v ?? "").trim().toLowerCase().replace(/[^a-z]/g, "");
  if (s.includes("igst")) return "igst";
  if (s === "none" || s === "na" || s === "") return s === "" ? "csgst" : "none";
  return "csgst";
}

/** Supabase errors are plain objects, not Error instances — surface their text. */
function importErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const e = err as { message?: string; details?: string; hint?: string; code?: string };
    const parts = [e.message, e.details, e.hint].filter(Boolean);
    if (parts.length) return `${parts.join(" — ")}${e.code ? ` (${e.code})` : ""}`;
  }
  return "Import failed";
}


function safeJsonArray(v: unknown): unknown[] {
  if (v == null || v === "") return [];
  if (Array.isArray(v)) return v;
  try {
    const p = JSON.parse(String(v));
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

/** Read-only look at what an uploaded workbook would do, before touching the DB. */
async function inspectContractWorkbook(buf: ArrayBuffer): Promise<{
  code: string;
  unitId: string;
  existing: { id: string; status: string; unitId: string } | null;
}> {
  const { contractRow } = parseContractWorkbook(buf);
  const code = String(contractRow.contract_code ?? "").trim();
  if (!code) throw new Error("Missing contract_code in workbook");
  const unitId = String(contractRow.unit_id ?? "").trim();
  if (!unitId) throw new Error("Missing unit_id in workbook");

  const { data, error } = await supabase
    .from("client_contracts" as never)
    .select("id, status, unit_id")
    .eq("contract_code", code)
    .maybeSingle();
  if (error) throw error;
  const row = data as Record<string, unknown> | null;
  return {
    code,
    unitId,
    existing: row
      ? {
          id: String(row.id),
          status: String(row.status ?? ""),
          unitId: String(row.unit_id ?? ""),
        }
      : null,
  };
}

async function importContractFromXlsx(buf: ArrayBuffer): Promise<{
  action: "created" | "updated";
  contractCode: string;
}> {
  const { contractRow, resourceRows } = parseContractWorkbook(buf);
  const code = String(contractRow.contract_code ?? "").trim();
  if (!code) throw new Error("Missing contract_code in workbook");
  const unitId = String(contractRow.unit_id ?? "").trim();
  if (!unitId) throw new Error("Missing unit_id in workbook");

  const row = {
    contract_code: code,
    unit_id: unitId,
    start_date: contractRow.start_date ? String(contractRow.start_date) : null,
    end_date: contractRow.end_date ? String(contractRow.end_date) : null,
    expiry_date: contractRow.expiry_date ? String(contractRow.expiry_date) : null,
    description: String(contractRow.description ?? ""),
    service_type_id: contractRow.service_type_id ? String(contractRow.service_type_id) : null,
    payroll_window_id: contractRow.payroll_window_id ? String(contractRow.payroll_window_id) : null,
    billing_type_id: contractRow.billing_type_id ? String(contractRow.billing_type_id) : null,
    
    gst_option: normalizeGstOption(contractRow.gst_option),
    status: normalizeStatus(contractRow.status),
    // Imported client contracts must land in the Clients tab, not as prospects
    // (the column default is 'prospect').
    record_type: "client",
    approval_status: "approved",
    prospect_stage: "closed",
  };


  const existing = await supabase
    .from("client_contracts" as never)
    .select("id")
    .eq("contract_code", code)
    .maybeSingle();
  if (existing.error) throw existing.error;

  const existingId = existing.data
    ? String((existing.data as Record<string, unknown>).id)
    : null;

  // One active contract per unit — an import must never create a second one.
  if (row.status === "active") {
    await assertSingleActiveContract(unitId, existingId);
  }

  let contractId: string;
  let action: "created" | "updated";
  if (existingId) {
    contractId = existingId;
    const upd = await supabase
      .from("client_contracts" as never)
      .update(row as never)
      .eq("id", contractId);
    if (upd.error) throw upd.error;
    action = "updated";
  } else {
    const ins = await supabase
      .from("client_contracts" as never)
      .insert(row as never)
      .select("id")
      .single();
    if (ins.error) throw ins.error;
    contractId = String((ins.data as Record<string, unknown>).id);
    action = "created";
  }


  const resources: ContractResource[] = resourceRows.map((r) => ({
    designationId: String(r.designation_id ?? ""),
    serviceTypeId: String(r.service_type_id ?? ""),
    quantity: Number(r.quantity ?? 1) || 1,
    shiftHours: normShift(Number(Number(r.shift_hours ?? 8))),
    payrollDayBaseId: r.payroll_day_base_id ? String(r.payroll_day_base_id) : null,
    billingDayBaseId: r.billing_day_base_id ? String(r.billing_day_base_id) : null,
        invoicePresentCap: r.invoice_present_cap === true,
    components: safeJsonArray(r.components_json) as ResourceComponent[],
    benefits: normalizeFormulaLineBases<BenefitItem>(safeJsonArray(r.benefits_json)),
    deductions: normalizeFormulaLineBases<BenefitItem>(safeJsonArray(r.deductions_json)),
    employerContributions: normalizeFormulaLineBases<BenefitItem>(safeJsonArray(r.employer_contributions_json)),
  }));
  await persistResources(contractId, resources);

  void logActivity({
    module: "Client Contracts",
    action: action === "created" ? "import-create" : "import-update",
    entityType: "client_contracts",
    entityId: contractId,
    entityLabel: code,
  });

  return { action, contractCode: code };
}

function ClientContractsPage() {
  const qc = useQueryClient();
  const {
    items,
    showOffices,
    setShowOffices,
    officeCount,
    isLoading,
    error,
    refetch,
    addMut,
    updateMut,
    deleteMut,
    duplicateMut,
    updateStageMut,
    resubmitMut,
  } = useContracts();
  const { can, canSub, canExport, roleKey, isSuperAdmin } = useCurrentPermissions();
  const canApprove = isSuperAdmin || can("contracts", "approve");
  const canEdit = isSuperAdmin || canSub("contracts", "client_contracts", "edit");
  const canCopy = canEdit || canSub("contracts", "create", "edit");
  const canDelete = isSuperAdmin || canSub("contracts", "client_contracts", "delete");
  const isHrReadOnly = !isSuperAdmin && (roleKey === "hr" || roleKey === "hr_executive");
  const canExportContracts = canExport("contracts");
  const [exportOpen, setExportOpen] = useState(false);
  const units = useMemo(
    () => Array.from(new Map(items.filter((item) => item.unitId).map((item) => [item.unitId, {
      id: item.unitId,
      code: item.unitCode ?? "",
      name: item.unitName ?? "—",
      customerId: item.orgId || null,
    }])).values()),
    [items],
  );
  const customers = useMemo(
    () => Array.from(new Map(items.filter((item) => item.orgId).map((item) => [item.orgId, {
      id: item.orgId ?? "",
      name: item.orgName ?? "—",
    }])).values()).sort((a, b) => a.name.localeCompare(b.name)),
    [items],
  );
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const unitById = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  const aliasesQ = useUnitAliases();
  const customerById = useMemo(
    () => new Map(customers.map((c) => [c.id, c])),
    [customers],
  );

  const [queryInput, setQuery] = useState("");
  const query = useDeferredValue(queryInput);
  const [orgFilter, setOrgFilter] = useSessionState<string[]>("admin.contracts.client-contracts:orgFilter", []);
  const [unitFilter, setUnitFilter] = useSessionState<string[]>("admin.contracts.client-contracts:unitFilter", []);
  const [statusFilter, setStatusFilter] = useSessionState<string[]>("admin.contracts.client-contracts:statusFilter.v2", ["active"]); // owner 15-Dec: Active by default
  const [stateFilter, setStateFilter] = useSessionState<string[]>("admin.contracts.client-contracts:stateFilter", []);
  const [cityFilter, setCityFilter] = useSessionState<string[]>("admin.contracts.client-contracts:cityFilter", []);
  const [windowFilter, setWindowFilter] = useSessionState<string>("admin.contracts.client-contracts:windowFilter", "all");
  const payrollWindows = usePayrollWindows();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ClientContract | null>(null);
  const [deleting, setDeleting] = useState<ClientContract | null>(null);
  const [viewing, setViewing] = useState<
    (ClientContract & { unitName?: string; unitCode?: string; orgName?: string }) | null
  >(null);
  // Open rate revisions → "Rate revision in progress" label on the row (owner 22-Dec).
  const openRevisionsQ = useQuery({
    queryKey: ["crm-rate-revisions", "open-contract-ids"],
    staleTime: 60_000,
    queryFn: async (): Promise<Map<string, string>> => {
      const { data } = await (supabase as unknown as { from: (t: string) => any }) // eslint-disable-line @typescript-eslint/no-explicit-any
        .from("crm_rate_revisions").select("contract_id, status")
        .in("status", ["asked", "drafting", "sent", "changes", "accepted", "submitted"]);
      return new Map(((data ?? []) as { contract_id: string; status: string }[]).map((r) => [r.contract_id, r.status]));
    },
  });
  // One list (owner 15-Dec): a client row offers View client (the shared client record — same as the Clients
  // page, Edit top right) or View contract (rates table + contract details, Edit top right opens the contract
  // form or asks leadership). Prospects keep the classic draft view.
  const [clientRecordId, setClientRecordId] = useState<string | null>(null);
  const wantsClientPopup = (c: ClientContract) => c.recordType === "client" && !!c.unitId;
  const [renewalOnly, setRenewalOnly] = useState(false);
  // Set only by the dashboard link (?renewals=60): same end-date rule as its count.
  const [renewalDays, setRenewalDays] = useState<number | null>(null);
  useEffect(() => {
    if (!renewalOnly) setRenewalDays(null);
  }, [renewalOnly]);

  const [tab, setTab] = useSessionState<RecordType>("admin.contracts.client-contracts:tab", "client");
  const [approvalTarget, setApprovalTarget] = useState<{
    contract: ClientContract;
    mode: ApprovalMode;
  } | null>(null);

  // Deep-link from the leadership dashboard: /admin/contracts/client-contracts?status=lost
  const search = Route.useSearch();
  const appliedDeepLink = useRef(false);
  useEffect(() => {
    if (appliedDeepLink.current) return;
    if (!search.status && !search.tab && !search.renewals && !search.unit) return;
    appliedDeepLink.current = true;
    // A link from a dashboard lists exactly what it counted: clear filters remembered
    // from an earlier visit (site, organisation, state, city, window, search).
    setQuery("");
    setOrgFilter([]);
    setUnitFilter([]);
    setStateFilter([]);
    setCityFilter([]);
    setWindowFilter("all");
    if (search.tab && !isHrReadOnly) setTab(search.tab);
    if (search.status) setStatusFilter([search.status]);
    if (search.renewals) {
      setTab("client");
      setStatusFilter([]);
      setRenewalOnly(true);
      if (typeof search.renewals === "number") setRenewalDays(search.renewals);
    }
    if (search.unit) {
      setTab(search.tab && !isHrReadOnly ? search.tab : "client");
      setUnitFilter([search.unit]);
      if (!search.status) setStatusFilter([]);
    }
  }, [search.status, search.tab, search.renewals, search.unit]);


  // The client agreement decides the start and expiry shown here (owner 15-Dec, `contract_due_dates()`, same rule
  // as the dashboard renewals and expiry alerts); without a dated agreement the contract's own dates are used.
  const dueQ = useQuery({
    queryKey: ["contract-due-dates"], staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: { unit_id: string; agreement_start: string | null; due_date: string | null; no_expiry: boolean }[] | null; error: { message: string } | null }>)("contract_due_dates");
      if (error) throw new Error(error.message);
      return new Map((data ?? []).map((d) => [d.unit_id, d]));
    },
  });
  const enriched = useMemo(() => {
    return uniqueRowsById(items).map((c) => {
      const unit = unitById.get(c.unitId);
      const org = unit?.customerId ? customerById.get(unit.customerId) : undefined;
      const ag = c.unitId ? dueQ.data?.get(c.unitId) : undefined;
      const fromAgreement = !!ag && (!!ag.due_date || ag.no_expiry);
      return {
        ...c,
        agreementStart: ag?.agreement_start ?? "",
        dueDate: fromAgreement && ag!.no_expiry ? "" : c.endDate,
        dueFromAgreement: fromAgreement,
        noExpiry: !!ag?.no_expiry && !ag?.due_date,
        unitName: c.unitName ?? unit?.name ?? "—",
        unitAlias: aliasesQ.data?.get(c.unitId) ?? "",
        unitCode: c.unitCode ?? unit?.code ?? "",
        orgName: c.orgName ?? org?.name ?? "—",
        orgId: c.orgId ?? org?.id ?? "",
      };
    });
  }, [items, unitById, customerById, dueQ.data, aliasesQ.data]);

  // Renewal window: contracts whose next renewal / expiry date falls between
  // today and six months from today.
  const renewalWindow = useMemo(() => {
    const today = todayIST();
    return { from: today, to: addMonthsISO(today, 6) };
  }, []);

  type RenewalCandidate = { recordType: RecordType; status: ContractStatus; expiryDate: string; endDate: string; dueDate?: string };
  const isUpForRenewal = (c: RenewalCandidate) =>
    renewalDays != null ? contractEndsWithin({ status: c.status, endDate: c.dueDate ?? c.endDate }, renewalDays) : isUpForRenewal6m(c);
  const isUpForRenewal6m = (c: RenewalCandidate) => {
    if (c.recordType !== "client") return false;
    if (c.status !== "active") return false;
    const due = c.dueDate ?? (c.endDate || c.expiryDate);
    if (!due) return false;
    return due >= renewalWindow.from && due <= renewalWindow.to;
  };

  // Clients per payroll window for the filter (every other filter applied, window ignored).
  const windowCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of enriched) {
      if (c.recordType !== tab) continue;
      if (renewalOnly && !isUpForRenewal(c)) continue;
      if (statusFilter.length > 0 && !statusFilter.includes(deriveStatus(c))) continue;
      if (orgFilter.length > 0 && !orgFilter.includes(c.orgId)) continue;
      if (unitFilter.length > 0 && !unitFilter.includes(c.unitId)) continue;
      const k = c.payrollWindowId ?? "";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enriched, tab, renewalOnly, renewalDays, renewalWindow, statusFilter, orgFilter, unitFilter]);

  // State/City options only come from contracts that match every other filter.
  const optionPool = useMemo(
    () =>
      enriched.filter((c) => {
        if (c.recordType !== tab) return false;
        if (renewalOnly && !isUpForRenewal(c)) return false;
        if (statusFilter.length > 0 && !statusFilter.includes(deriveStatus(c))) return false;
        if (orgFilter.length > 0 && !orgFilter.includes(c.orgId)) return false;
        if (unitFilter.length > 0 && !unitFilter.includes(c.unitId)) return false;
        if (windowFilter !== "all" && (c.payrollWindowId ?? "") !== windowFilter) return false;
        return true;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enriched, tab, renewalOnly, renewalDays, renewalWindow, statusFilter, orgFilter, unitFilter, windowFilter],
  );

  const stateOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of optionPool) {
      const label = (c.stateLabel ?? "").trim();
      if (label && !seen.has(label.toLowerCase())) seen.set(label.toLowerCase(), label);
    }
    return Array.from(seen.values())
      .sort((a, b) => a.localeCompare(b))
      .map((label) => ({ value: label, label }));
  }, [optionPool]);

  const cityOptions = useMemo(() => {
    const selected = new Set(stateFilter.map((s) => s.toLowerCase()));
    const seen = new Map<string, string>();
    for (const c of optionPool) {
      const state = (c.stateLabel ?? "").trim();
      if (selected.size && !selected.has(state.toLowerCase())) continue;
      const label = (c.cityLabel ?? "").trim();
      if (label && !seen.has(label.toLowerCase())) seen.set(label.toLowerCase(), label);
    }
    return Array.from(seen.values())
      .sort((a, b) => a.localeCompare(b))
      .map((label) => ({ value: label, label }));
  }, [optionPool, stateFilter]);

  useEffect(() => {
    const ok = new Set(stateOptions.map((o) => o.value.toLowerCase()));
    setStateFilter((cur) => (cur.every((s) => ok.has(s.toLowerCase())) ? cur : cur.filter((s) => ok.has(s.toLowerCase()))));
  }, [stateOptions]);
  useEffect(() => {
    const ok = new Set(cityOptions.map((o) => o.value.toLowerCase()));
    setCityFilter((cur) => (cur.every((s) => ok.has(s.toLowerCase())) ? cur : cur.filter((s) => ok.has(s.toLowerCase()))));
  }, [cityOptions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const stateSet = new Set(stateFilter.map((s) => s.toLowerCase()));
    const citySet = new Set(cityFilter.map((s) => s.toLowerCase()));
    const rows = enriched.filter((c) => {
      if (c.recordType !== tab) return false;
      if (renewalOnly && !isUpForRenewal(c)) return false;
      if (statusFilter.length > 0 && !statusFilter.includes(deriveStatus(c))) return false;
      if (orgFilter.length > 0 && !orgFilter.includes(c.orgId)) return false;
      if (unitFilter.length > 0 && !unitFilter.includes(c.unitId)) return false;
      if (stateSet.size && !stateSet.has((c.stateLabel ?? "").trim().toLowerCase())) return false;
      if (citySet.size && !citySet.has((c.cityLabel ?? "").trim().toLowerCase())) return false;
      if (windowFilter !== "all" && (c.payrollWindowId ?? "") !== windowFilter) return false;
      return true;
    });
    // Searching: best match on top (code/site name exact or starting with the text), active before expired.
    if (q)
      return rankBySearch(
        rows,
        q,
        (c) => [c.contractCode, c.unitCode, c.unitName, (c as { unitAlias?: string }).unitAlias, c.orgName, c.prospectCode, c.stateLabel, c.cityLabel, c.description],
        (c) => contractStatusRank(deriveStatus(c)),
      );
    // Active contracts first, expired last; original order kept within each group (stable sort).
    return rows
      .map((c, i) => ({ c, i, r: contractStatusRank(deriveStatus(c)) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enriched, query, statusFilter, orgFilter, unitFilter, stateFilter, cityFilter, windowFilter, tab, renewalOnly, renewalDays, renewalWindow]);

  const pg = usePagination(filtered);

  const renewalCount6m = useMemo(
    () => enriched.filter(isUpForRenewal6m).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enriched, renewalWindow],
  );
  const renewalCountDays = useMemo(
    () => (renewalDays == null ? 0 : enriched.filter((c) => contractEndsWithin({ status: c.status, endDate: c.dueDate }, renewalDays)).length),
    [enriched, renewalDays],
  );

  const hasFilters =
    !!query || orgFilter.length > 0 || unitFilter.length > 0 || !(statusFilter.length === 0 || (tab === "client" && statusFilter.length === 1 && statusFilter[0] === "active")) || stateFilter.length > 0 || cityFilter.length > 0 || windowFilter !== "all" || renewalOnly;


  const tabCounts = useMemo(() => {
    let prospects = 0;
    let clients = 0;
    for (const c of items) {
      if (c.recordType === "client") clients++;
      else prospects++;
    }
    return { prospects, clients };
  }, [items]);

  // Merged stats — one status vocabulary across clients AND prospects.
  const statusCounts = useMemo(() => {
    const empty = (): Record<UnifiedStatus, number> => ({
      active: 0,
      inactive: 0,
      expired: 0,
      pending_approval: 0,
      lost: 0,
    });
    const client = empty();
    const prospect = empty();
    const all = empty();
    for (const c of items) {
      const s = deriveStatus(c);
      all[s]++;
      if (c.recordType === "client") client[s]++;
      else prospect[s]++;
    }
    return { client, prospect, all };
  }, [items]);

  // Clicking a KPI tile filters by that status, and jumps to whichever tab
  // actually holds those records.
  const applyStatusTile = (s: UnifiedStatus) => {
    setRenewalOnly(false);
    setStatusFilter((prev) => (prev.length === 1 && prev[0] === s ? [] : [s]));
    if (statusFilter.length === 1 && statusFilter[0] === s) return;
    if (statusCounts[tab][s] === 0) {
      const other: RecordType = tab === "client" ? "prospect" : "client";
      if (statusCounts[other][s] > 0) setTab(other);
    }
  };

  const overview = useMemo(() => {
    return {
      total: items.length,
      ...statusCounts.all,
    };
  }, [items, statusCounts]);

  // Status pills over the register (same vocabulary as the old KPI tiles; counts across both record tabs).
  const statusTabValue = statusFilter.length === 0 ? "all" : statusFilter.length === 1 ? statusFilter[0] : "";
  const statusTabs: RegisterTab[] = [
    { value: "all", label: "All", count: isLoading ? null : overview.total },
    { value: "active", label: "Active", count: isLoading ? null : overview.active },
    { value: "pending_approval", label: "Pending", count: isLoading ? null : overview.pending_approval },
    { value: "expired", label: "Expired", count: isLoading ? null : overview.expired },
    { value: "inactive", label: "Inactive", count: isLoading ? null : overview.inactive },
    ...(overview.lost > 0 || statusFilter.includes("lost")
      ? [{ value: "lost", label: "Lost", count: isLoading ? null : overview.lost }]
      : []),
  ];
  const organisationCount = customers.length;
  // Active clients = sites with a live contract (same rule as dashboard, attendance, payroll and invoice).
  const clientCount = useMemo(
    () => new Set(items.filter((c) => c.recordType === "client" && c.unitId && deriveStatus(c) === "active").map((c) => c.unitId)).size,
    [items],
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Clients & Contracts"
        eyebrow="Sales & Contracts"
        description={isHrReadOnly ? "View contracts across organisations and clients." : "Manage contracts across organisations and clients."}
        crumbs={[{ label: "Sales & Contracts" }, { label: "Clients & Contracts" }]}
        className="mb-0 sm:mb-0"
        actions={
          <>
            {canExportContracts && (
              <Button
                variant="outline"
                disabled={items.length === 0}
                onClick={() => setExportOpen(true)}
                className="rounded-full"
              >
                <Download className="mr-1.5 h-4 w-4" />
                Export
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="rounded-full" aria-label="More contract actions">
                  <MoreHorizontal className="mr-1.5 h-4 w-4" />
                  More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuItem asChild>
                  <RouterLink to="/admin/contracts/bulk-rate-revision">
                    <Copy className="mr-2 h-4 w-4" />
                    Bulk rate revision
                  </RouterLink>
                </DropdownMenuItem>
                {canEdit && (
                  <DropdownMenuItem onSelect={() => importInputRef.current?.click()}>
                    <Upload className="mr-2 h-4 w-4" />
                    Import contract
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <RadiantOfficesToggle on={showOffices} count={officeCount} onChange={setShowOffices} />
            {/* New clients start from a deal (owner 15-Dec): prospect → proposal → "New client from deal" builds the
                organisation (ORG code), client site (CLI code) and contract step by step; leadership approval switches
                them on. Renewals of existing clients stay here (row ⋯ → Duplicate contract). */}
            {canEdit && (
              <Button asChild className="rounded-full bg-primary font-medium text-primary-foreground hover:bg-primary/90">
                <RouterLink to="/admin/sales/prospects" search={{ new: true }}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  New client
                </RouterLink>
              </Button>
            )}
          </>
        }
      />
      <SalesViewToggle active="contracts" />

      <ContractExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        all={items}
        shown={filtered}
        onExportList={(rows, label) =>
          downloadCsv(
              label,
              rows.map((c) => ({
                code: c.contractCode,
                organization: c.orgName,
                state: c.stateLabel ?? "",
                unit: `${c.unitCode} – ${c.unitName}`,
                start: csvDate(c.startDate),
                end: csvDate(c.endDate),
                description: c.description,
                gst: gstOptionLabel(c.gstOption),
                status: STATUS_LABEL[deriveStatus(c)],
              })),
              [
                { key: "code", header: "Contract ID" },
                { key: "organization", header: "Organization" },
                { key: "state", header: "State" },
                { key: "unit", header: "Client" },
                { key: "start", header: "Start date" },
                { key: "end", header: "End date" },
                { key: "description", header: "Description" },
                { key: "gst", header: "GST option" },
                { key: "status", header: "Status" },
              ],
            )
        }
        onExportOne={async (c) => {
          await exportContractToXlsx(c);
        }}
      />
      {canEdit && (
        <input
          ref={importInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try {
            const buf = await file.arrayBuffer();
            const peek = await inspectContractWorkbook(buf);
            if (peek.existing) {
              const unitLabel = unitById.get(peek.existing.unitId)?.name ?? "";
              const ok = await confirmAction({
                title: "Update an existing contract?",
                description: `Contract ${peek.code}${unitLabel ? ` (${unitLabel})` : ""} already exists and is currently ${peek.existing.status}. Importing this file will OVERWRITE its details and replace all of its resource lines. This cannot be undone.`,
                confirmText: "Yes, update it",
                cancelText: "Cancel",
                destructive: true,
              });
              if (!ok) return;
            }
            const res = await importContractFromXlsx(buf);
            toast.success(
              `Contract ${res.contractCode} ${res.action === "created" ? "imported" : "updated"} from Excel`,
            );
            await qc.invalidateQueries({ queryKey: QK });

          } catch (err) {
            console.error("[contract import]", err);
            toast.error(importErrorMessage(err));

          }
          }}
        />
      )}

      {/* Insight band: contracts by status on the contracts dial (tap a status to filter), then
          renewals and coverage in one strip. */}
      <div className="space-y-3">
        <PageInsights className="!mb-3">
          <PageStat
            label="All contracts"
            value={isLoading ? "—" : overview.total.toLocaleString("en-IN")}
            sub="contracts and drafts"
            active={statusFilter.length === 0 && !renewalOnly}
            onClick={() => {
              setRenewalOnly(false);
              setStatusFilter([]);
            }}
          />
          {(
            [
              { key: "active", label: "Active" },
              { key: "pending_approval", label: "Pending approval" },
              { key: "expired", label: "Expired" },
              { key: "inactive", label: "Inactive" },
            ] as const
          ).map((p) => (
            <PageStat
              key={p.key}
              label={p.label}
              value={isLoading ? "—" : overview[p.key].toLocaleString("en-IN")}
              active={statusTabValue === p.key}
              onClick={() => applyStatusTile(p.key)}
            />
          ))}
        </PageInsights>
        <InsightStrip
          items={[
            {
              label: renewalDays != null ? `Ending ≤ ${renewalDays} days` : "Agreement renewals ≤ 6 months",
              value: isLoading ? "—" : (renewalDays != null ? renewalCountDays : renewalCount6m).toLocaleString("en-IN"),
              sub: renewalOnly
                ? renewalDays != null
                  ? `showing contracts ending in ${renewalDays} days — tap to clear`
                  : "showing agreement renewals — tap to clear"
                : "tap to list them",
              active: renewalOnly,
              onClick: () => {
                setTab("client");
                setStatusFilter([]);
                setRenewalOnly((v) => !v);
              },
            },
            { label: "Organisations", value: isLoading ? "—" : organisationCount.toLocaleString("en-IN"), sub: "with a contract or draft" },
            { label: "Clients", value: isLoading ? "—" : clientCount.toLocaleString("en-IN"), sub: showOffices ? "Radiant offices" : "active clients" },
          ]}
        />
      </div>

      <RegisterCard
        title={tab === "client" ? "Contracts" : "Pending approval"}
        subtitle={
          windowFilter !== "all"
            ? `${filtered.length} contract${filtered.length === 1 ? "" : "s"} in this window — matches Attendance, Payroll & Invoicing scope`
            : "Contracts across organisations and clients. Open any row for its full contract."
        }
        actions={
          <Tabs
            value={tab}
            onValueChange={(v) => {
              setTab(v as RecordType);
              // Contracts open on Active; drafts waiting for approval show all of their own.
              setStatusFilter(v === "client" ? ["active"] : []);
            }}
          >
            <TabsList>
              <TabsTrigger value="client">
                Contracts <span className="ml-1.5 text-xs text-muted-foreground">({tabCounts.clients})</span>
              </TabsTrigger>
              {!isHrReadOnly && (
                <TabsTrigger value="prospect">
                  Pending Approval <span className="ml-1.5 text-xs text-muted-foreground">({tabCounts.prospects})</span>
                </TabsTrigger>
              )}
            </TabsList>
          </Tabs>
        }
        tabs={
          <RegisterTabs
            label="Contract status"
            items={statusTabs}
            value={statusTabValue}
            onChange={(v) => {
              if (v === "all") {
                setStatusFilter([]);
                setRenewalOnly(false);
                return;
              }
              // Same jump as the old status tiles; re-picking the active pill keeps it selected.
              if (statusFilter.length === 1 && statusFilter[0] === v) return;
              applyStatusTile(v as UnifiedStatus);
            }}
          />
        }
        filters={
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <Select value={windowFilter} onValueChange={setWindowFilter}>
              <SelectTrigger className="h-10 w-full rounded-xl" aria-label="Payroll window">
                <SelectValue placeholder="All payroll windows" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All payroll windows</SelectItem>
                {payrollWindows.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.label} · {windowCounts.get(w.id) ?? 0} {windowCounts.get(w.id) === 1 ? "client" : "clients"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <MultiSelectFilter
              selected={orgFilter}
              onChange={(v) => {
                setOrgFilter(v);
                setUnitFilter([]);
              }}
              options={customers.map((c) => ({ value: c.id, label: c.name }))}
              allLabel="All organizations"
            />
            <MultiSelectFilter
              selected={unitFilter}
              onChange={setUnitFilter}
              options={units
                .filter((u) => orgFilter.length === 0 || (u.customerId != null && orgFilter.includes(u.customerId)))
                .map((u) => ({ value: u.id, label: `${u.code} – ${u.name}` }))}
              allLabel="All units"
            />
            <MultiSelectFilter
              selected={stateFilter}
              onChange={(v) => {
                setStateFilter(v);
                setCityFilter([]);
              }}
              options={stateOptions}
              allLabel="All states"
            />
            <MultiSelectFilter
              selected={cityFilter}
              onChange={setCityFilter}
              options={cityOptions}
              allLabel="All cities"
            />
          </div>
        }
        search={
          <>
            <RegisterSearch
              value={queryInput}
              onChange={setQuery}
              placeholder="Search by contract ID, client, organisation…"
            />
            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                className="h-9 gap-1.5 rounded-full text-xs"
                onClick={() => {
                  setQuery("");
                  setOrgFilter([]);
                  setUnitFilter([]);
                  setStateFilter([]);
                  setCityFilter([]);
                  setStatusFilter(tab === "client" ? ["active"] : []);
                  setWindowFilter("all");
                  setRenewalOnly(false);
                }}
              >
                <X className="h-3.5 w-3.5" /> Clear filters
              </Button>
            )}
            {renewalOnly && (
              <span className="rounded-full bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning">
                {renewalDays != null
                  ? `Ending by ${addDaysISO(todayIST(), renewalDays)} (next ${renewalDays} days)`
                  : `Up for renewal by ${renewalWindow.to}`}
              </span>
            )}
          </>
        }
        count={
          isLoading
            ? "Loading contracts…"
            : error
              ? "Contracts could not be loaded."
              : `${filtered.length.toLocaleString("en-IN")} of ${items.length.toLocaleString("en-IN")} contracts`
        }
      >
        <div className="ios-table-card min-w-0 overflow-x-auto overscroll-x-contain">
          <table className="ios-table w-full text-sm">
            <thead className="text-left text-[12px] font-medium text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-5 py-3">Client</th>
                <th className="px-5 py-3" data-col="code">{tab === "client" ? "Contract ID" : "Draft ID"}</th>
                {tab === "client" ? (
                  <th className="px-5 py-3" data-col="date">Start → end</th>
                ) : (
                  <th className="px-5 py-3" data-col="date">Start</th>
                )}
                <th className="px-5 py-3" data-col="status">Status</th>
                <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((c) => {
                const pendingApproval =
                  tab === "prospect" && c.approvalStatus === "pending" && c.prospectStage !== "lost" && canApprove;
                const canResubmit =
                  tab === "prospect" && c.approvalStatus === "rejected" && c.prospectStage !== "lost" && canEdit;
                return (
                <tr key={c.id} className="hover:bg-secondary/70">
                  <td className="px-5 py-3 text-foreground" data-label="Client">
                    <RegisterNameCell
                      name={c.unitName}
                      avatarText={c.orgName || c.unitName}
                      secondary={[c.unitCode, c.orgName].filter(Boolean).join(" · ")}
                    />
                  </td>
                  <td className="px-5 py-3" data-col="code" data-label={tab === "client" ? "Contract ID" : "Draft ID"}>
                    <CopyableId value={tab === "client" ? c.contractCode : c.prospectCode} label={tab === "client" ? "Contract ID" : "Draft ID"} />
                  </td>
                  {tab === "client" ? (
                  <td className="px-5 py-3" data-col="date" data-label="Start → end">
                    <AgreementPeriod start={c.startDate} end={c.noExpiry ? null : c.dueDate} noExpiry={!!c.noExpiry} />
                  </td>
                ) : (
                  <td className="px-5 py-3 text-muted-foreground" data-col="date" data-label="Start">
                    {c.startDate || "—"}
                  </td>
                )}
                <td className="px-5 py-3" data-col="status" data-label="Status">
                    <span className="inline-flex items-center gap-1.5">
                    <StatusBadge
                      status={deriveStatus(c)}
                      reason={c.approvalStatus === "rejected" ? c.rejectionReason : ""}
                    />
                    {openRevisionsQ.data?.has(c.id) ? (
                      <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300" title="A rate revision for this contract is in progress">
                        Rate revision in progress
                      </span>
                    ) : null}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-right" data-col="actions">
                    <div className="inline-flex items-center gap-1">
                      {c.recordType === "client" && c.unitId ? (
                        <>
                          <Button size="sm" variant="outline" className="h-8 rounded-full px-3 text-xs" onClick={() => setClientRecordId(c.unitId)} aria-label={`View client ${c.unitCode ?? ""}`}>
                            <Users className="mr-1.5 h-3.5 w-3.5" /> View client
                          </Button>
                          <Button size="sm" variant="outline" className="h-8 rounded-full px-3 text-xs" onClick={() => setViewing(c)} aria-label={`View contract ${c.contractCode ?? ""}`}>
                            <FileText className="mr-1.5 h-3.5 w-3.5" /> View contract
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 rounded-full px-3 text-xs"
                          onClick={() => setViewing(c)}
                          aria-label="View contract"
                          title="View contract"
                        >
                          <Eye className="mr-1.5 h-3.5 w-3.5" />
                          View
                        </Button>
                      )}
                      <ContractRowMenu
                        contractId={c.id}
                        canDelete={canDelete}
                        onDelete={() => setDeleting(c)}
                        actions={[
                          {
                            label: "Approve & sign",
                            icon: CheckCircle2,
                            hidden: !pendingApproval,
                            onClick: () => setApprovalTarget({ contract: c, mode: "approve" }),
                          },
                          {
                            label: "Reject",
                            icon: XCircle,
                            hidden: !pendingApproval,
                            onClick: () => setApprovalTarget({ contract: c, mode: "reject" }),
                          },
                          {
                            label: "Resubmit for approval",
                            icon: RefreshCcw,
                            hidden: !canResubmit,
                            onClick: () => resubmitMut.mutate({ id: c.id, prospectCode: c.prospectCode }),
                          },
                          // Edit lives inside View client / View contract (owner 15-Dec), not in this menu.
                          {
                            label: "Export to Excel",
                            icon: FileSpreadsheet,
                            hidden: !canExportContracts,
                            onClick: async () => {
                              await exportContractToXlsx(c);
                            },
                          },
                          {
                            label: "Duplicate contract",
                            icon: Copy,
                            hidden: !canCopy,
                            disabled: duplicateMut.isPending,
                            onClick: async () => {
                              try {
                                const res = await duplicateMut.mutateAsync(c.id);
                                toast.success(`Duplicated as ${res.code} (inactive)`);
                              } catch (err) {
                                toast.error(errorText(err, "Duplicate failed"));
                              }
                            },
                          },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
                );
              })}
              {isLoading && (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    Loading contracts…
                  </td>
                </tr>
              )}
              {!isLoading && error && (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-destructive">
                    <ShieldAlert className="mx-auto mb-2 h-6 w-6" />
                    <p>{errorText(error, "Contracts could not be loaded.")}</p>
                    <Button className="mt-4" variant="outline" onClick={() => void refetch()}>
                      <RefreshCcw className="mr-1.5 h-4 w-4" /> Try again
                    </Button>
                  </td>
                </tr>
              )}
              {!isLoading && !error && filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    <FileText className="mx-auto mb-2 h-6 w-6 opacity-50" />
                    {items.length === 0
                      ? "No contracts yet. Create your first contract to get started."
                      : tab === "prospect"
                        ? "No contracts are waiting for approval."
                        : "No contracts match your filters."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <DataPagination {...pg} />
        </div>
      </RegisterCard>

      <ContractFormDialog
        open={formOpen}
        onOpenChange={(o) => {
          setFormOpen(o);
          if (!o) {
            setEditing(null);
            // The contract view stays open under the form: refresh it when the form closes.
            void qc.invalidateQueries({ queryKey: ["crm", "client"] });
          }
        }}
        editing={editing}
        existingProspectCodes={items.map((i) => i.prospectCode).filter((c): c is string => !!c)}
        onSubmit={async (p, resources) => {
          try {
            let contractId: string;
            if (editing) {
              await updateMut.mutateAsync({
                id: editing.id,
                p,
                canApproveApproval: canApprove || isSuperAdmin,
              });
              contractId = editing.id;
            } else {
              contractId = await addMut.mutateAsync(p);
            }
            await persistResources(contractId, resources);
            await qc.invalidateQueries({ queryKey: ["admin", "contract-resources", contractId] });
            // The client / contract view (ClientView) reads roles and dated rates under "crm","client".
            void qc.invalidateQueries({ queryKey: ["crm", "client"] });
            await qc.invalidateQueries({ queryKey: ["contract-designation-follow-up"] });
            // Payroll / invoice pages recompute from the edited contract.
            void qc.invalidateQueries({ queryKey: ["payroll-register-compute"] });
            void qc.invalidateQueries({ queryKey: ["invoice-compute"] });
            void qc.invalidateQueries({ queryKey: ["finance-charter-contracts"] });
            void qc.invalidateQueries({ queryKey: ["dashboard-pnl"] });
            // Attendance reads the Payroll Days limit from the contract, and the
            // database re-shapes stored attendance when that limit changes.
            void qc.invalidateQueries({ queryKey: ["attendance-contract"] });
            void qc.invalidateQueries({ queryKey: ["attendance-entries-v4"] });
            void notifySaved({ title: "Saved", description: editing ? "Contract updated" : "Contract created" });
            return null;
          } catch (e) {
            console.error("[contract-save] failed", e);
            const err = e as { message?: string; details?: string; hint?: string; code?: string } | null;
            const parts = [err?.message, err?.details, err?.hint, err?.code ? `(${err.code})` : ""].filter(
              (x): x is string => !!x && x.trim().length > 0,
            );
            return parts.length ? parts.join(" · ") : "Could not save contract";
          }
        }}
        canManageApproval={canApprove}
        canSkipSteps={isSuperAdmin}
      />

      {/* Client contracts open the shared client pop-up (same design as Sales › Clients); prospects and
          HR executives (pay figures hidden) keep the classic view. */}
      <Dialog open={!!viewing && wantsClientPopup(viewing)} onOpenChange={(o) => { if (!o) setViewing(null); }}>
        <DialogContent data-record-view="">
          <DialogTitle className="sr-only">{viewing?.unitName ?? "Contract"}</DialogTitle>
          {viewing && wantsClientPopup(viewing) ? (
            <ClientView unitId={viewing.unitId} initialName={viewing.unitName ?? undefined} initialContractId={viewing.id} mode="contracts" onBack={() => setViewing(null)}
              onEditContract={canEdit && !isHrReadOnly ? () => { setEditing(viewing); setFormOpen(true); } : undefined} />
          ) : null}
        </DialogContent>
      </Dialog>
      <ClientRecordDialog unitId={clientRecordId} open={!!clientRecordId} onOpenChange={(o) => { if (!o) setClientRecordId(null); }} />
      <ContractViewDialog
        contract={viewing && wantsClientPopup(viewing) ? null : viewing}
        onOpenChange={(o) => {
          if (!o) setViewing(null);
        }}
        onEdit={(c) => {
          setEditing(c);
          setFormOpen(true);
        }}
        canEdit={canEdit && !isHrReadOnly}
        hidePayableAndBelow={false}
      />



      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete contract?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && (
                <span className="font-mono font-semibold text-foreground">
                  {deleting.contractCode}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try {
                  await deleteMut.mutateAsync(deleting.id);
                  toast.success("Contract deleted");
                  setDeleting(null);
                } catch (e) {
                  toast.error(errorText(e, "Delete failed"));
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ContractApprovalDialog
        open={!!approvalTarget}
        onOpenChange={(o) => !o && setApprovalTarget(null)}
        mode={approvalTarget?.mode ?? "approve"}
        contract={
          approvalTarget
            ? {
                id: approvalTarget.contract.id,
                prospectCode: approvalTarget.contract.prospectCode,
                contractCode: approvalTarget.contract.contractCode,
                createdBy: approvalTarget.contract.createdBy,
              }
            : null
        }
        onDone={() => {
          void qc.invalidateQueries({ queryKey: QK });
          setApprovalTarget(null);
        }}
      />
    </div>
  );
}

const CONTRACT_DELETE_CHECKS = [
  { table: "contract_resources", column: "contract_id", label: "resource lines" },
];

/**
 * A contract row's secondary actions in one "⋯" menu. Delete keeps the DeleteGuardButton rule:
 * it stays disabled while resource lines are still linked to the contract.
 */
function ContractRowMenu({
  contractId,
  canDelete,
  onDelete,
  actions,
}: {
  contractId: string;
  canDelete: boolean;
  onDelete: () => void;
  actions: RowAction[];
}) {
  const { data } = useDependencyCounts(canDelete ? contractId : undefined, CONTRACT_DELETE_CHECKS);
  const blocked = (data?.total ?? 0) > 0;
  const blockedLabel = blocked
    ? `Delete — remove ${(data?.breakdown ?? []).map((b) => `${b.count} ${b.label}`).join(", ")} first`
    : "Delete";
  return (
    <RowActionsMenu
      label="More contract actions"
      actions={[
        ...actions,
        { label: blockedLabel, icon: Trash2, destructive: true, hidden: !canDelete, disabled: blocked, onClick: onDelete },
      ]}
    />
  );
}

function StatusBadge({ status, reason }: { status: UnifiedStatus; reason?: string }) {
  const map: Record<UnifiedStatus, string> = {
    active: "bg-accent/15 text-accent",
    inactive: "bg-muted text-muted-foreground",
    expired: "bg-destructive/15 text-destructive",
    pending_approval: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    lost: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  };
  return (
    <div className="flex flex-col gap-0.5">
      <span
        className={cn(
          "inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider",
          map[status],
        )}
        title={reason || undefined}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-current" />
        {STATUS_LABEL[status]}
      </span>
      {reason ? (
        <span className="max-w-[220px] truncate text-[11px] text-destructive/80" title={reason}>
          {reason}
        </span>
      ) : null}
    </div>
  );
}

type ViewContract = ClientContract & {
  unitName?: string;
  unitCode?: string;
  orgName?: string;
};

function ViewRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-secondary/30 px-3 py-2">
      <div className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 text-sm font-medium text-foreground">{value || "—"}</div>
    </div>
  );
}

function money(n: number) {
  return `₹${(Number(n) || 0).toLocaleString("en-IN")}`;
}

function ContractViewDialog({
  contract,
  onOpenChange,
  onEdit,
  canEdit,
  hidePayableAndBelow,
}: {
  contract: ViewContract | null;
  onOpenChange: (o: boolean) => void;
  onEdit: (c: ViewContract) => void;
  canEdit: boolean;
  hidePayableAndBelow: boolean;
}) {
  const resources = useContractResources(contract?.id ?? null);
  const designations = useDesignations();
  const serviceTypes = useServiceTypes();
  const payrollWindows = usePayrollWindows();
  const billingTypes = useBillingTypes();
  const payrollDayBases = usePayrollDayBases();
  const costComponents = useCostComponentOptions();
  const allowanceTypes = useAllowanceTypes();

  const componentDescriptions = useMemo(() => {
    const descriptions: Record<string, string> = {};
    for (const component of costComponents) {
      if (component.description) descriptions[component.id] = String(component.description);
    }
    for (const allowance of allowanceTypes) {
      const description = (allowance as { description?: string | null }).description;
      if (description) descriptions[allowance.id] = String(description);
    }
    return descriptions;
  }, [allowanceTypes, costComponents]);

  const designationName = (id: string) =>
    designations.find((d) => d.id === id)?.name ?? "—";
  const serviceTypeName = (id: string | null) =>
    serviceTypes.find((s) => s.id === id)?.name ?? "—";

  if (!contract) return null;

  const isClient = contract.recordType === "client";

  return (
    <Dialog open={!!contract} onOpenChange={onOpenChange}>
      <DialogContent data-workspace="" className="overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="font-mono">
              {isClient ? contract.contractCode : contract.prospectCode}
            </span>
            <StatusBadge status={deriveStatus(contract)} />
          </DialogTitle>
          <DialogDescription>
            {contract.orgName} · {contract.unitCode} {contract.unitName}
          </DialogDescription>
        </DialogHeader>
        {contract.unitId ? <ClientAgreementDetails unitId={contract.unitId} variant="front" /> : null}

        <div className="grid gap-2 sm:grid-cols-3">
          <ViewRow label="Organisation" value={contract.orgName} />
          <ViewRow label="Client" value={`${contract.unitCode ?? ""} ${contract.unitName ?? ""}`.trim()} />
          <ViewRow label="Service type" value={serviceTypeName(contract.serviceTypeId)} />
          <ViewRow label="Start date" value={contract.startDate} />
          <ViewRow label="End date" value={contract.endDate} />
          <ViewRow label="Original start" value={contract.originalStartDate} />
          <ViewRow label="Renewals so far" value={String(contract.renewalCount ?? 0)} />
          <ViewRow label="GST option" value={gstOptionLabel(contract.gstOption)} />
          <ViewRow label="Week Off as Present" value={contract.woAsPresent ? "Yes" : "No"} />
          <ViewRow label="Invoice: deployment first, rest OT" value={contract.invoiceMainFillsPosts ? (contract.invoiceMainFillsFrom ? `Yes, ${dutyLimitLabel(contract.invoiceDutyLimit).toLowerCase()} per person, from ${contract.invoiceMainFillsFrom}` : "Yes (5th Sunday days choice)") : "No"} />
          <ViewRow label="Guard's duties counted at all sites" value={contract.salaryGuardCountFrom ? `Yes, ${dutyLimitLabel(contract.salaryDutyLimit).toLowerCase()} per guard, from ${contract.salaryGuardCountFrom}` : "No"} />
          <ViewRow
            label="Payroll window"
            value={payrollWindows.find((p) => p.id === contract.payrollWindowId)?.label ?? "—"}
          />
          <ViewRow
            label="Billing type"
            value={billingTypes.find((b) => b.id === contract.billingTypeId)?.name ?? "—"}
          />
        </div>

        {contract.description ? (
          <div className="mt-2">
            <ViewRow label="Description" value={contract.description} />
          </div>
        ) : null}


        <div className="mt-3">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Resource lines ({resources.length})
          </div>
          {resources.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              No resource lines on this contract.
            </div>
          ) : (
            <div className="space-y-5">
              {resources.map((r, idx) => {
                return (
                  <div key={r.id ?? idx} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-3 py-2.5">
                      <div className="text-sm font-semibold text-foreground">
                        {designationName(r.designationId)}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          Qty {r.quantity} · {serviceTypeName(r.serviceTypeId)} · {r.shiftHours}-hour shift
                        </span>
                      </div>
                    </div>
                    <SalaryBreakdownTable
                      designationName={designationName(r.designationId)}
                      payrollDayBase={payrollDayBases.find((base) => base.id === r.payrollDayBaseId)}
                      components={r.components ?? []}
                      benefits={r.benefits ?? []}
                      deductions={r.deductions ?? []}
                      employerContributions={r.employerContributions ?? []}
                      componentDescriptions={componentDescriptions}
                      hidePayableAndBelow={hidePayableAndBelow}
                      roundOffFinal={r.roundOffFinal === true}
                      roundOffTotals={r.roundOffTotals ?? {}}
                    />
                    {r.id ? (
                      <RateAttachments contractId={contract.id} resourceId={r.id} from={todayIST()} to={null} periodText="Current rate" />
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-border p-3">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Contract copy</div>
            <ContractCopySection contractId={contract.id} />
          </div>
          <div className="rounded-xl border border-border p-3">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Signed agreement</div>
            <ContractCopySection contractId={contract.id} kind="agreement" />
          </div>
        </div>


        {isClient && contract.unitId ? (
          <ContractHistoryPanel unitId={contract.unitId} currentId={contract.id} />
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {canEdit ? (
            <Button onClick={() => onEdit(contract)}>
              <Edit2 className="mr-1.5 h-4 w-4" />
              Edit contract
            </Button>
          ) : isClient ? (
            <ContractEditAccess contractId={contract.id} label={`${contract.unitName ?? "Client"} · ${contract.contractCode ?? ""}`} />
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function ContractFormDialog({
  open,
  onOpenChange,
  editing,
  existingProspectCodes,
  onSubmit,
  approvedEdit = false,
  canManageApproval,
  canSkipSteps = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editing: ClientContract | null;
  existingProspectCodes: string[];
  onSubmit: (
    p: Omit<ClientContract, "id">,
    resources: ContractResource[],
  ) => Promise<string | null>;
  /** Opened with leadership's approval to edit this one contract. */
  approvedEdit?: boolean;
  canManageApproval: boolean;
  canSkipSteps?: boolean;
}) {
  const { units, customers } = useContractDirectory(open, editing?.unitId || null);
  const serviceTypes = useServiceTypes();
  const payrollWindows = usePayrollWindows();
  const billingTypes = useBillingTypes();
  

  const customerById = useMemo(
    () => new Map(customers.map((c) => [c.id, c])),
    [customers],
  );

  const [contractCode, setContractCode] = useState("");
  const [prospectCode, setProspectCode] = useState("");
  const [unitId, setUnitId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [originalStartDate, setOriginalStartDate] = useState("");
  const [renewalCount, setRenewalCount] = useState(0);
  const startDateInputRef = useRef<HTMLInputElement | null>(null);
  const endDateInputRef = useRef<HTMLInputElement | null>(null);
  const expiryDateInputRef = useRef<HTMLInputElement | null>(null);
  const expiryManuallySetRef = useRef(false);
  // Dates the user has touched must never be overwritten by the unit auto-fill,
  // which can resolve after the dialog is already open and mid-edit.
  const datesTouchedRef = useRef(false);
  const [description, setDescription] = useState("");
  const [serviceTypeId, setServiceTypeId] = useState<string>("");
  const [payrollWindowId, setPayrollWindowId] = useState<string>("");
  const [billingTypeId, setBillingTypeId] = useState<string>("");
  const [invoiceEdMode, setInvoiceEdMode] = useState<InvoiceEdMode>("combined");
  const [invoiceEdUnit, setInvoiceEdUnit] = useState<InvoiceEdUnit | null>(null);
  
  const [gstOption, setGstOption] = useState<GstOption>("csgst");
  const [woAsPresent, setWoAsPresent] = useState(false);
  const [invoiceWholeEdDayRate, setInvoiceWholeEdDayRate] = useState(false);
  const [invoiceMainFillsPosts, setInvoiceMainFillsPosts] = useState(false);
  const [invoiceMainFillsFrom, setInvoiceMainFillsFrom] = useState("");
  const [salaryGuardCountFrom, setSalaryGuardCountFrom] = useState("");
  const [salaryGuardSecondDuty, setSalaryGuardSecondDuty] = useState<"ot" | "regular">("ot");
  const [salaryDutyLimit, setSalaryDutyLimit] = useState("designation");
  const [invoiceDutyLimit, setInvoiceDutyLimit] = useState("designation");
  const dutyDesignations = useDesignations();
  const dutyPayBases = usePayrollDayBases();
  const dutyBillBases = useBillingDayBases();
  const [experienceRates, setExperienceRates] = useState(false);
  const [experienceMonths, setExperienceMonths] = useState("12");
  const [salaryFillFromBilling, setSalaryFillFromBilling] = useState(true);
  const [invoiceHourlyEdAsDays, setInvoiceHourlyEdAsDays] = useState(false);
  const [invoicePerDutyLabel, setInvoicePerDutyLabel] = useState(false);
  const [invoiceDoubleShift2x, setInvoiceDoubleShift2x] = useState(false);
  const [invoiceDoubleShiftFrom, setInvoiceDoubleShiftFrom] = useState("");
  const [invoiceDoubleShiftUntil, setInvoiceDoubleShiftUntil] = useState("");
  const [approvalValue, setApprovalValue] = useState<ApprovalPickerValue>(null);
  const [unitPickerOpen, setUnitPickerOpen] = useState(false);
  const [quickUnitOpen, setQuickUnitOpen] = useState(false);
  const [unitQuery, setUnitQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [stepKey, setStepKey] = useState("client");
  const [resources, setResources] = useState<ContractResource[]>([]);
  const [savedResourcesSnapshot, setSavedResourcesSnapshot] = useState("[]");
  const [hasStagedResourceChanges, setHasStagedResourceChanges] = useState(false);
  const [resourceDialog, setResourceDialog] = useState<{
    open: boolean;
    index: number | null;
    initial: ContractResource | null;
  }>({ open: false, index: null, initial: null });

  const existingResources = useContractResources(editing?.id ?? null);
  const existingResourcesSnapshot = useMemo(
    () => serializeContractResources(existingResources),
    [existingResources],
  );
  const resourcesSnapshot = useMemo(() => serializeContractResources(resources), [resources]);
  const qc = useQueryClient();

  const auditQ = useQuery({
    queryKey: ["contract-audit", editing?.id],
    enabled: !!editing?.id && open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("client_contracts" as never)
        .select(
          "approval_status,approved_by,approved_at,rejected_by,rejected_at,rejection_reason,company_signature_data,signed_at",
        )
        .eq("id", editing!.id)
        .maybeSingle();
      if (error) throw error;
      const row = data as Record<string, unknown> | null;
      const lookup = async (uid: string | null) => {
        if (!uid) return null;
        const { data: n } = await supabase.rpc("get_user_display_name" as never, {
          _user_id: uid,
        } as never);
        const arr = n as Array<{ full_name?: string; role_key?: string }> | null;
        return arr && arr[0] ? arr[0] : null;
      };
      const approver = await lookup((row?.approved_by as string | null) ?? null);
      const rejecter = await lookup((row?.rejected_by as string | null) ?? null);
      return { row, approver, rejecter };
    },
  });
  const audit = auditQ.data;

  // Reset when opened
  useEffect(() => {
    if (!open) return;
    datesTouchedRef.current = false;
    if (editing) {
      setContractCode(editing.contractCode);
      setProspectCode(editing.prospectCode);
      setUnitId(editing.unitId);
      setStartDate(editing.startDate);
      setEndDate(editing.endDate);
      setExpiryDate(editing.expiryDate);
      setOriginalStartDate(editing.originalStartDate || editing.startDate || "");
      setRenewalCount(editing.renewalCount ?? 0);
      expiryManuallySetRef.current = !!editing.expiryDate;
      setDescription(editing.description);
      setServiceTypeId(editing.serviceTypeId ?? "");
      setPayrollWindowId(editing.payrollWindowId ?? "");
      setBillingTypeId(editing.billingTypeId ?? "");
      setInvoiceEdMode(editing.invoiceEdMode ?? "combined");
      setInvoiceEdUnit(editing.invoiceEdUnit ?? null);
      
      setGstOption(editing.gstOption);
      setWoAsPresent(Boolean(editing.woAsPresent));
      setInvoiceWholeEdDayRate(editing.invoiceWholeEdDayRate === true);
      setInvoiceMainFillsPosts(editing.invoiceMainFillsPosts === true);
      setInvoiceMainFillsFrom(editing.invoiceMainFillsFrom ?? "");
      setSalaryGuardCountFrom(editing.salaryGuardCountFrom ?? "");
      setSalaryGuardSecondDuty(editing.salaryGuardSecondDuty ?? "ot");
      setSalaryDutyLimit(editing.salaryDutyLimit ?? "designation");
      setInvoiceDutyLimit(editing.invoiceDutyLimit ?? "designation");
      setExperienceRates(editing.experienceRates === true);
      setExperienceMonths(String(editing.experienceMonths ?? 12));
      setSalaryFillFromBilling(editing.salaryFillFromBilling === true);
      setInvoiceHourlyEdAsDays(editing.invoiceHourlyEdAsDays === true);
      setInvoicePerDutyLabel(editing.invoicePerDutyLabel === true);
      setInvoiceDoubleShift2x(editing.invoiceDoubleShift2x === true);
      setInvoiceDoubleShiftFrom(editing.invoiceDoubleShiftFrom ?? "");
      setInvoiceDoubleShiftUntil(editing.invoiceDoubleShiftUntil ?? "");
      setApprovalValue(getApprovalPickerValue(editing));
    } else {
      setContractCode("");
      setProspectCode(nextProspectCode(existingProspectCodes));
      // The on-screen list is only one page: ask for the real next free ID.
      void generateNextProspectCode().then((code) => setProspectCode((cur) => (cur === nextProspectCode(existingProspectCodes) ? code : cur))).catch(() => {});
      setUnitId("");
      setStartDate("");
      setEndDate("");
      setExpiryDate("");
      setOriginalStartDate("");
      setRenewalCount(0);
      expiryManuallySetRef.current = false;
      setDescription("");
      setServiceTypeId("");
      setPayrollWindowId("");
      setBillingTypeId(""); setInvoiceEdMode("combined"); setInvoiceEdUnit(null);
      
      setGstOption("csgst"); setWoAsPresent(false);
      setInvoiceWholeEdDayRate(false); setInvoiceMainFillsPosts(false); setInvoiceMainFillsFrom(""); setSalaryGuardCountFrom(""); setSalaryGuardSecondDuty("ot"); setSalaryDutyLimit("designation"); setInvoiceDutyLimit("designation"); setInvoiceHourlyEdAsDays(false); setInvoicePerDutyLabel(false);
      setExperienceRates(false); setExperienceMonths("12"); setSalaryFillFromBilling(true);
      setInvoiceDoubleShift2x(false); setInvoiceDoubleShiftFrom(""); setInvoiceDoubleShiftUntil("");
      setApprovalValue(null);
    }
    setResources([]);
    setSavedResourcesSnapshot("[]");
    setHasStagedResourceChanges(false);
    setStepKey("client");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  // The register list can be stale (e.g. reopened right after a save); read the
  // Week-Off switch fresh so saving the form never silently turns it back off.
  useEffect(() => {
    if (!open || !editing?.id) return;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("client_contracts" as never)
        .select("wo_as_present" as never)
        .eq("id", editing.id)
        .maybeSingle();
      const v = (data as { wo_as_present?: boolean } | null)?.wo_as_present;
      if (!cancelled && typeof v === "boolean") setWoAsPresent(v);
    })();
    return () => { cancelled = true; };
  }, [open, editing?.id]);

  // Auto-derive expiry date = start date + 6 months (unless user manually overrode).
  useEffect(() => {
    if (!open) return;
    if (!startDate) return;
    if (expiryManuallySetRef.current) return;
    const derived = addMonthsISO(startDate, 6);
    setExpiryDate((prev) => (prev === derived ? prev : derived));
  }, [startDate, open]);

  // Total renewal checkpoints over the whole contract span (one every 6 months).
  const totalRenewalCheckpoints = useMemo(() => {
    const months = monthsBetweenISO(startDate, endDate);
    if (months <= 0) return 0;
    return Math.max(1, Math.floor(months / 6));
  }, [startDate, endDate]);
  const currentCheckpoint = Math.min(totalRenewalCheckpoints || 0, (renewalCount ?? 0) + 1);

  // Hydrate existing resources when editing
  useEffect(() => {
    if (!open || !editing || existingResources.length === 0) return;
    const clonedResources = existingResources.map(cloneContractResource);
    const snapshot = serializeContractResources(clonedResources);
    if (resources.length > 0 && resourcesSnapshot !== savedResourcesSnapshot) return;
    if (resourcesSnapshot === snapshot && savedResourcesSnapshot === snapshot) return;
    setResources(clonedResources);
    setSavedResourcesSnapshot(snapshot);
    setHasStagedResourceChanges(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id, existingResources.length, existingResourcesSnapshot, resources.length, resourcesSnapshot, savedResourcesSnapshot]);

  const selectedUnit = units.find((u) => u.id === unitId);
  const selectedOrg = selectedUnit?.customerId
    ? customerById.get(selectedUnit.customerId)
    : undefined;

  // Auto-fill contract start/end from the selected unit's contract period.
  // Never applies when editing an existing contract, and never once the user
  // has touched a date field — the unit list can resolve mid-edit and would
  // otherwise silently restore the old dates.
  useEffect(() => {
    if (!selectedUnit) return;
    if (editing) return;
    if (datesTouchedRef.current) return;
    if (selectedUnit.contractStartDate) {
      setStartDate((prev) => prev || selectedUnit.contractStartDate);
    }
    if (selectedUnit.contractEndDate) {
      setEndDate((prev) => prev || selectedUnit.contractEndDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUnit?.id, editing?.id]);
  const unitOptions = useMemo(() => units.map((unit) => ({
    ...unit, value: unit.code, label: unit.name,
    hint: unit.customerId ? customerById.get(unit.customerId)?.name : undefined,
  })), [units, customerById]);
  const filteredUnits = useDropdownSearch(unitOptions, unitQuery);

  const selectedWindow = payrollWindows.find((w) => w.id === payrollWindowId);
  const payDate = selectedWindow ? `Day ${selectedWindow.processingDay}` : "—";
  const billingDates = selectedWindow
    ? `${selectedWindow.windowStartDay} – ${selectedWindow.windowEndDay}`
    : "—";
  const resourceSaveBypassEnabled = hasStagedResourceChanges || resourcesSnapshot !== savedResourcesSnapshot;
  const dutyPeriod = dutyPeriodAt(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), selectedWindow?.windowStartDay, selectedWindow?.windowEndDay);
  const dutyCountRoles = resources.map((r) => {
    const pay = dutyPayBases.find((b) => b.id === r.payrollDayBaseId), bill = dutyBillBases.find((b) => b.id === r.billingDayBaseId);
    const n = (b: typeof pay) => (b ? postDaysFor({ method: b.method, fixed_days: b.fixedDays, weekly_off_day: b.weeklyOffDay, included_weekdays: b.includedWeekdays }, dutyPeriod.dates) : null);
    return { name: dutyDesignations.find((d) => d.id === r.designationId)?.name ?? "Designation", posts: r.quantity, payDays: pay?.name ?? "not set", billDays: bill?.name ?? "not set", payN: n(pay), billN: n(bill as typeof pay) };
  });
  const steps: GuidedFormStep[] = [
    { key: "client", label: "Contract", caption: "Client, dates and approval" },
    { key: "payroll", label: "Payroll", caption: "Payroll window and billing type" },
    { key: "duties", label: "Duty count", caption: "What is regular and what is OT" },
    { key: "gst", label: "GST", caption: "Review statutory details and GST mode" },
    { key: "resources", label: "Resources", caption: "Designations, wages and contract costing" },
    { key: "review", label: "Review", caption: "Check the contract before saving" },
  ];
  const validateStep = (key: string) => {
    if (key === "client" && !unitId) return "Select a client";
    if (key === "resources" && resources.length === 0) return "Add at least one resource";
    return null;
  };
  const isStepComplete = (key: string): boolean => {
    if (key === "client" || key === "resources") return !validateStep(key);
    if (key === "payroll") return Boolean(payrollWindowId && billingTypeId);
    if (key === "gst") return Boolean(gstOption);
    if (key === "duties") return true;
    return steps.slice(0, -1).every((step) => isStepComplete(step.key));
  };
  const requestStep = (key: string) => {
    // Everyone moves freely; incomplete earlier steps only show a notice.
    const target = steps.findIndex((step) => step.key === key);
    {
      for (let index = 0; index < target; index += 1) {
        const problem = validateStep(steps[index].key);
        if (problem) { toast.warning(`${steps[index].label} is incomplete: ${problem}`); break; }
      }
    }
    setStepKey(key);
  };
  const draftValue = useMemo(() => ({ contractCode, prospectCode, unitId, startDate, endDate, expiryDate, originalStartDate, renewalCount, description, serviceTypeId, payrollWindowId, billingTypeId, gstOption, resources }), [contractCode, prospectCode, unitId, startDate, endDate, expiryDate, originalStartDate, renewalCount, description, serviceTypeId, payrollWindowId, billingTypeId, gstOption, resources]);
  const restoreDraft = useCallback((draft: typeof draftValue) => {
    setContractCode(draft.contractCode); setProspectCode(draft.prospectCode); setUnitId(draft.unitId);
    setStartDate(draft.startDate); setEndDate(draft.endDate); setExpiryDate(draft.expiryDate);
    setOriginalStartDate(draft.originalStartDate); setRenewalCount(draft.renewalCount); setDescription(draft.description);
    setServiceTypeId(draft.serviceTypeId); setPayrollWindowId(draft.payrollWindowId); setBillingTypeId(draft.billingTypeId);
    setGstOption(draft.gstOption); setResources(draft.resources.map(cloneContractResource));
  }, []);
  const meaningfulDraft = useCallback((draft: typeof draftValue) => Boolean(draft.unitId || draft.startDate || draft.resources.length), []);
  const draft = useGuidedFormDraft({ open, storageKey: editing ? null : "rg-wizard-draft-contract", value: draftValue, onRestore: restoreDraft, isMeaningful: meaningfulDraft });
  const saveContract = async () => {
    if (!unitId) { toast.error("Select a client"); setStepKey("client"); return; }
    // Read date controls directly at submit time as well as from React state.
    // Native date pickers can retain a just-selected value until blur; relying
    // only on the preceding change event can otherwise submit the old date.
    const submittedStartDate = startDateInputRef.current?.value ?? startDate;
    const submittedEndDate = endDateInputRef.current?.value ?? endDate;
    // One date pair (owner 15-Dec): expiry/renewal = the agreement/contract end date, never a separate date.
    const submittedExpiryDate = submittedEndDate || "";
    const payload = applyApprovalPickerToPayload({
      contractCode, prospectCode, recordType: editing?.recordType ?? "prospect", unitId,
      startDate: submittedStartDate, endDate: submittedEndDate,
      expiryDate: submittedExpiryDate, originalStartDate: originalStartDate || submittedStartDate, renewalCount, description,
      serviceTypeId: serviceTypeId || null, payrollWindowId: payrollWindowId || null,
      billingTypeId: billingTypeId || null, invoiceEdMode, invoiceEdUnit, invoiceWholeEdDayRate, invoiceMainFillsPosts, invoiceMainFillsFrom: invoiceMainFillsFrom || null, salaryGuardCountFrom: salaryGuardCountFrom || null, salaryGuardSecondDuty, salaryDutyLimit, invoiceDutyLimit, experienceRates, experienceMonths: Number(experienceMonths) > 0 ? Number(experienceMonths) : 12, salaryFillFromBilling, invoiceHourlyEdAsDays, invoicePerDutyLabel, invoiceDoubleShift2x, invoiceDoubleShiftFrom: invoiceDoubleShiftFrom || null, invoiceDoubleShiftUntil: invoiceDoubleShiftUntil || null, gstOption, woAsPresent, status: editing?.status ?? "inactive",
      approvalStatus: editing?.approvalStatus ?? "pending", prospectStage: editing?.prospectStage ?? "new",
      rejectionReason: editing?.rejectionReason ?? "", createdBy: editing?.createdBy ?? null,
      promotedAt: editing?.promotedAt ?? null,
    }, approvalValue, editing);
    // A formula naming a pay item the role doesn't have (e.g. `d_a` on a role
    // whose line is "DA") silently counts it as ₹0 in payroll — flag it.
    const formulaProblems: string[] = [];
    for (const r of resources) {
      const names = (r.components ?? []).map((c) => String(c.name ?? ""));
      for (const line of [...(r.components ?? []), ...(r.deductions ?? []), ...(r.employerContributions ?? [])]) {
        const lineNames = isBillingAddOn(line)
          ? [...names, ...(r.benefits ?? []).filter((b) => !isBillingAddOn(b)).map((b) => b.name), "Total CTC", "Billing Rate", "Reliever Charges"]
          : names;
        const missing = unknownFormulaVariables((line as { formulaExpression?: string | null }).formulaExpression, lineNames);
        if (missing.length) formulaProblems.push(`${String(line.name ?? "Line")}: ${missing.join(", ")}`);
      }
    }
    if (formulaProblems.length) {
      const goOn = await confirmAction({
        title: "Formula uses pay items this designation doesn't have",
        description: `These count as ₹0 in payroll: ${Array.from(new Set(formulaProblems)).slice(0, 6).join(" · ")}. Fix the formula, or save anyway if that is intended.`,
        confirmText: "Save anyway", cancelText: "Fix formula",
      });
      if (!goOn) return;
    }
    const ok = await confirmAction({
      title: editing ? "Confirm changes?" : "Create contract?",
      description: editing ? "Save contract changes? Updates will apply to payroll." : "This will create the contract and save all resource details.",
      confirmText: editing ? "Yes, Save Changes" : "Create Contract", cancelText: "Review Again",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const resourcesToSave = resources.map(cloneContractResource);
      const err = await onSubmit(payload, resourcesToSave);
      if (err) toast.error(err);
      else { setSavedResourcesSnapshot(serializeContractResources(resourcesToSave)); setHasStagedResourceChanges(false); draft.clear(); onOpenChange(false); }
    } finally { setSaving(false); }
  };

  const closeGuard = useGuidedFormCloseGuard(() => onOpenChange(false));
  return (
    <Dialog open={open} onOpenChange={closeGuard.onOpenChange}>
      <DialogContent data-workspace="" className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-card p-0 sm:rounded-2xl sm:border">
        <DialogHeader className="sr-only">
          <div className="flex items-start justify-between gap-3">
            <div>
              <DialogTitle>{editing ? "Edit Contract" : "Create Contract"}</DialogTitle>
              <DialogDescription>
                Capture client information, payroll, billing and GST settings.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>


        <GuidedForm closeGuardRef={closeGuard.ref} title={editing ? "Edit contract" : "New contract"} steps={steps} stepKey={stepKey} onStepChange={requestStep} isStepComplete={isStepComplete} onCancel={() => onOpenChange(false)} onSaveDraft={editing ? undefined : () => { draft.save(); toast.success("Draft saved"); }} onSubmit={() => void saveContract()} saving={saving} submitLabel={editing ? "Save changes" : "Create contract"} submitConfirms>
        {draft.hasDraft && !editing && stepKey === "client" && <div className="mb-4 flex items-center justify-between rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm"><span className="text-muted-foreground">Saved draft available</span><Button size="sm" variant="outline" onClick={draft.restore}>Restore</Button></div>}
        <div className="modern-business-form space-y-5">
          <div className={stepKey === "client" ? "space-y-5" : "hidden"}>
          {/* Client Information */}
          <Section title="Client Information">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Contract ID">
                <Input
                  value={editing && editing.recordType === "client" ? contractCode : prospectCode}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (editing && editing.recordType === "client") setContractCode(v);
                    else setProspectCode(v);
                  }}
                  className="font-mono"
                />
              </Field>
              <Field label="Unit ID *">
                <Popover open={unitPickerOpen} onOpenChange={setUnitPickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      role="combobox"
                      className="h-10 w-full justify-between rounded-lg font-normal"
                    >
                      {selectedUnit ? (
                        <span className="truncate font-mono text-xs">
                          {selectedUnit.code}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Search unit ID…</span>
                      )}
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                      <Command shouldFilter={false}>
                      <CommandInput
                        autoFocus
                        placeholder="Search by unit ID or name…"
                        value={unitQuery}
                        onValueChange={setUnitQuery}
                      />
                      <CommandList className="max-h-64 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
                        <CommandEmpty>No units found.</CommandEmpty>
                        <CommandGroup>
                          {filteredUnits.map((u) => {
                            const org = u.customerId ? customerById.get(u.customerId) : null;
                            return (
                              <CommandItem
                                key={u.id}
                                value={`${u.code} ${u.name} ${org?.name ?? ""} ${u.id}`}
                                onSelect={() => {
                                  setUnitId(u.id);
                                  setUnitQuery("");
                                  setUnitPickerOpen(false);
                                }}
                              >
                                <Check
                                  className={cn(
                                    "mr-2 h-4 w-4",
                                    unitId === u.id ? "opacity-100" : "opacity-0",
                                  )}
                                />
                                <div className="flex flex-col">
                                  <span className="font-mono text-xs font-semibold text-accent">
                                    {u.code}
                                  </span>
                                  <span className="text-sm">{u.name}</span>
                                  {org && (
                                    <span className="text-xs text-muted-foreground">
                                      {org.name}
                                    </span>
                                  )}
                                </div>
                              </CommandItem>
                            );
                          })}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <button type="button" onClick={() => setQuickUnitOpen(true)} className="mt-1.5 text-xs font-medium text-primary hover:underline">+ New organization / unit</button>
                <OrgUnitQuickCreateDialog open={quickUnitOpen} onOpenChange={setQuickUnitOpen} onDone={(r) => setUnitId(r.unitId)} />
              </Field>
              <Field label="Unit Name">
                <Input value={selectedUnit?.name ?? ""} readOnly placeholder="Auto-filled" />
              </Field>
              <Field label="Organization Name">
                <Input value={selectedOrg?.name ?? ""} readOnly placeholder="Auto-filled" />
              </Field>
            </div>
          </Section>

          {/* Contract Copy: the rate card / signed copy this contract was reviewed against */}
          {editing?.id ? (
            <Section title="Contract Copy">
              <ContractCopySection contractId={editing.id} />
            </Section>
          ) : null}
          {editing?.id ? (
            <Section title="Signed Agreement">
              <ContractCopySection contractId={editing.id} kind="agreement" />
            </Section>
          ) : null}
          {editing?.id && unitId ? (
            <Section title="Agreement Details (inception, agreement period, remarks)">
              <ClientAgreementDetails unitId={unitId} />
            </Section>
          ) : null}

          {/* Approval Audit Trail */}
          {editing && audit?.row ? (
            <Section title="Approval Audit Trail">
              {(() => {
                const r = audit.row as Record<string, unknown>;
                const status = String(r.approval_status ?? "pending");
                const approvedAt = r.approved_at as string | null;
                const rejectedAt = r.rejected_at as string | null;
                const signedAt = r.signed_at as string | null;
                const reason = String(r.rejection_reason ?? "");
                
                const fmt = (iso: string | null) =>
                  iso ? new Date(iso).toLocaleString() : "—";
                return (
                  <div className="space-y-4">
                    {status === "approved" && (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-muted-foreground">
                            Approved By
                          </div>
                          <div className="text-sm font-medium">
                            {audit.approver?.full_name ?? "—"}
                            {audit.approver?.role_key ? (
                              <span className="ml-2 text-xs text-muted-foreground">
                                ({audit.approver.role_key})
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-muted-foreground">
                            Approved At
                          </div>
                          <div className="text-sm">{fmt(approvedAt ?? signedAt)}</div>
                        </div>
                      </div>
                    )}
                    {status === "rejected" && (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-muted-foreground">
                            Rejected By
                          </div>
                          <div className="text-sm font-medium">
                            {audit.rejecter?.full_name ?? "—"}
                            {audit.rejecter?.role_key ? (
                              <span className="ml-2 text-xs text-muted-foreground">
                                ({audit.rejecter.role_key})
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-muted-foreground">
                            Rejected At
                          </div>
                          <div className="text-sm">{fmt(rejectedAt)}</div>
                        </div>
                        {reason && (
                          <div className="sm:col-span-2 space-y-1">
                            <div className="text-xs font-semibold text-muted-foreground">
                              Reason
                            </div>
                            <div className="rounded-md border bg-muted/30 p-2 text-sm">
                              {reason}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {status === "pending" && (
                      <div className="text-sm italic text-muted-foreground">
                        Awaiting approval.
                      </div>
                    )}

                  </div>
                );
              })()}
            </Section>
          ) : null}


          {/* General Information */}
          <Section title="General Information">
            <div className="grid gap-4 sm:grid-cols-2">
              {editing ? (
                <Field label="Approval">
                  <Select
                    value={approvalValue ?? undefined}
                    onValueChange={(v) => setApprovalValue(v as Exclude<ApprovalPickerValue, null>)}
                    disabled={!canManageApproval}
                  >
                    <SelectTrigger className="h-10 rounded-lg">
                      <SelectValue placeholder="Pending" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="approved">Approved</SelectItem>
                      <SelectItem value="rejected">Rejected</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Agreement start and end = contract start and end — one pair of dates. Set them here; the client
                agreement, renewals and expiry alerts all follow them.
              </p>
              <Field label="Agreement / contract start">
                <Input
                  ref={startDateInputRef}
                  type="date"
                  value={startDate}
                  onInput={(e) => {
                    datesTouchedRef.current = true;
                    setStartDate(e.currentTarget.value);
                  }}
                  onChange={(e) => {
                    datesTouchedRef.current = true;
                    setStartDate(e.target.value);
                    expiryManuallySetRef.current = false;
                  }}
                />
                {originalStartDate && originalStartDate !== startDate ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Client onboarded on{" "}
                    <span className="font-medium text-foreground">{originalStartDate}</span>{" "}
                    (preserved across renewals).
                  </p>
                ) : null}
              </Field>
              <Field label="Agreement / contract end">
                <Input
                  ref={endDateInputRef}
                  type="date"
                  value={endDate}
                  onInput={(e) => {
                    datesTouchedRef.current = true;
                    setEndDate(e.currentTarget.value);
                  }}
                  onChange={(e) => {
                    datesTouchedRef.current = true;
                    setEndDate(e.target.value);
                  }}
                />
              </Field>
              <Field label="Agreement renewal / expiry date" className="hidden sm:col-span-2">
                <Input
                  ref={expiryDateInputRef}
                  type="date"
                  value={expiryDate}
                  onInput={(e) => {
                    setExpiryDate(e.currentTarget.value);
                    expiryManuallySetRef.current = true;
                  }}
                  onChange={(e) => {
                    setExpiryDate(e.target.value);
                    expiryManuallySetRef.current = true;
                  }}
                />


                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>Auto-set to 6 months after start. Renewal happens every 6 months.</span>
                  {totalRenewalCheckpoints > 0 ? (
                    <span className="font-medium text-foreground">
                      Checkpoint {currentCheckpoint} of {totalRenewalCheckpoints}
                    </span>
                  ) : null}
                </div>
              </Field>

              <Field label="Service Type">
                <Select
                  value={serviceTypeId || "none"}
                  onValueChange={(v) => setServiceTypeId(v === "none" ? "" : v)}
                >
                  <SelectTrigger className="h-10 rounded-lg">
                    <SelectValue placeholder="Select service type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— None —</SelectItem>
                    {serviceTypes.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </Section>
          </div>


          {/* Payroll Information */}
          <div className={stepKey === "payroll" ? "block" : "hidden"}>
          <Section title="Payroll Information">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Payroll Window">
                <Select
                  value={payrollWindowId || "none"}
                  onValueChange={(v) => setPayrollWindowId(v === "none" ? "" : v)}
                >
                  <SelectTrigger className="h-10 rounded-lg">
                    <SelectValue placeholder="Select window" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— None —</SelectItem>
                    {payrollWindows.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.label} ({w.windowStartDay}–{w.windowEndDay})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Pay Date (auto)">
                <Input value={payDate} readOnly />
              </Field>
              <Field label="Billing Dates (auto)">
                <Input value={billingDates} readOnly />
              </Field>
              <div className="sm:col-span-3">
                <Field label="Billing Type">
                  <Select
                    value={billingTypeId || "none"}
                    onValueChange={(v) => setBillingTypeId(v === "none" ? "" : v)}
                  >
                    <SelectTrigger className="h-10 rounded-lg">
                      <SelectValue placeholder="Select billing type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">— None —</SelectItem>
                      {billingTypes.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {standardPayItemName(b.name)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Field label="Extra Duty on invoice">
                  <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Extra Duty on invoice">
                    {INVOICE_ED_MODES.map((m) => {
                      const on = invoiceEdMode === m.value;
                      return (
                        <button
                          key={m.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          data-panel
                          onClick={() => setInvoiceEdMode(m.value)}
                          className={cn(
                            "rounded-lg border px-3 py-2 text-left transition-colors",
                            on ? "border-primary/50 bg-primary/10" : "border-border bg-card hover:bg-muted/50",
                          )}
                        >
                          <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                            {on ? <Check className="h-3.5 w-3.5 text-primary" /> : <span className="h-3.5 w-3.5" />}
                            {m.label}
                          </span>
                          <span className="mt-0.5 block pl-5 text-[11px] text-muted-foreground">{m.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </Field>
              </div>
              {true ? (
                <div className="sm:col-span-3">
                  <Field label="Invoice rates shown as">
                    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Invoice rates shown as">
                      {INVOICE_ED_UNITS.map((u) => {
                        const on = invoiceEdUnit === u.value;
                        return (
                          <button
                            key={u.value}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            data-panel
                            onClick={() => setInvoiceEdUnit(u.value)}
                            className={cn(
                              "rounded-lg border px-3 py-2 text-left transition-colors",
                              on ? "border-primary/50 bg-primary/10" : "border-border bg-card hover:bg-muted/50",
                            )}
                          >
                            <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
                              {on ? <Check className="h-3.5 w-3.5 text-primary" /> : <span className="h-3.5 w-3.5" />}
                              {u.label}
                            </span>
                            <span className="mt-0.5 block pl-5 text-[11px] text-muted-foreground">
                              {u.hint} · same amount either way
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {!invoiceEdUnit ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Not chosen: per day (hourly-billed contracts and designations with a custom per-hour ED rate show per hour). The invoice page has the same switch.
                      </p>
                    ) : null}
                  </Field>
                </div>
              ) : null}
              <div className="sm:col-span-3">
                <Field label="Invoice pricing rules (this contract only)">
                  <div className="grid gap-2">
                    {([
                      {
                        on: invoiceWholeEdDayRate, set: setInvoiceWholeEdDayRate,
                        label: "Bill every whole Extra Duty day at the day rate",
                        hint: "Cap/reliever-moved P, reliever duties and worked weekly offs bill as extra duties at the contract day rate; only part-day extra hours use the Extra Duty rate. Invoice only — payroll unchanged.",
                      },
                      {
                        on: invoiceHourlyEdAsDays, set: setInvoiceHourlyEdAsDays,
                        label: "Show a custom per-hour Extra Duty rate as days",
                        hint: "Designations with a custom per-hour ED rate print ED as days at (hourly rate × shift hours). Same amount.",
                      },
                      {
                        on: invoicePerDutyLabel, set: setInvoicePerDutyLabel,
                        label: "Print duty lines as \"@ Rs. <day rate> Per Duty\"",
                        hint: "Instead of the monthly rate in the line text. Display only.",
                      },
                    ] as const).map((opt) => (
                      <label key={opt.label} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm">
                        <input
                          type="checkbox"
                          checked={opt.on}
                          onChange={(e) => opt.set(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-accent"
                        />
                        <span>
                          <span className="text-xs font-semibold">{opt.label}</span>
                          <span className="block text-[11px] text-muted-foreground">{opt.hint}</span>
                        </span>
                      </label>
                    ))}
                    <div className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={invoiceDoubleShift2x}
                          onChange={(e) => setInvoiceDoubleShift2x(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-accent"
                        />
                        <span>
                          <span className="text-xs font-semibold">Bill double shifts at 2x</span>
                          <span className="block text-[11px] text-muted-foreground">
                            A whole extra shift worked on a Present day bills as its hours at 2x the contract hourly rate (line "Double shift (OT HRS*2x)") instead of one more duty. Holiday, weekly-off and reliever Extra Duty are unchanged. Invoice only — payroll unchanged.
                          </span>
                        </span>
                      </label>
                      {invoiceDoubleShift2x ? (
                        <div className="mt-2 grid gap-2 pl-6 sm:grid-cols-2">
                          <label className="text-[11px] text-muted-foreground">
                            For attendance periods ending from
                            <input type="date" value={invoiceDoubleShiftFrom} onChange={(e) => setInvoiceDoubleShiftFrom(e.target.value)} className="mt-1 block w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground" />
                          </label>
                          <label className="text-[11px] text-muted-foreground">
                            Until (blank = every month automatically)
                            <input type="date" value={invoiceDoubleShiftUntil} onChange={(e) => setInvoiceDoubleShiftUntil(e.target.value)} className="mt-1 block w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground" />
                          </label>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Field label="Salary picks up what billing has">
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm">
                    <input type="checkbox" checked={salaryFillFromBilling} onChange={(e) => setSalaryFillFromBilling(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
                    <span>
                      <span className="text-xs font-semibold">Add billing items missing from the salary to salary employer contributions</span>
                      <span className="block text-[11px] text-muted-foreground">
                        Every time a designation or rate is saved: a billing earning or contribution that is neither in the salary gross nor in its contributions (matched by item — bonus, gratuity, leave, uniform…, not exact name) is added to the salary's employer contributions with its formula. Reliever and management fee stay billing-only; ER ESIC / EPF are added only where the salary deducts the employee's share. On for every client by default.
                      </span>
                    </span>
                  </label>
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Field label="Rates by experience (Regular / Increment)">
                  <div className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
                    <label className="flex cursor-pointer items-start gap-2">
                      <input type="checkbox" checked={experienceRates} onChange={(e) => setExperienceRates(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
                      <span>
                        <span className="text-xs font-semibold">Pay and bill by the employee's experience</span>
                        <span className="block text-[11px] text-muted-foreground">
                          Each post gets two designations: mark one "Regular" and one "Increment" in its editor (Rate by experience) and pair them. Attendance then moves automatically to the right designation for every day, from the employee's joining date — payroll, invoice and reports follow. Off = every designation is paid as entered.
                        </span>
                      </span>
                    </label>
                    {experienceRates ? (
                      <label className="mt-2 flex items-center gap-2 pl-6 text-[11px] text-muted-foreground">
                        Regular up to
                        <input type="number" min={1} max={600} value={experienceMonths} onChange={(e) => setExperienceMonths(e.target.value)} className="w-16 rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground" />
                        months of service (including the anniversary day); Increment after that.
                      </label>
                    ) : null}
                  </div>
                </Field>
              </div>
            </div>
          </Section>
          </div>

          {/* How duties are counted */}
          <div className={stepKey === "duties" ? "block" : "hidden"}>
          <Section title="How duties are counted">
            <DutyCountSection
              value={{ invoiceFills: invoiceMainFillsPosts, invoiceFrom: invoiceMainFillsFrom, guardFrom: salaryGuardCountFrom, secondDuty: salaryGuardSecondDuty, guardLimit: salaryDutyLimit, invoiceLimit: invoiceDutyLimit, woAsPresent }}
              onChange={(p) => {
                if (p.invoiceFills !== undefined) setInvoiceMainFillsPosts(p.invoiceFills);
                if (p.invoiceFrom !== undefined) setInvoiceMainFillsFrom(p.invoiceFrom);
                if (p.guardFrom !== undefined) setSalaryGuardCountFrom(p.guardFrom);
                if (p.guardLimit !== undefined) setSalaryDutyLimit(p.guardLimit);
                if (p.invoiceLimit !== undefined) setInvoiceDutyLimit(p.invoiceLimit);
                if (p.secondDuty !== undefined) setSalaryGuardSecondDuty(p.secondDuty);
                if (p.woAsPresent !== undefined) setWoAsPresent(p.woAsPresent);
              }}
              roles={dutyCountRoles}
              periodStart={dutyPeriod.start}
              monthDays={dutyPeriod.dates.length}
            />
          </Section>
          </div>

          {/* GST */}
          <div className={stepKey === "gst" ? "block" : "hidden"}>
          <Section title="GST">
            {selectedUnit ? (
              <div className="mb-4 grid gap-3 rounded-lg border border-border/60 bg-muted/30 p-3 text-sm sm:grid-cols-3">
                <div>
                  <div className="text-xs text-muted-foreground">PAN</div>
                  <div className="font-medium">{selectedUnit.panNumber || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">GST type</div>
                  <div className="font-medium">
                    {selectedUnit.gstPayable ? (selectedUnit.gstType || "—") : "Not payable"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">GST number</div>
                  <div className="font-medium">
                    {selectedUnit.gstPayable ? (selectedUnit.gstNumber || "—") : "—"}
                  </div>
                </div>
                <div className="sm:col-span-3 text-[11px] text-muted-foreground">
                  Manage these in Clients.
                </div>
              </div>
            ) : (
              <div className="mb-4 text-sm italic text-muted-foreground">
                Select a unit to view its GST information.
              </div>
            )}
            <div className="mb-4 flex items-center justify-between gap-4 border-b border-border pb-4">
              <Label htmlFor="contract-gst-enabled">Include GST in invoices</Label>
              <Switch
                id="contract-gst-enabled"
                checked={gstOption !== "none"}
                onCheckedChange={(enabled) => setGstOption(enabled ? "csgst" : "none")}
              />
            </div>
            {gstOption !== "none" && <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  { value: "csgst", label: "By state", hint: "CGST + SGST where Radiant is GST-registered in the client's state, IGST elsewhere." },
                  { value: "igst_always", label: "Always IGST", hint: "Invoiced from Radiant's main (default) GST number with IGST, whatever the client's state." },
                ] as { value: GstOption; label: string; hint: string }[]
              ).map((opt) => (
                <label
                  key={opt.value}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors",
                    (gstOption === "igst_always") === (opt.value === "igst_always")
                      ? "border-accent bg-accent/10 text-foreground"
                      : "border-border bg-card hover:bg-secondary/40",
                  )}
                >
                  <input
                    type="radio"
                    name="gst-option"
                    value={opt.value}
                    checked={(gstOption === "igst_always") === (opt.value === "igst_always")}
                    onChange={() => setGstOption(opt.value)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span>
                    <span className="block font-medium">{opt.label}</span>
                    <span className="block text-[11px] text-muted-foreground">{opt.hint}</span>
                  </span>
                </label>
              ))}
            </div>}
          </Section>
          </div>

          {/* Resources */}
          <div className={stepKey === "resources" ? "block" : "hidden"}>
          <ResourcesSection
            resources={resources}
            payrollWindow={selectedWindow}
            contractStartDate={startDate}
            contractEndDate={endDate}
            onAdd={() =>
              setResourceDialog({ open: true, index: null, initial: null })
            }
            onEdit={(idx) =>
              setResourceDialog({
                open: true,
                index: idx,
                initial: cloneContractResource(resources[idx]),
              })
            }
            onCopy={(idx) =>
              setResourceDialog({
                open: true,
                index: null,
                initial: { ...cloneContractResource(resources[idx]), id: undefined },
              })
            }
            onDelete={(idx) => {
              setResources((prev) => prev.filter((_, i) => i !== idx));
              setHasStagedResourceChanges(true);
            }}
            approvedEdit={approvedEdit}
            onPresentRateChanged={(resourceId) => {
              // Re-read the saved lines through the same query the editor opened with.
              // With nothing else staged, the hydrate effect swaps them in (and the
              // editor stays "unchanged"); with other edits staged, only this line is
              // replaced so those edits survive and Save can't write the old rate back.
              void (async () => {
                const key = ["admin", "contract-resources", editing?.id ?? "none"];
                await qc.invalidateQueries({ queryKey: key, exact: true });
                if (resourcesSnapshot === savedResourcesSnapshot) return;
                const fresh = (qc.getQueryData(key) as ContractResource[] | undefined)?.find((x) => x.id === resourceId);
                if (fresh) setResources((prev) => prev.map((x) => (x.id === resourceId ? cloneContractResource(fresh) : x)));
              })();
            }}
          />
          </div>
          <div className={stepKey === "review" ? "space-y-5" : "hidden"}>
            <Section title="Review">
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Client</dt><dd className="mt-1 font-medium">{selectedUnit?.name || "Not selected"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Organization</dt><dd className="mt-1 font-medium">{selectedOrg?.name || "Not selected"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Period</dt><dd className="mt-1 font-medium">{startDate || "—"} to {endDate || "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Resources</dt><dd className="mt-1 font-medium">{resources.length}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Payroll</dt><dd className="mt-1 font-medium">{selectedWindow?.label || "Not selected"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">GST</dt><dd className="mt-1 font-medium">{gstOptionLabel(gstOption)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Invoice: deployment first, rest OT</dt><dd className="mt-1 font-medium">{invoiceMainFillsPosts ? (invoiceMainFillsFrom ? `Yes, ${dutyLimitLabel(invoiceDutyLimit).toLowerCase()} per person, from ${invoiceMainFillsFrom}` : "Yes (5th Sunday days choice)") : "No"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Guard's duties counted at all sites</dt><dd className="mt-1 font-medium">{salaryGuardCountFrom ? `Yes, ${dutyLimitLabel(salaryDutyLimit).toLowerCase()} per guard, from ${salaryGuardCountFrom}` : "No"}</dd></div>
              </dl>
            </Section>
          </div>
        </div>
        </GuidedForm>

        <ResourceFormDialog
          open={resourceDialog.open}
          initial={resourceDialog.initial}
          onOpenChange={(o) =>
            setResourceDialog((s) => ({ ...s, open: o }))
          }
          onSubmit={(r) => {
            const stagedResource = cloneContractResource(r);
            const nextResources =
              resourceDialog.index !== null
                ? resources.map((x, i) => (i === resourceDialog.index ? stagedResource : x))
                : [...resources, stagedResource];
            setResources(nextResources);
            setHasStagedResourceChanges(true);
            setResourceDialog({ open: false, index: null, initial: null });
            toast.message("Resource staged — click Save Changes to confirm");
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-secondary/30 p-4">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        {title}
      </h3>
      {children}
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label className="text-xs font-semibold text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

const DECIMAL_INPUT_REGEX = /^\d*\.?\d*$/;

function RoundOffToggle({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      aria-label={`Round off ${label}`}
      title={on ? "Rounded to nearest rupee — click for exact amount" : "Exact amount — click to round off"}
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-[10px] font-semibold transition-colors",
        on ? "border-primary/40 bg-primary/15 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      {on ? "Rounded" : "Round off"}
    </button>
  );
}

function DecimalAmountInput({
  value,
  onValueChange,
  className,
}: {
  value: number;
  onValueChange: (amount: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value === 0 ? "" : String(value));
  const editingRef = useRef(false);

  useEffect(() => {
    if (!editingRef.current) {
      setDraft(value === 0 ? "" : String(value));
    }
  }, [value]);

  return (
    <Input
      type="text"
      inputMode="decimal"
      placeholder="0.00"
      className={className}
      value={draft}
      onChange={(e) => {
        const next = e.target.value.trim();
        if (!DECIMAL_INPUT_REGEX.test(next)) return;
        setDraft(next);
        if (next === "" || next === ".") {
          onValueChange(0);
          return;
        }
        const parsed = Number.parseFloat(next);
        if (Number.isFinite(parsed)) {
          onValueChange(parsed);
        }
      }}
      onFocus={(e) => {
        editingRef.current = true;
        e.target.select();
      }}
      onBlur={() => {
        editingRef.current = false;
        const next = draft.trim();
        if (next === "" || next === ".") {
          setDraft("");
          onValueChange(0);
          return;
        }
        const parsed = Number.parseFloat(next);
        if (!Number.isFinite(parsed)) {
          setDraft(value === 0 ? "" : String(value));
          return;
        }
        onValueChange(parsed);
        setDraft(parsed === 0 ? "" : String(parsed));
      }}
    />
  );
}

function ResourcesSection({
  resources,
  payrollWindow,
  contractStartDate,
  contractEndDate,
  onAdd,
  onEdit,
  onCopy,
  onDelete,
  onPresentRateChanged,
  approvedEdit = false,
}: {
  /** Leadership allowed this person to edit this contract (contract_edit_access, 7 days): roles open without the module right. */
  approvedEdit?: boolean;
  resources: ContractResource[];
  payrollWindow?: PayrollWindow;
  contractStartDate: string;
  contractEndDate: string;
  onAdd: () => void;
  onEdit: (idx: number) => void;
  onCopy: (idx: number) => void;
  onDelete: (idx: number) => void;
  /** A rate revision changed the saved line (approval promotes it): reload it so a later Save can't write the old rate back. */
  onPresentRateChanged?: (resourceId: string) => void;
}) {
  const [viewIdx, setViewIdx] = useState<number | null>(null);
  const { canSub: canSubPerm, isSuperAdmin: isSuperPerm, canExplicit } = useCurrentPermissions();
  const canExportRates = canExplicit("contracts", "rate_export");
  const canManageResources = approvedEdit || isSuperPerm || canSubPerm("contracts", "resources", "edit");
  // Deleting saved resources is off unless Access Control explicitly grants it.
  const canDeleteSavedResources = canExplicit("contracts", "delete_resources");
  const designations = useDesignations();
  const billingDayBases = useBillingDayBases();
  const payrollDayBases = usePayrollDayBases();
  const serviceTypes = useServiceTypes();
  const rolesList = useRolesList();
  const dById = useMemo(
    () => new Map(designations.map((d) => [d.id, d])),
    [designations],
  );
  const sById = useMemo(
    () => new Map(serviceTypes.map((s) => [s.id, s])),
    [serviceTypes],
  );
  const roleByKey = useMemo(
    () => new Map(rolesList.map((r) => [r.key, r])),
    [rolesList],
  );
  const { data: editsRates = false } = useQuery({
    queryKey: ["can-edit-contract-rates"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.rpc("current_user_can_edit_contract_rates" as never);
      return data === true;
    },
  });
  const { data: editsExisting = false } = useQuery({
    queryKey: ["can-edit-existing-contract-rates"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.rpc("current_user_can_edit_existing_contract_rates" as never);
      return data === true;
    },
  });

  // The database checks the same approval on every save (current_user_has_contract_edit_grant).
  const canEditRates = editsRates || approvedEdit;
  const canEditExisting = editsExisting || approvedEdit;

  /** Invoice-aligned monthly billing and contractual daily divisors. */
  const dayRates = useMemo(
    () =>
      resources.map((r) => {
        const monthly = contractMonthlyBilling(r);
        const bb = r.billingDayBaseId
          ? billingDayBases.find((b) => b.id === r.billingDayBaseId)
          : undefined;
        return {
          label: dById.get(r.designationId)?.name ?? "Resource",
          shiftHours: r.shiftHours,
          monthly,
          billingDayBase: bb,
          payrollDayBase: payrollDayBases.find((b) => b.id === r.payrollDayBaseId),
        };
      }),
    [resources, dById, billingDayBases, payrollDayBases],
  );

  const currentPayrollPeriod = useMemo(() => {
    const now = new Date();
    return payrollPeriodForMonth(
      now.getFullYear(),
      now.getMonth(),
      payrollWindow
        ? {
            windowStartDay: payrollWindow.windowStartDay,
            windowEndDay: payrollWindow.windowEndDay,
          }
        : null,
      now,
    );
  }, [payrollWindow]);
  const currentPayrollPeriodDays = currentPayrollPeriod.totalDays;
  const billingRateScenarios = useMemo(() => {
    const scenarios = [
      { calendarDays: 31 },
      { calendarDays: 30 },
      { calendarDays: 29 },
      { calendarDays: 28 },
    ];
    return scenarios.sort((a, b) => {
      if (a.calendarDays === currentPayrollPeriodDays) return -1;
      if (b.calendarDays === currentPayrollPeriodDays) return 1;
      return b.calendarDays - a.calendarDays;
    });
  }, [currentPayrollPeriodDays]);
  const fmtRate = (n: number) =>
    `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  /** Present rate structure of every resource, side by side (one column per resource). */
  function exportRateStructure() {
    const cols = resources.map((r, i) => ({ key: `r${i}`, header: `${dById.get(r.designationId)?.name ?? "Resource"}${r.shiftHours ? ` (${r.shiftHours}h)` : ""}` }));
    const rows: Record<string, string | number>[] = [];
    const add = (section: string, pick: (r: ContractResource) => { name: string; amount?: unknown }[]) => {
      const names: string[] = [];
      resources.forEach((r) => mergePayItems(pick(r)).forEach((c) => { if (!names.includes(c.name)) names.push(c.name); }));
      const totals: Record<string, number> = {};
      for (const n of names) {
        const row: Record<string, string | number> = { section, item: n };
        resources.forEach((r, i) => {
          const hit = mergePayItems(pick(r)).find((c) => payItemKey(c.name) === payItemKey(n));
          const v = hit ? Number(hit.amount) || 0 : 0;
          row[`r${i}`] = hit ? v : "—";
          totals[`r${i}`] = (totals[`r${i}`] ?? 0) + v;
        });
        rows.push(row);
      }
      rows.push({ section, item: `Total ${section.toLowerCase()}`, ...totals });
    };
    rows.push({ section: "", item: "Quantity", ...Object.fromEntries(resources.map((r, i) => [`r${i}`, r.quantity])) });
    add("Wages", (r) => r.components);
    add("Deductions", (r) => r.deductions ?? []);
    add("Employer cost", (r) => r.employerContributions ?? []);
    rows.push({ section: "", item: "Monthly billing", ...Object.fromEntries(dayRates.map((d, i) => [`r${i}`, Number(d.monthly.toFixed(2))])) });
    openExport({
      filename: `contract-rate-structure-${csvDate(new Date())}`,
      rows,
      columns: [{ key: "section", header: "Section" }, { key: "item", header: "Item" }, ...cols],
      labels: {
        xlsx: { title: "Download Excel", desc: "Present rate structure as a spreadsheet" },
        pdf: { title: "Download PDF", desc: "Present rate structure as a printable document" },
      },
    });
  }

  return (
    <Section title="Resources">
      {canExportRates && resources.some((r) => r.id) ? (
        <div className="mb-2 flex justify-end">
          <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={exportRateStructure}>
            <Download className="mr-1 h-3.5 w-3.5" /> Export rate structure
          </Button>
        </div>
      ) : null}
      {resources.length === 0 ? (
        <button
          type="button"
          onClick={onAdd}
          disabled={!canManageResources}
          className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border bg-card px-4 py-8 text-sm text-muted-foreground transition-colors hover:border-accent hover:bg-accent/5 hover:text-foreground"
        >
          <Users className="h-6 w-6 opacity-60" />
          <span className="font-medium">No resources mapped to the contract.</span>
          <span className="text-xs">Add resources</span>
        </button>
      ) : (
        <div className="space-y-3">
          <div className="rounded-lg border border-accent/30 bg-accent/5 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Billing rate per day
            </div>
            <div className="mt-2 space-y-3">
              {dayRates.map((d, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex min-w-0 items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-medium text-foreground">
                    {d.label}
                      <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                        {d.shiftHours}h
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      Monthly {fmtRate(d.monthly)}
                    </span>
                  </div>
                  {d.billingDayBase?.method === "fixed_days" && (d.billingDayBase.fixedDays ?? 0) > 0 ? (
                    <div className="rounded-md border border-accent bg-accent/10 px-2 py-1.5">
                      <div className="flex items-center justify-between gap-1 text-[10px] text-muted-foreground">
                        <span>{currentPayrollPeriodDays}-day payroll period</span>
                        <span className="font-medium text-accent">Current</span>
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-foreground">
                        {fmtRate(contractDailyBilling(d.monthly, d, periodDateList(currentPayrollPeriod.start, currentPayrollPeriod.end)).perDay)}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        ÷ {`${d.billingDayBase.fixedDays} billing days`}
                      </div>
                    </div>
                  ) : (
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {billingRateScenarios.map((scenario) => {
                      const isCurrent = scenario.calendarDays === currentPayrollPeriodDays;
                      const dates = periodDateList(currentPayrollPeriod.start, currentPayrollPeriod.end);
                      // Preserve the real weekdays for the current payroll window.
                      const start = new Date(`${currentPayrollPeriod.start}T12:00:00`);
                      while (dates.length < scenario.calendarDays) {
                        const next = new Date(start);
                        next.setDate(start.getDate() + dates.length);
                        dates.push(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`);
                      }
                      const rate = contractDailyBilling(d.monthly, d, dates.slice(0, scenario.calendarDays));
                      return (
                        <div
                          key={scenario.calendarDays}
                          className={cn(
                            "rounded-md border px-2 py-1.5",
                            isCurrent
                              ? "border-accent bg-accent/10"
                              : "border-border bg-background/60",
                          )}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] text-muted-foreground">
                            <span>{scenario.calendarDays}-day payroll period</span>
                            {isCurrent ? <span className="font-medium text-accent">Current</span> : null}
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-foreground">
                            {fmtRate(rate.perDay)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            ÷ {rate.billingDays} billing days
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div className="overflow-hidden rounded-xl border border-border bg-card" data-resource-list>
            <div className="hidden grid-cols-[minmax(0,2.4fr)_4rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_9.5rem] items-center gap-3 border-b border-border bg-secondary/40 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground md:grid">
              <span>Designation</span>
              <span className="text-right">Qty</span>
              <span className="text-right">Gross</span>
              <span>Salary</span>
              <span className="text-right">Billing / month</span>
              <span className="text-right">Actions</span>
            </div>
            {resources.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-muted-foreground">No designations yet — add the first one.</div>
            ) : null}
          {resources.map((r, idx) => {
            const dn = dById.get(r.designationId);
            const sn = sById.get(r.serviceTypeId);
            const rn = r.roleKey ? roleByKey.get(r.roleKey) : null;
            const gross = (r.components ?? []).reduce((t, c) => t + (Number(c.amount) || 0), 0);
            const openRole = () => (r.id ? setViewIdx(idx) : onEdit(idx));
            return (
              <div key={idx} className="border-b border-border last:border-b-0">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={openRole}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openRole(); } }}
                  className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 transition-colors hover:bg-muted/30 focus-visible:bg-muted/30 focus-visible:outline-none md:grid-cols-[minmax(0,2.4fr)_4rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_9.5rem]"
                  title={r.id ? "Open the designation" : "Edit this designation"}
                >
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-semibold text-foreground">{dn?.name ?? "—"}</span>
                      {dn?.code ? <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{dn.code}</span> : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="uppercase tracking-wider">{sn?.name ?? "—"}</span>
                      <span>· {r.shiftHours ?? 8}h</span>
                      {rn ? <span className="rounded-full bg-primary/10 px-1.5 py-px font-semibold text-primary">{rn.name}</span> : null}
                      {r.id
                        ? <span className="rounded-full bg-emerald-500/10 px-1.5 py-px font-semibold text-emerald-700 dark:text-emerald-400">Approved</span>
                        : <span className="rounded-full bg-amber-500/10 px-1.5 py-px font-semibold text-amber-700 dark:text-amber-300">Not saved</span>}
                      <span className="md:hidden">· Qty {r.quantity}</span>
                    </div>
                  </div>
                  <div className="hidden text-right tabular-nums md:block">{r.quantity}</div>
                  <div className="hidden text-right tabular-nums text-muted-foreground md:block">{fmtRate(gross)}</div>
                  <div className="hidden md:block">
                    {r.salaryStructure
                      ? <span className="rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">Salary structure</span>
                      : <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">No salary structure<WhyHint why={whyNoSalaryStructure} /></span>}
                  </div>
                  <div className="hidden text-right font-semibold tabular-nums text-foreground md:block">{fmtRate(dayRates[idx]?.monthly ?? 0)}</div>
                  <div className="flex flex-col items-end gap-1 md:block">
                    <span className="font-semibold tabular-nums text-foreground md:hidden">{fmtRate(dayRates[idx]?.monthly ?? 0)}</span>
                  <div className="flex shrink-0 items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      {r.id ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0"
                            onClick={() => setViewIdx(idx)}
                            aria-label="View rate"
                            title="View present rate (locked)"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {canEditExisting ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              onClick={() => onEdit(idx)}
                              aria-label="Edit existing rate"
                              title="Edit existing contract rate"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : (
                          <span
                            className="flex h-8 w-8 items-center justify-center text-muted-foreground"
                            title="Present rate is locked — use Copy as revised rate to change it"
                            aria-label="Present rate locked"
                          >
                            <Lock className="h-3.5 w-3.5" />
                          </span>
                          )}
                          {canDeleteSavedResources ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0 text-destructive hover:text-destructive"
                              onClick={async () => {
                                if (await confirmAction({ title: `Remove ${dn?.name ?? "this designation"}?`, description: "It is removed from this contract when you save the contract.", confirmText: "Remove", destructive: true })) onDelete(idx);
                              }}
                              aria-label="Delete resource"
                              title="Delete resource"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                        </>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 w-8 p-0"
                          onClick={() => onEdit(idx)}
                          aria-label="Edit"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canManageResources && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 w-8 p-0"
                        onClick={() => onCopy(idx)}
                        aria-label="Copy"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      )}
                      {!r.id && canManageResources && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                          onClick={() => onDelete(idx)}
                          aria-label="Remove"
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
  
                  </div>
                </div>
                {r.id ? (
                  <div className="border-t border-dashed border-border/60 bg-secondary/10 px-4 py-2">
                      <SelfSavingArea>
                      <ResourceRateRevisions
                        resource={r}
                        label={dn?.name ?? "Resource"}
                        canEdit={canEditRates}
                        approveViaWorkflow={approvedEdit && !editsRates}
                        canExportRates={canExportRates}
                        Editor={ResourceFormDialog}
                        contractStartDate={contractStartDate}
                        contractEndDate={contractEndDate}
                        onPresentChanged={() => onPresentRateChanged?.(String(r.id))}
                      />
                      </SelfSavingArea>
                  </div>
                ) : null}
              </div>
            );
          })}
          </div>
{canManageResources && (
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={onAdd}
          >
            <Plus className="mr-1.5 h-4 w-4" /> Add another resource
          </Button>
          )}
        </div>
      )}
      {viewIdx !== null && resources[viewIdx] && (
        <ResourceFormDialog
          open
          onOpenChange={(o) => {
            if (!o) setViewIdx(null);
          }}
          initial={resources[viewIdx]}
          onSubmit={() => setViewIdx(null)}
          readOnly
        />
      )}
    </Section>
  );
}

const round2Display = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function ContractOverrideBadge() {
  return (
    <span
      className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary"
      title="Edited on this contract — the master no longer changes this line"
    >
      Edited
    </span>
  );
}

function LineRuleActions({
  editing,
  onToggle,
  showReset,
  onReset,
  label,
}: {
  editing: boolean;
  onToggle: () => void;
  showReset: boolean;
  onReset: () => void;
  label: string;
}) {
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={editing ? "secondary" : "ghost"}
        className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
        onClick={onToggle}
        aria-label={`Edit ${label} rule`}
        title="Change amount, percentage or formula"
      >
        <Pencil className="h-3.5 w-3.5" />
      </Button>
      {showReset && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
          onClick={onReset}
          aria-label={`Reset ${label} to master`}
          title="Reset to the master rule"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>
      )}
    </>
  );
}

/** Edit a deduction / employer line's own rule: fixed amount, % of components, or formula. */
function LineRuleEditor({
  item,
  componentNames,
  onApply,
  onCancel,
  billingAddOn = false,
}: {
  item: BenefitItem;
  componentNames: string[];
  onApply: (next: BenefitItem) => void;
  onCancel: () => void;
  billingAddOn?: boolean;
}) {
  const config = parseFormulaConfig(item.formulaMode ?? null, item.formulaExpression ?? null);
  const percentagePreset = billingAddOn && config?.mode === "preset" &&
    config.preset.operator === "percent" &&
    (!config.preset.divisor || config.preset.divisor === "none") &&
    !config.preset.multipliers?.length && !config.preset.floorAmount &&
    config.preset.base.kind === "composite" &&
    config.preset.base.components.every((b) => b.operator === "+")
    ? config.preset : null;
  const initialExpr = (() => {
    if (!hasConfiguredFormula(item)) return "";
    const cfg = parseFormulaConfig(item.formulaMode ?? null, item.formulaExpression ?? null);
    if (cfg?.mode === "preset") return presetToExpression(cfg.preset);
    return String(item.formulaExpression ?? "");
  })();
  const [mode, setMode] = useState<LineRuleMode>(
    percentagePreset ? "percentage" : hasConfiguredFormula(item) ? "formula" : item.calcType === "percentage" ? "percentage" : "fixed",
  );
  const [amount, setAmount] = useState(String(round2Display(Number(item.amount) || 0)));
  const [pct, setPct] = useState(String(percentagePreset?.percent ?? item.percentage ?? 0));
  const [bases, setBases] = useState<string[]>(percentagePreset?.base.kind === "composite"
    ? percentagePreset.base.components.map((b) => b.name)
    : item.baseComponents.map((b) => b.label));
  const initialCap = percentagePreset?.capAmount && Number(percentagePreset.percent) > 0
    ? percentagePreset.capAmount * 100 / Number(percentagePreset.percent)
    : item.capAmount;
  const [cap, setCap] = useState(initialCap ? String(initialCap) : "");
  const [expr, setExpr] = useState(initialExpr);
  const availableNames = billingAddOn ? [...componentNames, "Total CTC", ...(isMgmtFeeLine(item) ? ["Billing Rate", "Reliever Charges"] : [])] : componentNames;
  const baseOptions = Array.from(new Set([...availableNames, "Gross", ...bases]));
  const vars = Array.from(
    new Set([...availableNames.map((n) => slugifyVar(n)).filter(Boolean), "gross", "earned_gross", "payable_days", "days_in_month", "ctc"]),
  );
  const unknown = mode === "formula" ? unknownFormulaVariables(expr, availableNames) : [];
  const validation = mode === "formula" ? validateExpression(expr) : null;
  const canApply =
    mode === "fixed"
      ? amount.trim().length > 0 && Number.isFinite(Number(amount))
      : mode === "percentage"
      ? pct.trim().length > 0 && Number.isFinite(Number(pct)) && Number(pct) >= 0 && bases.length > 0 && (!cap.trim() || (Number.isFinite(Number(cap)) && Number(cap) > 0))
      : expr.trim().length > 0 && unknown.length === 0 && validation?.ok === true;

  const apply = () => {
    if (!canApply) return;
    const rule: LineRule = mode === "fixed"
      ? { mode: "fixed", amount: Number(amount) }
      : mode === "percentage"
      ? { mode: "percentage", percentage: Number(pct), bases, cap: Number(cap) || null }
      : { mode: "formula", expression: expr };
    onApply(billingAddOn ? applyBillingAddOnRule(item, rule) : applyLineRule(item, rule));
  };

  return (
    <div className="sticky left-0 mt-1 w-full max-w-[min(100%,36rem)] space-y-3 rounded-lg border border-border bg-background p-3" onKeyDown={(e) => { if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); apply(); } if (e.key === "Escape") onCancel(); }}>
      <div className="flex flex-wrap gap-1">
        {([
          ["fixed", "Fixed amount"],
          ["percentage", "% of components"],
          ["formula", "Formula"],
        ] as const).map(([m, label]) => (
          <Button key={m} type="button" size="sm" variant={mode === m ? "default" : "outline"} className="h-7 px-3 text-xs" onClick={() => setMode(m)}>
            {label}
          </Button>
        ))}
      </div>

      {mode === "fixed" && (
        <div className="grid gap-1 sm:max-w-xs">
          <Label className="text-xs text-muted-foreground">Monthly amount (₹)</Label>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-9" />
        </div>
      )}

      {mode === "percentage" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3">
            <div className="grid gap-1">
              <Label className="text-xs text-muted-foreground">Percentage (%)</Label>
              <Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} className="h-9 w-28" />
            </div>
            <div className="grid gap-1">
              <Label className="text-xs text-muted-foreground">Cap on base (₹, optional)</Label>
              <Input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} className="h-9 w-36" placeholder="No cap" />
            </div>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Of these components</Label>
            <div className="mt-1 flex flex-wrap gap-1">
              {baseOptions.map((n) => {
                const on = bases.includes(n);
                return (
                  <Button
                    key={n}
                    type="button"
                    size="sm"
                    variant={on ? "secondary" : "outline"}
                    onClick={() => setBases((prev) => (on ? prev.filter((x) => x !== n) : [...prev, n]))}
                    className={cn(
                      "h-auto min-h-7 border px-2 py-0.5 text-[11px]",
                      on ? "border-primary/40 bg-primary/10 text-foreground" : "border-border text-muted-foreground",
                    )}
                    aria-pressed={on}
                  >
                    {standardPayItemName(n)}
                  </Button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {mode === "formula" && (
        <div className="space-y-2">
          <Label className="text-xs text-muted-foreground">Monthly amount =</Label>
          <Textarea value={expr} onChange={(e) => setExpr(e.target.value)} rows={2} className="font-mono text-xs" placeholder="(basic + da) * 12 / 100" />
          <div className="flex flex-wrap gap-1">
            {[...vars, "+", "-", "*", "/", "(", ")", "min(", "max("].map((v) => (
              <Button
                key={v}
                type="button"
                size="sm"
                variant="outline"
                className="h-auto min-h-7 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => setExpr((f) => `${f.trimEnd()} ${v}`.trim())}
              >
                {v}
              </Button>
            ))}
          </div>
          {unknown.length > 0 && (
            <p className="text-[11px] text-destructive">Unknown name: {unknown.join(", ")}</p>
          )}
          {validation && !validation.ok && expr.trim() && (
            <p className="text-[11px] text-destructive">{validation.error}</p>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex gap-2">
          <Button type="button" size="sm" className="h-8 px-4" disabled={!canApply} onClick={apply}>
            Apply
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-8" onClick={onCancel}>
            Cancel
          </Button>
        </div>
        <p className={cn("text-[11px]", canApply ? "text-muted-foreground" : "text-destructive")}>
          {canApply
            ? "Applies to this contract only — the amount updates now; payroll and invoices use it after you save the contract."
            : mode === "formula"
            ? unknown.length ? `Unknown name${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")} — use a line of this designation.` : "Formula is not complete yet."
            : mode === "percentage" ? "Enter a percentage and pick at least one component." : "Enter an amount."}
        </p>
      </div>
    </div>
  );
}

export type WagesSubject = {
  name: string;
  employeeCode?: string | null;
  designationName?: string | null;
  departmentName?: string | null;
};

/* ------------------------------------------------------------------ */
/* Rate structure grid helpers (Billing | Salary)                      */
/* ------------------------------------------------------------------ */

const fmtGrid = (n: number | null | undefined) =>
  n == null ? "—" : (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** True when two lines differ only in their salary rule (so billing figures stay as loaded). */
function sameExceptSalary(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k === "salary") continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/** Same lines as loaded, in any order, ignoring salary rules. */
function sameLinesAsLoaded(now: object[], loaded: object[]): boolean {
  if (now === loaded) return true;
  if (now.length !== loaded.length) return false;
  const left = [...now] as Record<string, unknown>[];
  for (const l of loaded as Record<string, unknown>[]) {
    const i = left.findIndex((x) => sameExceptSalary(x, l));
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

function moveLine<T>(list: T[], target: T, dir: -1 | 1, eligible: (x: T) => boolean = () => true): T[] {
  const i = list.indexOf(target);
  if (i < 0) return list;
  let j = i + dir;
  while (j >= 0 && j < list.length && !eligible(list[j])) j += dir;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function GridMoveButtons({ onUp, onDown, label, disabled }: { onUp: () => void; onDown: () => void; label: string; disabled?: boolean }) {
  return (
    <span className="inline-flex flex-col leading-none">
      <button type="button" disabled={disabled} onClick={onUp} className="text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={`Move ${label} up`} title="Move up">
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
      <button type="button" disabled={disabled} onClick={onDown} className="text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={`Move ${label} down`} title="Move down">
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

/** "+ Add" button with a searchable list (keeps its own open/search state). */
/** A line's formula as people read it (preset JSON configs shown as their expression). */
export function readableFormula(l: { formulaMode?: string | null; formulaExpression?: string | null }): string {
  const raw = String(l.formulaExpression ?? "").trim();
  const cfg = parseFormulaConfig(l.formulaMode || (raw.startsWith("{") ? "preset" : "advanced"), raw);
  if (!cfg) return raw;
  try { return cfg.mode === "preset" ? presetToExpression(cfg.preset) : cfg.expression; } catch { return raw; }
}

function AddLinePicker({ label, placeholder, items, onPick }: { label: string; placeholder: string; items: { id: string; title: string; hint?: string }[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = q.trim() ? rankBySearch(items, q.trim().toLowerCase(), (i) => [i.title, i.hint ?? ""]) : items;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs">
          <Plus className="mr-1 h-3.5 w-3.5" /> {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end" onOpenAutoFocus={(e) => e.preventDefault()}>
        <Command shouldFilter={false}>
          <CommandInput autoFocus placeholder={placeholder} value={q} onValueChange={setQ} />
          <CommandList className="max-h-64 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
            <CommandEmpty>Nothing more to add.</CommandEmpty>
            <CommandGroup>
              {shown.map((it) => (
                <CommandItem key={it.id} value={`${it.title} ${it.id}`} onSelect={() => { onPick(it.id); setOpen(false); setQ(""); }}>
                  <div className="flex flex-col">
                    <span className="text-sm">{it.title}</span>
                    {it.hint ? <span className="text-[11px] text-muted-foreground">{it.hint}</span> : null}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Master pickers read in a fixed order: EPF, EPF admin/EDLI, ESIC, PT, LWF, then the rest — each
 * group by rate then name (natural order, so 12% before 13%), one clean list on every contract form.
 */
const MASTER_GROUPS: RegExp[] = [/\bE?PF\b(?!.*admin)/i, /admin|edli/i, /\besic?\b/i, /\b(pt|professional tax)\b/i, /\blwf|labour welfare/i];
export function sortMasterOptions<T extends { name: string }>(list: T[]): T[] {
  const group = (n: string) => { const i = MASTER_GROUPS.findIndex((r) => r.test(n)); return i < 0 ? MASTER_GROUPS.length : i; };
  const side = (n: string) => (/^EE\b/i.test(n) ? 0 : /^ER\b/i.test(n) ? 1 : 2);
  return [...list].sort((a, b) => group(a.name) - group(b.name) || side(a.name) - side(b.name) || a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
}

/** Sections any contract line can be moved between (billing and salary alike). */
export type LineSection = "components" | "deductions" | "employerContributions";
export const LINE_SECTION_LABEL: Record<LineSection, string> = { components: "Earnings (in gross)", employerContributions: "Employer contributions", deductions: "Deductions" };

/**
 * A line moved to another section (owner 16-Dec: e.g. Bonus from gross to employer contributions in
 * salary). It keeps its name, amount and its own formula (unless the formula reads the billing base,
 * which only exists after CTC); earnings ↔ contribution/deduction swaps the line shape. Periodic
 * payout stays on earnings only.
 */
export function moveLineToSection(line: ResourceComponent | BenefitItem, to: LineSection, amount: number): ResourceComponent | BenefitItem {
  const l = line as Partial<ResourceComponent> & Partial<BenefitItem>;
  const isComponent = !("baseComponents" in l) && "allowanceId" in l;
  const keepFormula = hasConfiguredFormula(l as BenefitItem) && !formulaReferencesBillingBase(String(l.formulaExpression ?? ""));
  const formula = keepFormula
    ? { formulaMode: l.formulaMode ?? null, formulaExpression: l.formulaExpression ?? null, formulaVersion: l.formulaVersion ?? null }
    : { formulaMode: null, formulaExpression: null, formulaVersion: null };
  const id = l.costComponentId || l.allowanceId || `moved-${slugifyVar(String(l.name ?? "line"))}`;
  const amt = Math.round((Number(amount) || 0) * 100) / 100;
  if (to === "components") {
    if (isComponent) return { ...(line as ResourceComponent), billingAddOn: undefined } as ResourceComponent;
    return {
      allowanceId: id, costComponentId: l.costComponentId ?? null, name: String(l.name ?? ""), amount: amt, includeInOt: false,
      calcType: keepFormula ? undefined : "fixed", ...formula, roundOff: l.roundOff, unroundedAmount: null,
      contractOverride: keepFormula ? false : true, fixedCalcMethod: l.fixedCalcMethod, fixedDutyComponents: l.fixedDutyComponents, fixedDutyDivisor: l.fixedDutyDivisor,
      ...(l.billingAddOn === false ? { billingAddOn: false } : {}),
    } as ResourceComponent;
  }
  if (!isComponent) {
    const { payout: _p, ...rest } = line as BenefitItem;
    return { ...(to === "employerContributions" ? (line as BenefitItem) : rest), billingAddOn: l.billingAddOn === false ? false : undefined } as BenefitItem;
  }
  const benefitKeep = keepFormula;
  return {
    costComponentId: id, name: String(l.name ?? ""), amount: amt, state: "N/A",
    calcType: benefitKeep ? "percentage" : "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null,
    deductionCalcType: "earned_salary", ...formula, roundOff: l.roundOff, unroundedAmount: null, contractOverride: !benefitKeep,
    ...(to === "employerContributions" && l.payout ? { payout: l.payout } : {}),
    fixedCalcMethod: l.fixedCalcMethod ?? "flat", fixedDutyComponents: l.fixedDutyComponents, fixedDutyDivisor: l.fixedDutyDivisor,
    ...(l.billingAddOn === false ? { billingAddOn: false } : {}),
  } as BenefitItem;
}

function MoveToSelect({ current, onMove, label }: { current: LineSection; onMove: (to: LineSection) => void; label: string }) {
  return (
    <label className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
      Move to
      <select
        className="h-6 rounded-full border border-border bg-background px-2 text-[11px] text-foreground"
        value={current}
        onChange={(e) => onMove(e.target.value as LineSection)}
        aria-label={`Move ${label} to another section`}
      >
        {(Object.keys(LINE_SECTION_LABEL) as LineSection[]).map((k) => <option key={k} value={k}>{LINE_SECTION_LABEL[k]}</option>)}
      </select>
    </label>
  );
}

/** Inline formula box (Enter / Apply saves, Esc closes). */
function FormulaBox({ initial, varNames, onApply, onCancel, label }: { initial: string; varNames: string[]; onApply: (f: string) => void; onCancel: () => void; label: string }) {
  const [draft, setDraft] = useState(initial);
  const check = draft.trim() ? validateExpression(draft) : null;
  const apply = () => { if (check?.ok) onApply(draft.trim()); };
  return (
    <div className="sticky left-0 flex w-full max-w-[min(100%,36rem)] flex-col gap-1.5 rounded-lg border border-border bg-muted/30 p-2">
      <Input
        autoFocus
        className="h-8 font-mono text-xs"
        value={draft}
        placeholder="e.g. (basic + da) * 30 / 100"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } if (e.key === "Escape") onCancel(); }}
        aria-label={`Formula for ${label}`}
      />
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <Button type="button" size="sm" className="h-7 px-4 text-xs" disabled={!check?.ok} onClick={apply}>Apply</Button>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onCancel}>Cancel</Button>
        {check && !check.ok
          ? <span className="text-destructive">Formula is not valid yet.</span>
          : <span className="min-w-0 truncate text-muted-foreground" title={varNames.join(", ")}>Use: {varNames.slice(0, 8).join(", ")}{varNames.length > 8 ? "…" : ""}</span>}
      </div>
    </div>
  );
}

type SalarySection = keyof SalaryLines;
type AddOption<L> = { id: string; title: string; hint?: string; make: () => L };

/**
 * Salary structure (payroll only) — its own lines, amounts and formulas, no link to the
 * billing column. Empty = salary follows the billing structure; "Create salary structure"
 * copies the billing lines you tick, after which each side is edited on its own.
 */
function SalaryStructureCard({
  value,
  settled,
  billing,
  canEdit,
  header,
  earningOptions,
  deductionOptions,
  employerOptions,
  describe,
  onChange,
  onCopyAll,
  addOnMasters,
  buildAddOn,
}: {
  onCopyAll: () => void;
  /** Same reliever / management-fee formula lists as billing's dropdowns. */
  addOnMasters: { reliever: { id: string; name: string; code?: string | null }[]; mgmt: { id: string; name: string; code?: string | null }[] };
  /** A salary line for the chosen master ("__none__" = none); same builder billing uses. */
  buildAddOn: (kind: "reliever" | "mgmt", id: string, previousAmount: number) => BenefitItem | null;
  value: SalaryLines | null;
  settled: SalarySettled | null;
  billing: SalaryLines;
  canEdit: boolean;
  header: React.ReactNode;
  earningOptions: AddOption<ResourceComponent>[];
  deductionOptions: AddOption<BenefitItem>[];
  employerOptions: AddOption<BenefitItem>[];
  describe: (line: ResourceComponent | BenefitItem) => string;
  onChange: (next: SalaryLines | null) => void;
}) {
  const [formulaKey, setFormulaKey] = useState<string | null>(null);
  const pickKey = (section: SalarySection, i: number) => `${section}:${i}`;
  const lines = value;
  const shown = settled?.lines ?? lines;
  const esicWhy = shown ? whyEsicLimit(salaryEsicInput(shown)) : null;
  const varNames = Array.from(new Set([...(lines?.components ?? []), ...(lines?.benefits ?? [])].map((c) => slugifyVar(c.name)).filter(Boolean).concat("gross")));
  const edit = (section: SalarySection, idx: number, fn: (l: never) => unknown) => {
    if (!lines) return;
    const list = (lines[section] as unknown[]).map((l, i) => (i === idx ? fn(l as never) : l));
    onChange({ ...lines, [section]: list } as SalaryLines);
  };
  const remove = (section: SalarySection, idx: number) => {
    if (!lines) return;
    onChange({ ...lines, [section]: (lines[section] as unknown[]).filter((_, i) => i !== idx) } as SalaryLines);
  };
  const move = (section: SalarySection, idx: number, dir: -1 | 1) => {
    if (!lines) return;
    const list = [...(lines[section] as unknown[])];
    const j = idx + dir;
    if (j < 0 || j >= list.length) return;
    [list[idx], list[j]] = [list[j], list[idx]];
    onChange({ ...lines, [section]: list } as SalaryLines);
  };
  const add = (section: SalarySection, line: unknown) => {
    if (!lines) return;
    onChange({ ...lines, [section]: [...(lines[section] as unknown[]), line] } as SalaryLines);
  };

  // Same table, columns and row heights as the billing structure (rows line up side by side);
  // salary is green, billing is blue.
  const sectionHead = (title: string, note: string | null, picker: React.ReactNode) => (
    <tr className="bg-muted/40" data-section-row>
      <td colSpan={4} className="px-3 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            {title}{note ? <span className="font-normal normal-case tracking-normal"> · {note}</span> : null}
          </span>
          {canEdit ? picker : null}
        </div>
      </td>
    </tr>
  );
  const totalRow = (label: string, v: number, strong = false, hint?: string) => (
    <tr className={cn("border-b border-emerald-500/15", strong ? "bg-emerald-500/20" : "bg-emerald-500/10")} data-total-row>
      <td />
      <td className="px-3 py-2">
        <div className={cn("truncate text-xs uppercase tracking-wider text-emerald-700 dark:text-emerald-300", strong ? "font-bold" : "font-semibold")}>
          {label}{hint ? <span className="ml-1 normal-case tracking-normal text-[10px] font-normal">{hint}</span> : null}
        </div>
      </td>
      <td className={cn("px-3 py-2 text-right tabular-nums text-foreground", strong ? "font-bold" : "font-semibold")}>{fmtGrid(v)}</td>
      <td />
    </tr>
  );
  // Reliever / management fee: same "Place in" as billing. An add-on can be placed as an ordinary salary line in
  // earnings (gross), employer contributions or deductions (billingAddOn: false); "Add-on" moves it back.
  type SalaryPlace = "addon" | "components" | "employerContributions" | "deductions";
  const addOnKind = (l: { name?: unknown }) => (isMgmtFeeLine({ name: l.name } as never) ? "mgmt" : isRelieverLine({ name: l.name } as never) ? "reliever" : null);
  const placeOf = (section: SalarySection, l: { billingAddOn?: boolean }): SalaryPlace =>
    l.billingAddOn === false ? (section === "benefits" ? "components" : (section as SalaryPlace)) : "addon";
  const placeLine = (section: SalarySection, idx: number, to: SalaryPlace) => {
    if (!lines) return;
    const line = (lines[section] as (ResourceComponent | BenefitItem)[])[idx];
    if (!line || placeOf(section, line as { billingAddOn?: boolean }) === to) return;
    const amount = Math.round((Number((shown?.[section]?.[idx] as { amount?: unknown } | undefined)?.amount ?? line.amount) || 0) * 100) / 100;
    const keepFormula = hasConfiguredFormula(line as BenefitItem) && !formulaReferencesBillingBase(String(line.formulaExpression ?? ""));
    const { billingAddOn: _f, ...rest } = line as BenefitItem & { billingAddOn?: boolean };
    const base = { ...rest, amount, ...(keepFormula ? {} : { calcType: "fixed" as const, percentage: 0, formulaMode: null, formulaExpression: null, formulaVersion: null }) };
    const next: SalaryLines = { ...lines, [section]: (lines[section] as unknown[]).filter((_, i) => i !== idx) } as SalaryLines;
    if (to === "addon") {
      next.employerContributions = [...next.employerContributions, { calcType: "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null, ...(rest as Partial<BenefitItem>) } as BenefitItem];
    } else if (to === "components") {
      next.components = [...next.components, { ...(base as unknown as ResourceComponent), allowanceId: (line as BenefitItem).costComponentId || (line as ResourceComponent).allowanceId || `placed-${addOnKind(line) ?? "line"}`, includeInOt: false, billingAddOn: false }];
    } else {
      (next as Record<string, unknown>)[to] = [...(next[to] as BenefitItem[]), { ...(base as unknown as BenefitItem), billingAddOn: false }];
    }
    setFormulaKey(null);
    onChange(next);
  };
  const moveSalaryLine = (section: SalarySection, idx: number, to: LineSection) => {
    if (!lines) return;
    const line = (lines[section] as (ResourceComponent | BenefitItem)[])[idx];
    const from: LineSection = section === "benefits" ? "components" : (section as LineSection);
    if (!line || from === to) return;
    const amount = Number((shown?.[section]?.[idx] as { amount?: unknown } | undefined)?.amount ?? line.amount) || 0;
    const moved = moveLineToSection(line, to, amount);
    const next: SalaryLines = { ...lines, [section]: (lines[section] as unknown[]).filter((_, i) => i !== idx) } as SalaryLines;
    (next as Record<string, unknown>)[to] = [...(next[to] as unknown[]), moved];
    setFormulaKey(null);
    onChange(next);
  };
  const placeControl = (section: SalarySection, line: ResourceComponent | BenefitItem, idx: number) => {
    if (!addOnKind(line) || !(isBillingAddOn(line as BenefitItem) || (line as { billingAddOn?: boolean }).billingAddOn === false)) {
      if (!canEdit) return null;
      return <MoveToSelect current={section === "benefits" ? "components" : (section as LineSection)} label={standardPayItemName(line.name)} onMove={(to) => moveSalaryLine(section, idx, to)} />;
    }
    return (
      <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
        Place in
        <select
          className="h-6 rounded-full border border-border bg-background px-2 text-[11px] text-foreground"
          value={placeOf(section, line as { billingAddOn?: boolean })}
          disabled={!canEdit}
          onChange={(e) => placeLine(section, idx, e.target.value as SalaryPlace)}
          aria-label={`Place ${standardPayItemName(line.name)} in another salary section`}
        >
          <option value="addon">Add-on (after salary cost)</option>
          <option value="components">Earnings (in gross)</option>
          <option value="employerContributions">Employer contributions</option>
          <option value="deductions">Deductions</option>
        </select>
      </div>
    );
  };
  const addOnIdx = (kind: "reliever" | "mgmt") =>
    lines ? lines.employerContributions.findIndex((b) => isBillingAddOn(b) && addOnKind(b) === kind) : -1;
  const addOnAmount = (kind: "reliever" | "mgmt") => {
    const i = addOnIdx(kind);
    if (!lines || i < 0) return 0;
    return Number((shown?.employerContributions?.[i] as { amount?: unknown } | undefined)?.amount ?? lines.employerContributions[i].amount) || 0;
  };
  const placedSection = (kind: "reliever" | "mgmt"): string | null => {
    if (!lines) return null;
    const hit = (arr: { name?: unknown; billingAddOn?: boolean }[]) => arr.some((l) => l.billingAddOn === false && addOnKind(l) === kind);
    if (hit(lines.components) || hit(lines.benefits)) return "Earnings (in gross)";
    if (hit(lines.employerContributions)) return "Employer contributions";
    if (hit(lines.deductions)) return "Deductions";
    return null;
  };
  const pickAddOn = (kind: "reliever" | "mgmt", id: string) => {
    const base: SalaryLines = lines ?? { components: [], benefits: [], deductions: [], employerContributions: [] };
    const i = addOnIdx(kind);
    const previous = i >= 0 ? addOnAmount(kind) : 0;
    const built = buildAddOn(kind, id, previous);
    const rest = base.employerContributions.filter((b) => !(isBillingAddOn(b) && addOnKind(b) === kind));
    const list = built ? (i >= 0 ? [...rest.slice(0, i), built, ...rest.slice(i)] : [...rest, built]) : rest;
    setFormulaKey(null);
    onChange({ ...base, employerContributions: list });
  };
  const addOnPicker = (kind: "reliever" | "mgmt", selected: string) => (
    <SearchSelect
      className="mt-1 h-8 max-w-xs text-xs"
      value={selected}
      onChange={(v) => canEdit && pickAddOn(kind, v)}
      disabled={!canEdit}
      options={[
        { value: "__none__", label: "Not applicable" },
        ...addOnMasters[kind].map((c) => ({ value: c.id, label: c.name, hint: c.code ?? undefined })),
        { value: kind === "mgmt" ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID, label: "Custom amount" },
      ]}
      placeholder={`Select ${kind === "mgmt" ? "management fee" : "reliever charges"}`}
      searchPlaceholder={`Search ${kind === "mgmt" ? "management fee" : "reliever charges"}…`}
      emptyText="Nothing found."
    />
  );
  const addOnRow = (kind: "reliever" | "mgmt") => {
    const label = kind === "mgmt" ? "Management fee" : "Reliever charges";
    const i = addOnIdx(kind);
    if (lines && i >= 0) {
      const line = lines.employerContributions[i];
      return lineRow("employerContributions", line, i, false, addOnPicker(kind, String(line.costComponentId || "__none__")), label);
    }
    const placed = placedSection(kind);
    return (
      <tr key={`addon-${kind}`} className="border-b border-border/60" data-line-row>
        <td />
        <td className="px-3 py-1.5">
          <div className="font-medium text-foreground">{label}</div>
          {placed ? <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Placed in {placed} — change it from that line</div> : addOnPicker(kind, "__none__")}
        </td>
        <td />
        <td />
      </tr>
    );
  };
  const lineRow = (section: SalarySection, line: ResourceComponent | BenefitItem, idx: number, earning: boolean, picker?: React.ReactNode, label?: string) => {
    const name = standardPayItemName(line.name);
    const key = pickKey(section, idx);
    const amount = Number((shown?.[section]?.[idx] as { amount?: unknown } | undefined)?.amount ?? line.amount) || 0;
    const rawFormula = hasConfiguredFormula(line as BenefitItem) ? readableFormula(line) : "";
    const hasF = !!rawFormula && !/^fixed[_ ]amount$/i.test(rawFormula.trim());
    const formula = hasF ? rawFormula : "";
    const place = placeControl(section, line, idx);
    const payout = payoutOf(line);
    return (
      <Fragment key={key}>
        <tr className="group border-b border-border/60 hover:bg-muted/20" data-line-row>
          <td className="px-2 py-1.5 text-center">
            {earning || (section === "employerContributions" && !isBillingAddOn(line as BenefitItem)) ? (
              <Select value={payout} onValueChange={(v) => edit(section, idx, (l: ResourceComponent) => ({ ...l, payout: v === "monthly" ? undefined : (v as PayoutCycle) }))} disabled={!canEdit}>
                <SelectTrigger className={cn("mx-auto h-7 w-full min-w-0 justify-center gap-1 rounded-full px-2 text-[11px] font-medium shadow-none [&>svg]:h-3 [&>svg]:w-3 [&>svg]:shrink-0 [&>span]:truncate", payout !== "monthly" ? "border-emerald-500 bg-emerald-600 text-white dark:bg-emerald-500/80" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200")} aria-label={`When ${name} is paid`} title={`Paid ${PAYOUT_LABEL[payout].toLowerCase()}`}>
                  <SelectValue>{({ monthly: "Monthly", quarterly: "Quarterly", half_yearly: "Half-yr", yearly: "Yearly" } as Record<string, string>)[payout] ?? payout}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PAYOUT_CYCLES.map((c) => <SelectItem key={c} value={c}>{PAYOUT_LABEL[c]}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : null}
          </td>
          <td className="px-3 py-1.5">
            <div className="truncate font-medium text-foreground" title={name}>{label ?? name}</div>
            {picker}
            <div className={cn("truncate text-[10px] text-muted-foreground", hasF && "font-mono")} title={hasF ? formula : undefined}>{hasF ? formula : describe(line)}</div>
            {place}
          </td>
          <td className="px-3 py-1.5">
            <div className="flex items-center justify-end gap-1.5">
              {amount === 0 && ESIC_RE.test(name) ? <WhyHint why={esicWhy} /> : null}
              <RoundOffToggle on={!!line.roundOff} label={name} onToggle={() => canEdit && edit(section, idx, (l: BenefitItem) => ({ ...l, roundOff: !l.roundOff }))} />
              <fieldset disabled={!canEdit} className="contents">
                <DecimalAmountInput value={Math.round(amount * 100) / 100} className="h-8 w-28" onValueChange={(a) => edit(section, idx, (l: BenefitItem) => asFixedLine(l, a))} />
              </fieldset>
            </div>
          </td>
          <td className="px-2 py-1.5">
            {canEdit ? (
              <div className="flex items-center justify-end gap-1">
                <button type="button" onClick={() => setFormulaKey((k) => (k === key ? null : key))} className={cn("grid h-7 w-7 place-items-center rounded-full", formulaKey === key ? "bg-emerald-600 text-white" : "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300")} title="Edit formula (salary only)" aria-label={`Edit salary formula for ${name}`}><Edit2 className="h-3.5 w-3.5" /></button>
                <GridMoveButtons label={name} onUp={() => move(section, idx, -1)} onDown={() => move(section, idx, 1)} />
                <button type="button" onClick={() => remove(section, idx)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}><X className="h-3.5 w-3.5" /></button>
              </div>
            ) : null}
          </td>
        </tr>
        {formulaKey === key ? (
          <tr className="border-b border-border/60 bg-muted/10">
            <td colSpan={4} className="px-3 py-2">
              <FormulaBox
                label={name}
                initial={formula}
                varNames={varNames.filter((v) => v !== slugifyVar(line.name))}
                onCancel={() => setFormulaKey(null)}
                onApply={(f) => { edit(section, idx, (l: BenefitItem) => asFormulaLine(l, f)); setFormulaKey(null); }}
              />
            </td>
          </tr>
        ) : null}
      </Fragment>
    );
  };

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-emerald-500/40 bg-card shadow-sm" data-salary-structure data-structure="salary">
      <header className="space-y-2 border-b border-emerald-500/30 border-t-4 border-t-emerald-500 bg-emerald-500/[0.06] px-4 py-3" data-structure-header>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">Salary</span>
              Salary structure
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">Payroll pays this. Invoices never read it.</div>
          </div>
          {lines && canEdit ? (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-muted-foreground" onClick={() => onCopyAll()} title="Replace the salary lines with a fresh copy of every billing line">
              <RotateCcw className="mr-1 h-3 w-3" /> Re-copy billing
            </Button>
          ) : null}
        </div>
        {header}
      </header>

      {!lines ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <div className="text-sm font-semibold text-amber-700 dark:text-amber-300">No salary structure — payroll will not pay this designation</div>
          <p className="max-w-sm text-xs text-muted-foreground">
            Payroll pays only the salary structure; it never uses the billing lines. Press <span className="font-semibold text-foreground">Copy billing to salary</span> to duplicate every billing line here
            (same formulas), then untick what salary should not have, move lines up/down, or press <Edit2 className="inline h-3 w-3" /> to give a line its own formula.
          </p>
          {canEdit ? <Button type="button" size="sm" onClick={onCopyAll}><Copy className="mr-1 h-3.5 w-3.5" /> Copy billing to salary</Button> : null}
        </div>
      ) : (
        <div className="min-w-0 flex-1">
          <table className="w-full table-fixed border-collapse text-sm" data-rate-grid>
            <colgroup>
              <col className="w-24" />
              <col />
              <col className="w-[13.5rem]" />
              <col className="w-[6.5rem]" />
            </colgroup>
            <thead>
              <tr className="border-b border-border text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-0 py-1.5 text-center font-semibold text-emerald-700 dark:text-emerald-300" title="When each earning is paid">Paid</th>
                <th className="px-3 py-1.5 text-left font-semibold">Component</th>
                <th className="px-3 py-1.5 text-right font-semibold">Monthly amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
          {sectionHead("Earnings", null, <AddLinePicker label="Add earning" placeholder="Add an earning…" items={earningOptions} onPick={(id) => { const o = earningOptions.find((x) => x.id === id); if (o) add("components", o.make()); }} />)}
          {lines.components.length + lines.benefits.length === 0 ? <tr><td colSpan={4} className="px-4 py-3 text-xs text-muted-foreground">No earnings — add Basic, DA…</td></tr> : null}
          {lines.components.map((c, i) => lineRow("components", c, i, true))}
          {lines.benefits.map((b, i) => lineRow("benefits", b, i, true))}
          {totalRow("Gross", settled?.gross ?? 0)}
          {settled && settled.periodic > 0 ? totalRow("Paid later", settled.periodic, false, "quarterly / half-yearly / yearly — not on the monthly payslip") : null}

          {sectionHead("Deductions", "from the employee", <AddLinePicker label="Add deduction" placeholder="Add a deduction…" items={deductionOptions} onPick={(id) => { const o = deductionOptions.find((x) => x.id === id); if (o) add("deductions", o.make()); }} />)}
          {lines.deductions.map((b, i) => lineRow("deductions", b, i, false))}
          {totalRow("Total deductions", settled?.deductions ?? 0)}
          {totalRow("Net pay", settled?.net ?? 0, true)}

          {sectionHead("Employer contributions", "actually paid",  <AddLinePicker label="Add contribution" placeholder="Add a contribution…" items={employerOptions} onPick={(id) => { const o = employerOptions.find((x) => x.id === id); if (o) add("employerContributions", o.make()); }} />)}
          {lines.employerContributions.map((b, i) => (isBillingAddOn(b) ? null : lineRow("employerContributions", b, i, false)))}
          {totalRow("Employer contribution", settled?.employer ?? 0)}
          {totalRow("Salary cost", settled?.cost ?? 0, true, settled && settled.periodic > 0 ? "incl. paid later" : undefined)}
          {sectionHead("Reliever charges", "paid to relievers — a cost, after salary cost", null)}
          {addOnRow("reliever")}
          {totalRow("Salary cost + reliever", Math.round(((settled?.cost ?? 0) + addOnAmount("reliever")) * 100) / 100, true)}
          <tr><td colSpan={4} className="px-4 py-2 text-[11px] text-muted-foreground">The management fee is billed to the client only — it is margin, never a salary cost.</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ResourceFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  /**
   * "wages" = per-employee wage sheet (non-billable onboarding). Hides the
   * contract-only deployment fields (designation, service type, agreed
   * deployment quantity, role) — those come from the employee record.
   */
  variant = "contract",
  subject,
  /**
   * inline = render the fields directly inside the parent form (no dialog,
   * no header/footer, no Save button). Every change is pushed up through
   * onChange so the parent owns persistence.
   */
  inline = false,
  onChange,
  /** readOnly = view-only mode: all fields disabled, no Save button. */
  readOnly = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: ContractResource | null;
  onSubmit: (r: ContractResource) => void;
  /** proposal = built inside a sales proposal: nothing is saved until the proposal is saved. */
  variant?: "contract" | "wages" | "proposal";
  subject?: WagesSubject | null;
  inline?: boolean;
  onChange?: (r: ContractResource) => void;
  readOnly?: boolean;
}) {
  const isWages = variant === "wages";
  const isProposal = variant === "proposal";
  const designations = useDesignations();
  const serviceTypes = useServiceTypes();
  const allowanceTypes = useAllowanceTypes();
  const payrollDayBases = usePayrollDayBases();
  const billingDayBases = useBillingDayBases();
  const costComponents = useCostComponentOptions();
  const rolesList = useRolesList();

  const [designationId, setDesignationId] = useState("");
  const [roleKey, setRoleKey] = useState<string>("");
  const [serviceTypeId, setServiceTypeId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [shiftHours, setShiftHours] = useState("8");
  const [components, setComponents] = useState<ResourceComponent[]>([]);
  const [payrollDayBaseId, setPayrollDayBaseId] = useState<string>("");
  const [billingDayBaseId, setBillingDayBaseId] = useState<string>("");
  const [invoicePresentCap, setInvoicePresentCap] = useState(false);
  const [benefits, setBenefits] = useState<BenefitItem[]>([]);
  const [deductions, setDeductions] = useState<BenefitItem[]>([]);
  const [employerContributions, setEmployerContributions] = useState<BenefitItem[]>([]);
  const [roundOffFinal, setRoundOffFinal] = useState(false);
  const [roundTotals, setRoundTotals] = useState<Record<string, boolean>>({});
  const [otMultiplier, setOtMultiplier] = useState<string>("1");
  const [otFormula, setOtFormula] = useState<string>("earned_gross / payroll_days * 2");
  const [otBasis, setOtBasis] = useState<"components" | "gross" | "earned_gross" | "formula" | "hourly">("components");
  const [otEsi, setOtEsi] = useState<OtEsiSetting | null>(null);
  const [otHourlyRate, setOtHourlyRate] = useState<string>("");
  const [otHourlyEsic, setOtHourlyEsic] = useState<string>("");
  const [invoiceEdRateFormula, setInvoiceEdRateFormula] = useState<string>("");
  const [invoiceDayRateFormula, setInvoiceDayRateFormula] = useState<string>("");
  const [invoiceEdPerHour, setInvoiceEdPerHour] = useState(false);
  const [experienceBand, setExperienceBand] = useState<"" | "regular" | "increment">("");
  const [experiencePairDesignationId, setExperiencePairDesignationId] = useState("");
  const experienceBandLoaded = initial ? initial.experienceBand !== undefined : true;
  const [invoiceEdLabel, setInvoiceEdLabel] = useState<string>("");
  /** Salary structure (payroll only); null = salary follows the billing lines. */
  const [salaryLines, setSalaryLines] = useState<SalaryLines | null>(null);
  const [designationOpen, setDesignationOpen] = useState(false);
  const [allowancePickerOpen, setAllowancePickerOpen] = useState(false);
  const [designationQuery, setDesignationQuery] = useState("");
  const [allowanceQuery, setAllowanceQuery] = useState("");
  const [benefitPickerOpen, setBenefitPickerOpen] = useState(false);
  const [benefitQuery, setBenefitQuery] = useState("");
  const [deductionPickerOpen, setDeductionPickerOpen] = useState(false);
  const [deductionQuery, setDeductionQuery] = useState("");
  const [employerPickerOpen, setEmployerPickerOpen] = useState(false);
  const [employerQuery, setEmployerQuery] = useState("");
  const [resourceBaselineSnapshot, setResourceBaselineSnapshot] = useState("");
  /**
   * The lines the role opened with. While components and benefits are still these exact
   * arrays the user has changed nothing, so no formula, master sync or ESI refill runs —
   * the editor shows the saved figures, identical to the resource list, view and invoice.
   */
  const loadedLinesRef = useRef<{ components: ResourceComponent[]; benefits: BenefitItem[]; load: number } | null>(null);
  // Billing lines already known when the editor opened ("section|name"); any billing line added after that is
  // copied into the salary structure by default (untick to remove it there).
  const seenBillingRef = useRef<Set<string> | null>(null);
  const seenBillingBaseRef = useRef<ResourceComponent[] | null>(null); // the components array the editor opened with
  // Salary lines that are still a copy of their billing line: they follow billing (amount, formula…) until the
  // salary line itself is changed — then that line is independent. A saved salary structure is never linked.
  const salaryLinkRef = useRef<Map<string, string>>(new Map());
  // Bumped on every load, so effects still holding the previous render's lines are skipped.
  const [loadNo, setLoadNo] = useState(0);
  /** Which deduction / employer line has its rule editor open. */
  const [ruleEditKey, setRuleEditKey] = useState<string | null>(null);
  const dialogContentRef = useRef<HTMLDivElement | null>(null);

  const preserveDialogScroll = (update: () => void) => {
    const scrollTop = dialogContentRef.current?.scrollTop ?? 0;
    update();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (dialogContentRef.current) {
          dialogContentRef.current.scrollTop = scrollTop;
        }
      });
    });
  };

  useEffect(() => {
    if (!open) return;
    if (initial) {
      // Open with the saved lines exactly as the resource list, the view and invoices use
      // them. Nothing is recalculated until the user changes a line (see `linesEdited`).
      const start = loadResourceLinesForEditor(initial, allowanceTypes);
      const load = (loadedLinesRef.current?.load ?? loadNo) + 1;
      loadedLinesRef.current = { components: start.components, benefits: start.benefits, load };
      setLoadNo(load);
      const nextComponents = start.components;
      const nextBenefits = start.benefits;
      const nextDeductions = start.deductions;
      const nextEmployerContributions = start.employerContributions;
      setDesignationId(initial.designationId);
      setRoleKey(initial.roleKey ?? "");
      setServiceTypeId(initial.serviceTypeId);
      setQuantity(String(initial.quantity));
      setShiftHours(String(initial.shiftHours ?? 8));
      setComponents(nextComponents);
      setPayrollDayBaseId(initial.payrollDayBaseId ?? "");
      setBillingDayBaseId(initial.billingDayBaseId ?? "");
      setInvoicePresentCap(initial.invoicePresentCap === true);
      setBenefits(nextBenefits);
      setDeductions(nextDeductions);
      setEmployerContributions(nextEmployerContributions);
      setRoundOffFinal(initial.roundOffFinal === true);
      setRoundTotals({ ...(initial.roundOffTotals ?? {}) });
      setOtMultiplier(String(initial.otMultiplier ?? 1));
      setOtBasis(initial.otBasis ?? "components");
      setOtFormula(initial.otFormula || "earned_gross / payroll_days * 2");
      setOtEsi(initial.otEsi?.enabled ? { ...initial.otEsi } : null);
      setOtHourlyRate(initial.otHourlyRate != null ? String(initial.otHourlyRate) : "");
      setOtHourlyEsic(initial.otHourlyEsic != null ? String(initial.otHourlyEsic) : "");
      setInvoiceEdRateFormula(initial.invoiceEdRateFormula ?? "");
      setInvoiceDayRateFormula(initial.invoiceDayRateFormula ?? "");
      setInvoiceEdPerHour(initial.invoiceEdPerHour === true);
      setInvoiceEdLabel(initial.invoiceEdLabel ?? "");
      setExperienceBand(initial.experienceBand ?? "");
      setExperiencePairDesignationId(initial.experiencePairDesignationId ?? "");
      // Default: no salary structure yet = an exact copy of billing (untick / edit afterwards).
      const billingNow: SalaryLines = { components: nextComponents, benefits: nextBenefits, deductions: nextDeductions, employerContributions: nextEmployerContributions };
      const openedSalary = initial.salaryStructure ? cloneSalaryLines(initial.salaryStructure) : isWages ? null : salaryLinesFromBilling(billingNow, () => true);
      setSalaryLines(openedSalary);
      salaryLinkRef.current = initial.salaryStructure ? linkIdenticalSalaryLines(openedSalary, billingNow) : linkSalaryLines(openedSalary, payKey);
      seenBillingRef.current = new Set(billingKeysOf(billingNow));
      seenBillingBaseRef.current = nextComponents;
      setResourceBaselineSnapshot(serializeContractResources([{ ...initial, otMultiplier: Number(initial.otMultiplier ?? 1) || 1, otBasis: initial.otBasis ?? "components", otFormula: initial.otFormula ?? "", otEsi: initial.otEsi?.enabled ? { ...initial.otEsi } : null, components: nextComponents, benefits: nextBenefits, deductions: nextDeductions, employerContributions: nextEmployerContributions, roundOffFinal: initial.roundOffFinal === true, roundOffTotals: { ...(initial.roundOffTotals ?? {}) } }]));
    } else {
      loadedLinesRef.current = null;
      const nextComponents = allowanceTypes
        .filter((a) => a.isDefault)
        .map((a) => ({
          allowanceId: a.id,
          name: a.shortName || a.displayName,
          amount: 0,
          includeInOt: a.includeInOt !== false,
          formulaMode: a.formulaMode ?? null,
          formulaExpression: a.formulaExpression ?? null,
          formulaVersion: a.formulaVersion ?? null,
          fixedCalcMethod: a.fixedCalcMethod ?? "flat",
          fixedDutyComponents: a.fixedDutyComponents ?? [],
          fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
        }));
      setDesignationId("");
      setRoleKey("");
      setServiceTypeId("");
      setQuantity("1");
      setShiftHours("8");
      // Pre-load defaults from allowance types
      setComponents(nextComponents);
      setPayrollDayBaseId("");
      setBillingDayBaseId("");
      setInvoicePresentCap(false);
      setBenefits([]);
      setDeductions([]);
      setEmployerContributions([]);
      setRoundOffFinal(false);
      setRoundTotals({});
      // New role: salary starts as a copy of billing and follows every billing line added while building it.
      const newSalary = isWages ? null : salaryLinesFromBilling({ components: nextComponents, benefits: [], deductions: [], employerContributions: [] }, () => true);
      setSalaryLines(newSalary);
      salaryLinkRef.current = linkSalaryLines(newSalary, payKey);
      seenBillingRef.current = new Set(billingKeysOf({ components: nextComponents, benefits: [], deductions: [], employerContributions: [] }));
      seenBillingBaseRef.current = nextComponents;
      setResourceBaselineSnapshot(serializeContractResources([{ designationId: "", serviceTypeId: "", quantity: 1, shiftHours: 8, components: nextComponents, payrollDayBaseId: null, billingDayBaseId: null, benefits: [], deductions: [], employerContributions: [], roundOffFinal: false, roundOffTotals: {} }]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial, allowanceTypes.length]);

  const currentResourceSnapshot = useMemo(
    () =>
      serializeContractResources([
        {
          id: initial?.id,
          designationId,
          roleKey: roleKey || null,
          serviceTypeId,
          quantity: Number.parseInt(quantity, 10) || 1,
          shiftHours: normShift(Number.parseInt(shiftHours, 10)),
          components,
          payrollDayBaseId: payrollDayBaseId || null,
          billingDayBaseId: billingDayBaseId || null,
      invoicePresentCap,
          benefits,
          deductions,
          employerContributions,
          roundOffFinal,
          roundOffTotals: roundTotals,
          otMultiplier: Number(otMultiplier) > 0 ? Number(otMultiplier) : 1,
      otBasis,
      otFormula: otBasis === "formula" ? otFormula : "",
      otHourlyRate: otBasis === "hourly" ? Number(otHourlyRate) || 0 : null,
      otHourlyEsic: otBasis === "hourly" ? Number(otHourlyEsic) || 0 : null,
      otEsi: otEsi?.enabled ? otEsi : null,
      invoiceEdRateFormula: invoiceEdRateFormula.trim() || null,
      invoiceDayRateFormula: invoiceDayRateFormula.trim() || null,
      invoiceEdPerHour,
      invoiceEdLabel: invoiceEdLabel.trim() || null,
      salaryStructure: salaryLines,
      experienceBand: experienceBandLoaded ? experienceBand || null : undefined,
      experiencePairDesignationId: experienceBand ? experiencePairDesignationId || null : null,
        },
      ]),
    [salaryLines, benefits, billingDayBaseId, invoicePresentCap, components, deductions, designationId, employerContributions, initial?.id, payrollDayBaseId, quantity, shiftHours, roleKey, serviceTypeId, roundOffFinal, roundTotals, otMultiplier, otBasis, otFormula, otEsi, otHourlyRate, otHourlyEsic, invoiceEdRateFormula, invoiceDayRateFormula, invoiceEdPerHour, invoiceEdLabel, experienceBand, experiencePairDesignationId, experienceBandLoaded],
  );
  const resourceHasChanges = resourceBaselineSnapshot !== "" && currentResourceSnapshot !== resourceBaselineSnapshot;

  const linesEdited = () => {
    const loaded = loadedLinesRef.current;
    if (!loaded) return true; // new role: formulas run as the user builds it
    if (loaded.load !== loadNo) return false; // this render predates the load
    // A salary rule alone never counts: billing figures stay exactly as loaded.
    return !sameLinesAsLoaded(components, loaded.components) || !sameLinesAsLoaded(benefits, loaded.benefits);
  };
  const gross = components.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const usedIds = new Set(components.map((c) => c.allowanceId));
  const availableExtras = allowanceTypes.filter((a) => !usedIds.has(a.id) && !isHiddenAllowanceChoice(a.name));
  const designationOptions = useMemo(() => designations.map((d) => ({ ...d, value: d.code || d.id, label: d.name })), [designations]);
  const filteredDesignations = useDropdownSearch(designationOptions, designationQuery);
  const extraOptions = useMemo(() => allowanceTypes.filter((a) => !components.some((c) => c.allowanceId === a.id) && !isHiddenAllowanceChoice(a.name))
    .map((a) => ({ ...a, value: a.id, label: a.name, hint: `${a.shortName} ${a.displayName}` })), [allowanceTypes, components]);
  const filteredAvailableExtras = useDropdownSearch(extraOptions, allowanceQuery);

  // Recompute formula-based wage components (e.g. HRA = 5% of Basic + DA)
  // whenever any other component changes. Skips self-reference and no-ops
  // when the amount is unchanged so React doesn't re-render in a loop.
  useEffect(() => {
    if (!linesEdited()) return;
    setComponents((prev) => settleStepComponents(prev, allowanceTypes));
  }, [components, allowanceTypes]);

  // Recompute percentage/formula benefits whenever wage components change
  const hasFormula = (b: BenefitItem) => hasConfiguredFormula(b);
  useEffect(() => {
    if (!linesEdited()) return;
    setBenefits((prev) => settleStepBenefits(prev, components, allowanceTypes));
  }, [components, allowanceTypes]);

  // Deductions/employer contributions also depend on benefits (named benefit lines).
  useEffect(() => {
    if (!linesEdited()) return;
    setDeductions((prev) => settleStepDeductions(prev, components, benefits, allowanceTypes));
    setEmployerContributions((prev) => settleStepEmployer(prev, components, benefits, allowanceTypes));
  }, [components, benefits, allowanceTypes]);

  // Saved lines keep their own formulas: Control Center edits are not pulled in here (they
  // reach existing contracts only through "Apply to existing contracts", with a start date).

  const PT_SYNTHETIC_ID = "__pt__";
  const ptSynthetic: CostComponentOption = {
    id: PT_SYNTHETIC_ID,
    name: "Professional Tax (PT)",
    calcType: "fixed",
    percentage: 0,
    baseComponents: [],
    capAmount: null,
    capFlatAmount: null,
    amount: 0,
    state: "Per state slab (resolved at payroll from unit state, employee gender, earned gross)",
    description: "",
    party: "employee",
    deductionCalcType: "fixed_amount",
    fixedCalcMethod: "flat",
    fixedDutyComponents: [],
    fixedDutyDivisor: "base_days",
  };


  const costComponentById = new Map(costComponents.map((c) => [c.id, c]));
  // Description map handed to the breakdown preview so it can show the master
  // description instead of a raw formula string.
  const componentDescriptions = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of costComponents) {
      if (c.description) map[c.id] = String(c.description);
    }
    for (const a of allowanceTypes) {
      const d = (a as { description?: string | null }).description;
      if (d) map[a.id] = String(d);
    }
    return map;
  }, [costComponents, allowanceTypes]);
  // Human-readable description for formula-driven components: prefer the
  // description maintained on the Cost Component master, fall back to a
  // readable formula/percentage summary, and never show the raw formula JSON.
  const describeFormulaItem = (b: BenefitItem): string =>
    describeComponentFormula(b, b.contractOverride ? null : costComponentById.get(b.costComponentId)?.description ?? null) ||
    (isComputedLine(b) ? "Custom formula" : "Fixed amount");


  const usedBenefitIds = new Set(benefits.map((b) => b.costComponentId));
  const usedDeductionIds = new Set(deductions.map((b) => b.costComponentId));
  const usedEmployerIds = new Set(employerContributions.map((b) => b.costComponentId));
  const availableBenefits = sortMasterOptions(costComponents.filter((c) => !usedBenefitIds.has(c.id)));
  const availableDeductions: CostComponentOption[] = sortMasterOptions([
    ...costComponents.filter((c) => !usedDeductionIds.has(c.id) && c.party !== "employer"),
    ...(usedDeductionIds.has(PT_SYNTHETIC_ID) ? [] : [ptSynthetic]),
  ]);
  const availableEmployer = sortMasterOptions(costComponents.filter(
    (c) =>
      !usedEmployerIds.has(c.id) &&
      c.party !== "employee" &&
      !isRelieverLine(c) &&
      !isMgmtFeeLine(c),
  ));
  const filteredAvailableBenefits = useMemo(() => {
    const q = benefitQuery.trim().toLowerCase();
    if (!q) return availableBenefits;
    return rankBySearch(availableBenefits, q, (c) => [c.name, c.description, c.state, c.id]);
  }, [benefitQuery, availableBenefits]);
  const filteredAvailableDeductions = useMemo(() => {
    const q = deductionQuery.trim().toLowerCase();
    if (!q) return availableDeductions;
    return rankBySearch(availableDeductions, q, (c) => [c.name, c.description, c.state, c.id]);
  }, [deductionQuery, availableDeductions]);
  const filteredAvailableEmployer = useMemo(() => {
    const q = employerQuery.trim().toLowerCase();
    if (!q) return availableEmployer;
    return rankBySearch(availableEmployer, q, (c) => [c.name, c.description, c.state, c.id]);
  }, [employerQuery, availableEmployer]);
  const benefitOptionsKey = useMemo(
    () => availableBenefits.map((c) => c.id).join("|") || "empty",
    [availableBenefits],
  );
  const deductionOptionsKey = useMemo(
    () => availableDeductions.map((c) => c.id).join("|") || "empty",
    [availableDeductions],
  );
  const employerOptionsKey = useMemo(
    () => availableEmployer.map((c) => c.id).join("|") || "empty",
    [availableEmployer],
  );

  const updateAmount = (target: unknown, amount: number) => {
    setComponents((prev) =>
      prev.map((c) => {
        if (c !== target) return c;
        const at = findAllowanceForResourceComponent(c, allowanceTypes);
        // A master-driven (%/formula) wage line becomes this contract's own
        // fixed amount once typed into, so the master can't overwrite it.
        const computed =
          !c.contractOverride &&
          !(c.calcType === "fixed" && !hasConfiguredFormula(c)) &&
          (hasConfiguredFormula(c) || (!!at && (hasConfiguredFormula(at) || at.calcType === "percentage")));
        return computed ? asContractManualAmount(c, amount) : withManualAmount(c, amount);
      }),
    );
  };

  const resetComponentLine = (target: ResourceComponent) => {
    preserveDialogScroll(() => {
      setComponents((prev) =>
        prev.map((c) => (c === target ? { ...c, calcType: undefined, contractOverride: false } : c)),
      );
    });
  };

  const isComputedLine = (b: BenefitItem) => b.calcType === "percentage" || hasConfiguredFormula(b);

  /** Recompute %/formula employer lines (CTC-based ones on the second pass). */
  const recomputeEmployerList = (list: BenefitItem[]): BenefitItem[] => {
    const refsCtc = (b: BenefitItem) =>
      formulaReferencesCtc(b.formulaExpression) ||
      b.baseComponents.some((x) => /^(total\s+)?ctc$/i.test(x.label.trim()));
    const first = list.map((b) =>
      isComputedLine(b) && !refsCtc(b)
        ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
        : b,
    );
    const ctcBase = first.filter((b) => !refsCtc(b) && !isBillingAddOn(b));
    return applyCtcPass(first, ctcBase, (b, base) =>
      computeBenefitAmount(b, components, benefits, allowanceTypes, base),
      (b) => isComputedLine(b) && refsCtc(b),
    );
  };

  const toggleComponentRoundOff = (target: (typeof components)[number]) => {
    preserveDialogScroll(() => {
      setComponents((prev) =>
        prev.map((c) => {
          if (c !== target) return c;
          const at = findAllowanceForResourceComponent(c, allowanceTypes);
          const computed =
            !(c.calcType === "fixed" && !hasConfiguredFormula(c)) &&
            !!at && (hasConfiguredFormula(at) || at.calcType === "percentage");
          return toggleLineRoundOff(c, computed);
        }),
      );
    });
  };

  const toggleDeductionRoundOff = (target: (typeof deductions)[number]) => {
    preserveDialogScroll(() => {
      setDeductions((prev) =>
        prev.map((b) => {
          if (b !== target) return b;
          const computed = b.calcType === "percentage" || hasConfiguredFormula(b);
          const next = toggleLineRoundOff(b, computed);
          return computed ? { ...next, amount: computeBenefitAmount(next, components, benefits, allowanceTypes) } : next;
        }),
      );
    });
  };

  const toggleEmployerRoundOff = (target: (typeof employerContributions)[number]) => {
    preserveDialogScroll(() => {
      setEmployerContributions((prev) =>
        prev.map((b) => {
          if (b !== target) return b;
          const computed = b.calcType === "percentage" || hasConfiguredFormula(b);
          const next = toggleLineRoundOff(b, computed);
          if (!computed) return next;
          const refsCtc =
            formulaReferencesCtc(b.formulaExpression) ||
            b.baseComponents.some((x) => /^(total\s+)?ctc$/i.test(x.label.trim()));
          const ctcBase = refsCtc
            ? prev.filter((x) => x !== target && (!isBillingAddOn(x) || (isMgmtFeeLine(b) && isRelieverLine(x) && !isMgmtFeeLine(x))))
            : [];
          return { ...next, amount: computeBenefitAmount(next, components, benefits, allowanceTypes, ctcBase) };
        }),
      );
    });
  };

  const toggleOtComponent = (index: number) => {
    preserveDialogScroll(() => {
      setComponents((prev) =>
        prev.map((c, i) =>
          i === index
            ? { ...c, includeInOt: c.includeInOt === false }
            : c,
        ),
      );
    });
  };

  const setAllOtComponents = (on: boolean) => {
    preserveDialogScroll(() => {
      setComponents((prev) => prev.map((c) => ({ ...c, includeInOt: on })));
    });
  };

  const otBaseTotal = components
    .filter((c) => otBasis !== "components" || c.includeInOt !== false)
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);

  const otDivisorDays = useMemo(() => {
    const base = payrollDayBases.find((p) => p.id === payrollDayBaseId);
    if (!base) return 0;
    if (base.method === "fixed_days") return base.fixedDays ?? 26;
    if (base.method === "fixed_annual_average") return 30.4166;
    const now = new Date();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    if (base.method === "actual_days") return daysInMonth;
    if (base.method === "actual_minus_days") return Math.max(1, daysInMonth - (Number(base.fixedDays) || 0));
    if (base.method === "actual_minus_weekly_off") {
      let count = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        if (new Date(now.getFullYear(), now.getMonth(), d).getDay() !== (base.weeklyOffDay ?? 0)) count++;
      }
      return count;
    }
    return 0;
  }, [payrollDayBaseId, payrollDayBases]);

  const removeComponent = (line: ResourceComponent) => {
    // Remove only this exact line — several lines can share the same item id.
    setComponents((prev) => prev.filter((c) => c !== line));
  };


  const addComponent = (a: AllowanceType) => {
    preserveDialogScroll(() => {
      setComponents((prev) => {
        const next: ResourceComponent = {
          allowanceId: a.id,
          name: a.shortName || a.displayName,
          amount: 0,
          includeInOt: a.includeInOt !== false,
          formulaMode: a.formulaMode ?? null,
          formulaExpression: a.formulaExpression ?? null,
          formulaVersion: a.formulaVersion ?? null,
          fixedCalcMethod: a.fixedCalcMethod ?? "flat",
          fixedDutyComponents: a.fixedDutyComponents ?? [],
          fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
        };
        const hasF = hasConfiguredFormula(a);
        if (a.calcType === "percentage" || hasF) {
          next.amount = computeBenefitAmount(
            {
              calcType: a.calcType,
              percentage: a.percentage,
              baseComponents: a.baseComponents,
              capAmount: a.capAmount,
              capFlatAmount: null,
              amount: 0,
              formulaMode: a.formulaMode ?? null,
              formulaExpression: a.formulaExpression ?? null,
              name: a.shortName || a.displayName || a.name,
            },
            prev,
            [],
            allowanceTypes,
          );
        }
        return [...prev, next];
      });
      setAllowanceQuery("");
      setAllowancePickerOpen(false);
    });
  };

  const addBenefit = (c: CostComponentOption) => {
    const benefit: BenefitItem = {
      costComponentId: c.id,
      name: c.name,
      calcType: c.calcType,
      percentage: c.percentage,
      baseComponents: c.baseComponents,
      capAmount: c.capAmount,
      capFlatAmount: c.capFlatAmount,
      amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
      state: c.state,
      deductionCalcType: c.deductionCalcType,
      fixedCalcMethod: c.fixedCalcMethod,
      fixedDutyComponents: c.fixedDutyComponents,
      fixedDutyDivisor: c.fixedDutyDivisor,
      formulaMode: c.formulaMode ?? null,
      formulaExpression: c.formulaExpression ?? null,
      formulaVersion: c.formulaVersion ?? null,
    };
    const hasF = hasConfiguredFormula(benefit);
    if (benefit.calcType === "percentage" || hasF) {
      benefit.amount = computeBenefitAmount(benefit, components, [], allowanceTypes);
    }
    preserveDialogScroll(() => {
      setBenefits((prev) => [...prev, benefit]);
      setBenefitQuery("");
      setBenefitPickerOpen(false);
    });
  };

  const updateBenefitAmount = (target: unknown, amount: number) => {
    setBenefits((prev) => prev.map((b) => (b === target ? { ...b, amount } : b)));
  };

  const removeBenefit = (line: unknown) => {
    setBenefits((prev) => prev.filter((b) => b !== line));
  };

  const addDeduction = (c: CostComponentOption) => {
    const item: BenefitItem = {
      costComponentId: c.id,
      name: c.name,
      calcType: c.calcType,
      percentage: c.percentage,
      baseComponents: c.baseComponents,
      capAmount: c.capAmount,
      capFlatAmount: c.capFlatAmount,
      amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
      state: c.state,
      deductionCalcType: c.deductionCalcType,
      fixedCalcMethod: c.fixedCalcMethod,
      fixedDutyComponents: c.fixedDutyComponents,
      fixedDutyDivisor: c.fixedDutyDivisor,
      formulaMode: c.formulaMode ?? null,
      formulaExpression: c.formulaExpression ?? null,
      formulaVersion: c.formulaVersion ?? null,
    };
    const hasF = hasConfiguredFormula(item);
    if (item.calcType === "percentage" || hasF) {
      item.amount = computeBenefitAmount(item, components, benefits, allowanceTypes);
    }
    preserveDialogScroll(() => {
      setDeductions((prev) => [...prev, item]);
      setDeductionQuery("");
      setDeductionPickerOpen(false);
    });
  };

  const updateDeductionAmount = (target: unknown, amount: number) => {
    setDeductions((prev) =>
      prev.map((b) => (b === target ? (isComputedLine(b) ? asContractManualAmount(b, amount) : withManualAmount(b, amount)) : b)),
    );
  };

  const recomputeDeduction = (b: BenefitItem): BenefitItem =>
    isComputedLine(b) ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) } : b;

  const applyDeductionLineRule = (target: BenefitItem, next: BenefitItem) => {
    preserveDialogScroll(() => {
      setDeductions((prev) => prev.map((b) => (b === target ? recomputeDeduction(next) : b)));
      setRuleEditKey(null);
    });
  };

  const resetDeductionLine = (target: BenefitItem) => {
    preserveDialogScroll(() => {
      setDeductions((prev) => prev.map((b) => (b === target ? recomputeDeduction(lineFromMaster(b)) : b)));
      setRuleEditKey(null);
    });
  };

  /** Rebuild a line from its master (cost component), keeping only round-off. */
  const lineFromMaster = (b: BenefitItem): BenefitItem => {
    const master =
      costComponents.find((c) => c.id === b.costComponentId) ??
      (b.costComponentId === PT_SYNTHETIC_ID ? ptSynthetic : undefined);
    if (!master) return { ...b, contractOverride: false };
    return { ...buildEmployerItem(master), roundOff: b.roundOff, unroundedAmount: null, contractOverride: false };
  };

  const removeDeduction = (line: unknown) => {
    setDeductions((prev) => prev.filter((b) => b !== line));
  };

  const buildEmployerItem = (c: CostComponentOption): BenefitItem => {
    const item: BenefitItem = {
      costComponentId: c.id,
      name: c.name,
      calcType: c.calcType,
      percentage: c.percentage,
      baseComponents: c.baseComponents,
      capAmount: c.capAmount,
      capFlatAmount: c.capFlatAmount,
      amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
      state: c.state,
      deductionCalcType: c.deductionCalcType,
      fixedCalcMethod: c.fixedCalcMethod,
      fixedDutyComponents: c.fixedDutyComponents,
      fixedDutyDivisor: c.fixedDutyDivisor,
      formulaMode: c.formulaMode ?? null,
      formulaExpression: c.formulaExpression ?? null,
      formulaVersion: c.formulaVersion ?? null,
    };
    const hasF = hasConfiguredFormula(item);
    if (item.calcType === "percentage" || hasF) {
      const l = (s: string) => s.trim().toLowerCase();
      const refsCtc = item.baseComponents.some(
        (x) => l(x.label) === "ctc" || l(x.label) === "total ctc",
      );
      item.amount = computeBenefitAmount(
        item,
        components,
        benefits,
        allowanceTypes,
        refsCtc ? employerContributions : [],
      );
    }
    return item;
  };

  const addEmployerContribution = (c: CostComponentOption) => {
    const item = buildEmployerItem(c);
    preserveDialogScroll(() => {
      setEmployerContributions((prev) => [...prev, item]);
      setEmployerQuery("");
      setEmployerPickerOpen(false);
    });
  };

  const updateEmployerAmount = (target: unknown, amount: number) => {
    setEmployerContributions((prev) =>
      recomputeEmployerList(
        prev.map((b) => (b === target ? (isComputedLine(b) ? asContractManualAmount(b, amount) : withManualAmount(b, amount)) : b)),
      ),
    );
  };

  const applyEmployerLineRule = (target: BenefitItem, next: BenefitItem) => {
    preserveDialogScroll(() => {
      setEmployerContributions((prev) => recomputeEmployerList(prev.map((b) => (b === target ? next : b))));
      setRuleEditKey(null);
    });
  };

  const resetEmployerLine = (target: BenefitItem) => {
    preserveDialogScroll(() => {
      setEmployerContributions((prev) =>
        recomputeEmployerList(prev.map((b) => (b === target ? lineFromMaster(b) : b))),
      );
      setRuleEditKey(null);
    });
  };

  const removeEmployerContribution = (line: unknown) => {
    setEmployerContributions((prev) => prev.filter((b) => b !== line));
  };

  // ---- Billing add-ons (Reliever charges / Management fee) -----------------
  // These are picked as a single choice each (multiple masters can exist), and
  // are stored alongside employer contributions so all downstream calculation
  // and persistence keeps working unchanged.
  const relieverMasters = useMemo(
    () => costComponents.filter((c) => isRelieverLine(c)),
    [costComponents],
  );
  const mgmtFeeMasters = useMemo(
    () => costComponents.filter((c) => isMgmtFeeLine(c)),
    [costComponents],
  );
  const selectedRelieverId =
    employerContributions.find((b) => isRelieverLine(b))?.costComponentId ?? "";
  const selectedMgmtFeeId =
    employerContributions.find((b) => isMgmtFeeLine(b))?.costComponentId ?? "";

  // The card must display exactly what the Salary Breakdown row / Billing Rate
  // uses: a custom or plain-fixed add-on keeps its entered amount, anything
  // formula-driven is recomputed live against the current Total CTC instead of
  // showing a stale saved figure.
  const liveAddOnAmount = (kind: "reliever" | "mgmt", item: BenefitItem): number => {
    // Same evaluation as billing (lib refreshBillingAddOns): a line without a formula
    // keeps its amount, a formula line is evaluated against the live Total CTC.
    const resource = { components, benefits, employerContributions };
    if (kind === "reliever") return libLiveAddOnAmount(item, resource, []);
    const relievers = employerContributions
      .filter(isRelieverLine)
      .map((r) => ({ ...r, amount: libLiveAddOnAmount(r, resource, []) }));
    return libLiveAddOnAmount(item, resource, relievers);
  };

  const toggleAddOnRoundOff = (kind: "reliever" | "mgmt") => {
    const match = kind === "reliever" ? isRelieverLine : isMgmtFeeLine;
    preserveDialogScroll(() => {
      setEmployerContributions((prev) =>
        prev.map((b) => {
          if (!match(b)) return b;
          const computed = isComputedLine(b);
          const next = toggleLineRoundOff(b, computed);
          return computed ? { ...next, amount: liveAddOnAmount(kind, next) } : next;
        }),
      );
    });
  };


  const setBillingAddOn = (kind: "reliever" | "mgmt", componentId: string) => {
    const match = kind === "reliever" ? isRelieverLine : isMgmtFeeLine;
    preserveDialogScroll(() => {
      setRuleEditKey(null);
      setBenefits((prev) => prev.filter((b) => !match(b)));
      setEmployerContributions((prev) => {
        const rest = prev.filter((b) => !match(b));
        if (componentId === "__none__") return rest;
        if (
          (componentId === CUSTOM_MANAGEMENT_FEE_ID && kind === "mgmt") ||
          (componentId === CUSTOM_RELIEVER_ID && kind === "reliever")
        ) {
          const isCustomMgmt = kind === "mgmt";
          const previousAmount =
            prev.find(isCustomMgmt ? isMgmtFeeLine : isRelieverLine)?.amount ?? 0;
          return [
            ...rest,
            {
              costComponentId: isCustomMgmt ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID,
              name: isCustomMgmt ? "Custom Management Fee" : "Custom Reliever Charges",
              calcType: "fixed",
              percentage: 0,
              baseComponents: [],
              capAmount: null,
              capFlatAmount: null,
              amount: Number(previousAmount) || 0,
              state: "Custom fixed amount",
              formulaMode: null,
              formulaExpression: null,
              formulaVersion: null,
            },
          ];
        }
        const master = costComponents.find((c) => c.id === componentId);
        if (!master) return rest;
        return [...rest, buildEmployerItem(master)];
      });
    });
  };

  // ---- Place a reliever / management fee anywhere (owner, 15-Dec) --------------
  // By default they are billing add-ons after Total CTC. "Place in" moves the line into
  // earnings (counts in gross), employer contributions or deductions as an ORDINARY line
  // (billingAddOn: false): payroll, invoice and finance then count it like any line there.
  // A formula built on Total CTC / billing rate cannot sit inside gross, so it becomes its
  // current amount (✎ gives it a new formula). "Move back" returns it to the add-on slot.
  type AddOnPlace = "earnings" | "employer" | "deductions";
  const addOnKindOf = (l: { name?: unknown }) =>
    isMgmtFeeLine({ name: l.name }) ? "mgmt" : isRelieverLine({ name: l.name }) ? "reliever" : null;
  const placedAddOn = (kind: "reliever" | "mgmt"): { line: ResourceComponent | BenefitItem; place: AddOnPlace } | null => {
    const hit = <T extends { name?: unknown; billingAddOn?: boolean }>(arr: T[]) => arr.find((l) => l.billingAddOn === false && addOnKindOf(l) === kind);
    const c = hit(components); if (c) return { line: c, place: "earnings" };
    const e = hit(employerContributions); if (e) return { line: e, place: "employer" };
    const d = hit(deductions); if (d) return { line: d, place: "deductions" };
    return null;
  };
  const PLACE_LABEL: Record<AddOnPlace, string> = { earnings: "Earnings (in gross)", employer: "Employer contributions", deductions: "Deductions" };
  const placeAddOn = (kind: "reliever" | "mgmt", place: AddOnPlace) => {
    const match = kind === "reliever" ? isRelieverLine : isMgmtFeeLine;
    const item = employerContributions.find((b) => match(b));
    if (!item) return;
    const amount = Math.round((isComputedLine(item) ? liveAddOnAmount(kind, item) : Number(item.amount) || 0) * 100) / 100;
    const keepFormula = hasConfiguredFormula(item) && !formulaReferencesBillingBase(item.formulaExpression);
    const placed: BenefitItem = {
      ...item,
      amount,
      billingAddOn: false,
      ...(keepFormula ? {} : { calcType: "fixed" as const, percentage: 0, formulaMode: null, formulaExpression: null, formulaVersion: null }),
    };
    preserveDialogScroll(() => {
      setRuleEditKey(null);
      setEmployerContributions((prev) => {
        const rest = prev.filter((b) => b !== item);
        return place === "employer" ? [...rest, placed] : rest;
      });
      if (place === "earnings") {
        setComponents((prev) => [...prev, {
          allowanceId: placed.costComponentId || `placed-${kind}`,
          costComponentId: placed.costComponentId,
          name: placed.name,
          amount,
          includeInOt: false,
          formulaMode: placed.formulaMode ?? null,
          formulaExpression: placed.formulaExpression ?? null,
          formulaVersion: placed.formulaVersion ?? null,
          roundOff: placed.roundOff,
          billingAddOn: false,
        }]);
      }
      if (place === "deductions") setDeductions((prev) => [...prev, placed]);
    });
  };
  /** Move any billing line to another section (earnings / employer contributions / deductions). */
  const moveBillingLine = (from: LineSection | "benefits", line: ResourceComponent | BenefitItem, to: LineSection) => {
    const fromSection: LineSection = from === "benefits" ? "components" : from;
    if (fromSection === to) return;
    const moved = moveLineToSection(line, to, Number(line.amount) || 0);
    preserveDialogScroll(() => {
      setRuleEditKey(null);
      if (from === "components") setComponents((p) => p.filter((x) => x !== line));
      if (from === "benefits") setBenefits((p) => p.filter((x) => x !== line));
      if (from === "deductions") setDeductions((p) => p.filter((x) => x !== line));
      if (from === "employerContributions") setEmployerContributions((p) => p.filter((x) => x !== line));
      if (to === "components") setComponents((p) => [...p, moved as ResourceComponent]);
      if (to === "deductions") setDeductions((p) => [...p, moved as BenefitItem]);
      if (to === "employerContributions") setEmployerContributions((p) => [...p, moved as BenefitItem]);
    });
  };

  const returnAddOn = (kind: "reliever" | "mgmt") => {
    const found = placedAddOn(kind);
    if (!found) return;
    const { line, place } = found;
    const { billingAddOn: _flag, allowanceId: _a, includeInOt: _o, ...rest } = line as BenefitItem & { allowanceId?: string; includeInOt?: boolean };
    const defaults = { calcType: "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null };
    const back = { ...defaults, ...(rest as Partial<BenefitItem>) } as BenefitItem;
    preserveDialogScroll(() => {
      if (place === "earnings") setComponents((prev) => prev.filter((c) => c !== line));
      if (place === "deductions") setDeductions((prev) => prev.filter((d) => d !== line));
      setEmployerContributions((prev) => [...prev.filter((b) => b !== line && !(kind === "reliever" ? isRelieverLine(b) : isMgmtFeeLine(b))), back]);
    });
  };

  // Unchanged lines are saved exactly as they were loaded (no silent ESI refill).
  const savedEsiLines = resolveStatutoryEsiLines({ components, benefits, deductions, employerContributions }, linesEdited());
  /** Salary structure as payroll will pay it (formulas worked out, statutory ESI live). */
  const salarySettled = useMemo(
    () => (salaryLines && !isWages ? settleSalaryLines(salaryLines, allowanceTypes) : null),
    [salaryLines, allowanceTypes, isWages],
  );
  const salarySaved = () => ({
    components,
    benefits,
    deductions,
    employerContributions: savedEsiLines.employerContributions,
    salaryStructure: salarySettled ? salarySettled.lines : null,
  });

  const handleSubmit = () => {
    if (!isWages && !designationId) {
      toast.error("Select a designation");
      return;
    }
    if (!isWages && !serviceTypeId) {
      toast.error("Select a service type");
      return;
    }
    if (!payrollDayBaseId) {
      toast.error("Please select Payroll Days");
      return;
    }
    const q = isWages ? 1 : parseInt(quantity, 10);
    if (!q || q < 1) {
      toast.error("Quantity must be at least 1");
      return;
    }
    const saved = salarySaved();
    onSubmit({
      id: initial?.id,
      designationId,
      roleKey: roleKey || null,
      serviceTypeId,
      quantity: q,
      shiftHours: normShift(Number.parseInt(shiftHours, 10)),
      components: saved.components,
      payrollDayBaseId: payrollDayBaseId || null,
      billingDayBaseId: billingDayBaseId || null,
      invoicePresentCap,
      benefits: saved.benefits,
      deductions: saved.deductions,
      // Store the employer statutory ESI amount the editor shows, so the saved (billed)
      // figure always equals the figure on screen.
      employerContributions: saved.employerContributions,
      roundOffFinal,
      roundOffTotals: roundTotals,
      otMultiplier: Number(otMultiplier) > 0 ? Number(otMultiplier) : 1,
      otBasis,
      otFormula: otBasis === "formula" ? otFormula : "",
      otHourlyRate: otBasis === "hourly" ? Number(otHourlyRate) || 0 : null,
      otHourlyEsic: otBasis === "hourly" ? Number(otHourlyEsic) || 0 : null,
      otEsi: otEsi?.enabled ? otEsi : null,
      invoiceEdRateFormula: invoiceEdRateFormula.trim() || null,
      invoiceDayRateFormula: invoiceDayRateFormula.trim() || null,
      invoiceEdPerHour,
      invoiceEdLabel: invoiceEdLabel.trim() || null,
      salaryStructure: saved.salaryStructure,
      experienceBand: experienceBandLoaded ? experienceBand || null : undefined,
      experiencePairDesignationId: experienceBand ? experiencePairDesignationId || null : null,
    });
  };

  // Inline mode: no Save button — every edit is pushed up immediately.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (!inline || !onChangeRef.current || resourceBaselineSnapshot === "") return;
    if (currentResourceSnapshot === resourceBaselineSnapshot) return;
    const saved = salarySaved();
    onChangeRef.current({
      id: initial?.id,
      designationId,
      roleKey: roleKey || null,
      serviceTypeId,
      quantity: isWages ? 1 : parseInt(quantity, 10) || 1,
      shiftHours: normShift(Number.parseInt(shiftHours, 10)),
      components: saved.components,
      payrollDayBaseId: payrollDayBaseId || null,
      billingDayBaseId: billingDayBaseId || null,
      invoicePresentCap,
      benefits: saved.benefits,
      deductions: saved.deductions,
      // Store the employer statutory ESI amount the editor shows, so the saved (billed)
      // figure always equals the figure on screen.
      employerContributions: saved.employerContributions,
      roundOffFinal,
      roundOffTotals: roundTotals,
      otMultiplier: Number(otMultiplier) > 0 ? Number(otMultiplier) : 1,
      otBasis,
      otFormula: otBasis === "formula" ? otFormula : "",
      otHourlyRate: otBasis === "hourly" ? Number(otHourlyRate) || 0 : null,
      otHourlyEsic: otBasis === "hourly" ? Number(otHourlyEsic) || 0 : null,
      otEsi: otEsi?.enabled ? otEsi : null,
      invoiceEdRateFormula: invoiceEdRateFormula.trim() || null,
      invoiceDayRateFormula: invoiceDayRateFormula.trim() || null,
      invoiceEdPerHour,
      invoiceEdLabel: invoiceEdLabel.trim() || null,
      salaryStructure: saved.salaryStructure,
      experienceBand: experienceBandLoaded ? experienceBand || null : undefined,
      experiencePairDesignationId: experienceBand ? experiencePairDesignationId || null : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inline, currentResourceSnapshot]);

  const totalBenefits = benefits.reduce((s, b) => s + (Number(b.amount) || 0), 0);

  // One calculation for every total on this screen — the same one the resource list
  // and invoices use (contractEditorTotals → contractBillingTotals), so the figure
  // inside a role can never differ from the figure outside.
  const editorTotals = contractEditorTotals({
    components,
    benefits,
    deductions,
    employerContributions,
    roundOffFinal,
    roundOffTotals: roundTotals,
  }, { liveEsi: linesEdited() });
  const esiEmployeeAmount = editorTotals.esiEmployeeAmount;
  const esiEmployerAmount = editorTotals.esiEmployerAmount;
  const totalDeductions = editorTotals.deductions;
  const totalEmployer = editorTotals.employer;

  const selectedDesignation = designations.find((d) => d.id === designationId);

  const summaryGross = editorTotals.gross;
  const summaryDeductions = editorTotals.deductions;
  const summaryNetPayable = editorTotals.net;
  const summaryEmployer = editorTotals.employer;
  const summaryTotalCtc = editorTotals.ctc;
  const summaryReliever = editorTotals.reliever;
  const summaryBillingRate = editorTotals.billing;
  const summaryMgmtFee = editorTotals.mgmtFee;
  const summaryFinalRaw = editorTotals.finalRaw;
  const summaryFinal = editorTotals.final;

  // ---- Two structures: Billing (invoice) | Salary (payroll) ----------------------
  const { canUnlessDenied } = useCurrentPermissions();
  const canEditSalary = !readOnly && !isWages && canUnlessDenied("contracts", "salary_structure", "edit");
  const gridCols = isWages ? 3 : 4;
  // No salary structure = nothing for payroll to pay (never the billing figures).
  const salaryGross = salarySettled ? salarySettled.gross : 0;
  const salaryNet = salarySettled ? salarySettled.net : 0;
  const salaryCost = salarySettled ? salarySettled.cost : 0;
  const salaryWarnings: string[] = [];
  if (salaryLines && !isWages) {
    for (const l of [...salaryLines.components, ...salaryLines.benefits, ...salaryLines.deductions, ...salaryLines.employerContributions]) {
      if (hasConfiguredFormula(l as BenefitItem) && !validateExpression(String(l.formulaExpression ?? "")).ok) {
        salaryWarnings.push(`${standardPayItemName(l.name)}: the salary formula is not valid.`);
      }
    }
    if (salaryCost > summaryFinal && summaryFinal > 0) salaryWarnings.push("Salary cost is higher than the final billing rate.");
  }
  const salaryUsed = (section: "components" | "deductions" | "employerContributions") =>
    new Set(((salaryLines?.[section] ?? []) as { allowanceId?: string; costComponentId?: string }[]).map((l) => l.allowanceId ?? l.costComponentId ?? ""));
  const salaryEarningOptions = allowanceTypes
    .filter((a) => !salaryUsed("components").has(a.id) && !isHiddenAllowanceChoice(a.name))
    .map((a) => ({
      id: a.id,
      title: standardPayItemName(a.shortName || a.displayName || a.name),
      hint: a.name,
      make: (): ResourceComponent => ({
        allowanceId: a.id,
        name: a.shortName || a.displayName,
        amount: 0,
        includeInOt: a.includeInOt !== false,
        formulaMode: a.formulaMode ?? null,
        formulaExpression: a.formulaExpression ?? null,
        formulaVersion: a.formulaVersion ?? null,
        fixedCalcMethod: a.fixedCalcMethod ?? "flat",
        fixedDutyComponents: a.fixedDutyComponents ?? [],
        fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
      }),
    }));
  // Reliever / management fee as an earning (counts in salary gross).
  const salaryAddOnEarningOptions = costComponents
    .filter((c) => (isRelieverLine(c) || isMgmtFeeLine(c)) && !salaryUsed("components").has(c.id))
    .map((c) => ({
      id: c.id,
      title: c.name,
      hint: "reliever / fee as an earning",
      make: (): ResourceComponent => {
        const keep = !formulaReferencesBillingBase(c.formulaExpression);
        return {
          allowanceId: c.id,
          costComponentId: c.id,
          name: c.name,
          amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
          includeInOt: false,
          formulaMode: keep ? c.formulaMode ?? null : null,
          formulaExpression: keep ? c.formulaExpression ?? null : null,
          formulaVersion: keep ? c.formulaVersion ?? null : null,
          billingAddOn: false,
        };
      },
    }));
  const costLine = (c: CostComponentOption): BenefitItem => ({
    costComponentId: c.id,
    name: c.name,
    calcType: c.calcType,
    percentage: c.percentage,
    baseComponents: c.baseComponents,
    capAmount: c.capAmount,
    capFlatAmount: c.capFlatAmount,
    amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
    state: c.state,
    deductionCalcType: c.deductionCalcType,
    fixedCalcMethod: c.fixedCalcMethod,
    fixedDutyComponents: c.fixedDutyComponents,
    fixedDutyDivisor: c.fixedDutyDivisor,
    formulaMode: c.formulaMode ?? null,
    formulaExpression: c.formulaExpression ?? null,
    formulaVersion: c.formulaVersion ?? null,
  });
  // Reliever / management fee may sit in any salary section as an ORDINARY line
  // (billingAddOn: false); a Total CTC / billing-rate formula cannot apply there.
  const addOnMasters = costComponents.filter((c) => isRelieverLine(c) || isMgmtFeeLine(c));
  const asPlacedLine = (c: CostComponentOption): BenefitItem => {
    const line = costLine(c);
    return formulaReferencesBillingBase(line.formulaExpression)
      ? { ...line, billingAddOn: false, calcType: "fixed", percentage: 0, formulaMode: null, formulaExpression: null, formulaVersion: null }
      : { ...line, billingAddOn: false };
  };
  const salaryDeductionOptions = [
    ...costComponents.filter((c) => c.party !== "employer" && !isRelieverLine(c) && !isMgmtFeeLine(c)),
    ptSynthetic,
  ]
    .filter((c) => !salaryUsed("deductions").has(c.id))
    .map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: c.state && c.state !== "N/A" ? c.state : undefined, make: () => costLine(c) }))
    .concat(addOnMasters.filter((c) => !salaryUsed("deductions").has(c.id)).map((c) => ({ id: c.id, title: c.name, hint: "reliever / fee as a deduction", make: () => asPlacedLine(c) })));
  const salaryEmployerOptions = costComponents
    .filter((c) => c.party !== "employee" && !isRelieverLine(c) && !isMgmtFeeLine(c) && !salaryUsed("employerContributions").has(c.id))
    .map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: c.state && c.state !== "N/A" ? c.state : undefined, make: () => costLine(c) }))
    .concat(addOnMasters.filter((c) => !salaryUsed("employerContributions").has(c.id)).map((c) => ({ id: c.id, title: c.name, hint: "reliever / fee as a contribution", make: () => asPlacedLine(c) })));
  // Tick a billing line to copy it (same formula) into the salary structure; untick removes it.
  const showSalaryTick = !isWages;
  // Same line = same pay-item name (ids differ between master-filled billing and copied salary).
  const salaryKeyOf = (l: { allowanceId?: string | null; costComponentId?: string | null; name?: string }) =>
    standardPayItemName(String(l.name ?? "")).trim().toLowerCase().replace(/\s+/g, " ");
  const inSalary = (section: keyof SalaryLines, l: ResourceComponent | BenefitItem) =>
    !!salaryLines && (salaryLines[section] as (ResourceComponent | BenefitItem)[]).some((x) => salaryKeyOf(x) === salaryKeyOf(l));
  const billingOf = (section: keyof SalaryLines): (ResourceComponent | BenefitItem)[] =>
    section === "components" ? components : section === "benefits" ? benefits : section === "deductions" ? deductions : employerContributions;
  const copyLine = <L extends ResourceComponent | BenefitItem>(l: L): L =>
    ("costComponentId" in l ? cloneBenefitItem(l as BenefitItem) : { ...l, amount: Number(l.amount) || 0 }) as L;
  /** The salary copy of one billing line, normalised exactly like "Copy billing to salary". */
  const freshOf = (section: keyof SalaryLines, l: ResourceComponent | BenefitItem): ResourceComponent | BenefitItem =>
    (salaryLinesFromBilling({ components: [], benefits: [], deductions: [], employerContributions: [], [section]: [l] } as SalaryLines, () => true)[section] as (ResourceComponent | BenefitItem)[])[0] ?? copyLine(l);
  const linkLine = (section: keyof SalaryLines, l: ResourceComponent | BenefitItem) =>
    salaryLinkRef.current.set(`${section}|${salaryKeyOf(l)}`, lineFingerprint(l));
  const setInSalary = (section: keyof SalaryLines, l: ResourceComponent | BenefitItem, on: boolean) => {
    preserveDialogScroll(() =>
      setSalaryLines((prev) => {
        const base: SalaryLines = prev ?? { components: [], benefits: [], deductions: [], employerContributions: [] };
        const current = base[section] as (ResourceComponent | BenefitItem)[];
        const key = salaryKeyOf(l);
        const billingKeys = billingOf(section).map(salaryKeyOf);
        // Keep billing order: billing lines that are (or now become) in salary, then salary-only lines.
        const ordered = billingOf(section)
          .filter((b) => (salaryKeyOf(b) === key ? on : current.some((x) => salaryKeyOf(x) === salaryKeyOf(b))))
          .map((b) => {
            const have = current.find((x) => salaryKeyOf(x) === salaryKeyOf(b));
            if (have) return have;
            const copy = freshOf(section, b);
            linkLine(section, copy);
            return copy;
          });
        const extra = current.filter((x) => !billingKeys.includes(salaryKeyOf(x)));
        const next = { ...base, [section]: [...ordered, ...extra] } as SalaryLines;
        const empty = next.components.length + next.benefits.length + next.deductions.length + next.employerContributions.length === 0;
        return empty ? null : next;
      }),
    );
  };
  // A billing line added in the editor is copied into salary by default (same formula, then independent).
  useEffect(() => {
    const seen = seenBillingRef.current;
    if (!seen || isWages) return;
    // Until the opened role's own lines are in state, ignore (a previous role's lines must never be copied).
    if (seenBillingBaseRef.current) {
      if (components !== seenBillingBaseRef.current) return;
      seenBillingBaseRef.current = null;
      return;
    }
    const billingNow: SalaryLines = { components, benefits, deductions, employerContributions };
    const added: [keyof SalaryLines, ResourceComponent | BenefitItem][] = [];
    for (const section of ["components", "benefits", "deductions", "employerContributions"] as const) {
      for (const l of billingNow[section] as (ResourceComponent | BenefitItem)[]) {
        const k = `${section}|${salaryKeyOf(l)}`;
        // Management fee stays billing-only (margin, not a salary cost).
        if (!seen.has(k)) { seen.add(k); if (!isMgmtFeeLine(l)) added.push([section, l]); }
      }
    }
    if (!canEditSalary) return;
    const links = salaryLinkRef.current;
    setSalaryLines((prev) => {
      let changed = false;
      const next: SalaryLines = prev ? { ...prev } : { components: [], benefits: [], deductions: [], employerContributions: [] };
      for (const [section, l] of added) {
        const list = next[section] as (ResourceComponent | BenefitItem)[];
        if (!list.some((x) => salaryKeyOf(x) === salaryKeyOf(l))) {
          const copy = freshOf(section, l);
          links.set(`${section}|${salaryKeyOf(copy)}`, lineFingerprint(copy));
          (next as Record<string, unknown>)[section] = [...list, copy];
          changed = true;
        }
      }
      // Linked salary lines follow their billing line (amount, formula, rounding…) until changed in salary.
      for (const section of ["components", "benefits", "deductions", "employerContributions"] as const) {
        const list = next[section] as (ResourceComponent | BenefitItem)[];
        let touched = false;
        const synced = list.flatMap((x): (ResourceComponent | BenefitItem)[] => {
          const k = `${section}|${salaryKeyOf(x)}`;
          const link = links.get(k);
          if (link == null || lineFingerprint(x) !== link) return [x]; // not a copy, or edited in salary
          const b = (billingNow[section] as (ResourceComponent | BenefitItem)[]).find((y) => salaryKeyOf(y) === salaryKeyOf(x));
          if (!b) { links.delete(k); seen.delete(k); touched = true; return []; } // billing line removed → its untouched copy goes too
          const fresh = { ...freshOf(section, b) } as ResourceComponent | BenefitItem;
          // Keep the salary-only payout cycle the copy already has.
          if ((x as { payout?: unknown }).payout !== undefined) (fresh as { payout?: unknown }).payout = (x as { payout?: unknown }).payout;
          const f = lineFingerprint(fresh);
          if (f === link) return [x];
          links.set(k, f);
          touched = true;
          return [fresh];
        });
        if (touched) { (next as Record<string, unknown>)[section] = synced; changed = true; }
      }
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [components, benefits, deductions, employerContributions]);
  const salaryTick = (section: keyof SalaryLines, l: ResourceComponent | BenefitItem) =>
    showSalaryTick ? (
      <td className="px-2 py-1.5 text-center" data-label="In salary">
        <input
          type="checkbox"
          className="h-4 w-4 cursor-pointer accent-sky-600 disabled:cursor-default"
          checked={inSalary(section, l)}
          disabled={!canEditSalary || (isMgmtFeeLine(l) && !inSalary(section, l))}
          onChange={(e) => setInSalary(section, l, e.target.checked)}
          aria-label={`Use ${standardPayItemName(l.name)} in the salary structure`}
          title={isMgmtFeeLine(l) && !inSalary(section, l) ? "Management fee is margin — billed to the client only, never a salary cost"
            : inSalary(section, l) ? "In the salary structure — untick to remove it there" : "Tick to copy into the salary structure (same formula)"}
        />
      </td>
    ) : null;
  const copyAllToSalary = () =>
    preserveDialogScroll(() =>
      setSalaryLines(() => {
        const all = salaryLinesFromBilling({ components, benefits, deductions, employerContributions }, () => true);
        salaryLinkRef.current = linkSalaryLines(all, payKey);
        return all;
      }),
    );

  const dayBaseHint = (p: { method: string; fixedDays?: number | null; weeklyOffTopUp?: boolean }) =>
    p.weeklyOffTopUp
      ? p.method === "actual_minus_days"
        ? `Days minus ${p.fixedDays ?? 4} (30 → 26, 31 → 27); a month with 5 Sundays gets 1 Sunday as P; above that = OT`
        : `Fixed ${p.fixedDays ?? 26} days; in a short month Sundays fill up to ${p.fixedDays ?? 26} (reliever's Sunday = Extra Duty)`
      : p.method === "fixed_days"
      ? `Fixed ${p.fixedDays ?? 26} days`
      : p.method === "fixed_annual_average"
        ? "Fixed 30.4166 days"
        : p.method === "actual_minus_weekly_off"
          ? "Actual − weekly off"
          : p.method === "actual_minus_days"
            ? `Actual days − ${p.fixedDays ?? 0} (31-day month = ${31 - (p.fixedDays ?? 0)}, 30-day = ${30 - (p.fixedDays ?? 0)})`
            : "Actual days in month";
  const costOptionHint = (c: CostComponentOption) =>
    (c.description
      ? c.description
      : hasConfiguredFormula(c) || c.calcType === "percentage"
        ? previewLineHint(c as unknown as BenefitItem).replace(/^@ /, "")
        : c.amount != null && c.amount > 0
          ? `Fixed ₹${c.amount.toLocaleString("en-IN")}`
          : "Fixed amount (manual)") + (!c.description && c.state && c.state !== "N/A" ? ` · ${c.state}` : "");
  const lineRuleText = (b: BenefitItem) =>
    hasConfiguredFormula(b)
      ? describeFormulaItem(b)
      : b.calcType === "percentage"
        ? isStatutoryEsi(b)
          ? `${b.percentage}% · ${ESI_CONTRACT_NOTE}`
          : `${b.percentage}% of ${b.baseComponents.map((x, i) => (i === 0 ? x.label : `${x.operator} ${x.label}`)).join(" ") || "—"}${b.capAmount ? ` · cap ₹${b.capAmount.toLocaleString("en-IN")}` : ""}`
        : /management\s*fee/i.test(b.name)
          ? "Prorated by T Days"
          : "Fixed amount";
  const gridPicker = (o: {
    open: boolean; setOpen: (v: boolean) => void; query: string; setQuery: (v: string) => void;
    placeholder: string; empty: string; label: string; keyStr?: string;
    items: { id: string; title: string; hint?: string }[]; onPick: (id: string) => void;
  }) => (
    <Popover open={o.open} onOpenChange={o.setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs">
          <Plus className="mr-1 h-3.5 w-3.5" /> {o.label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end" onOpenAutoFocus={(e) => e.preventDefault()}>
        <Command key={o.keyStr} shouldFilter={false}>
          <CommandInput autoFocus placeholder={o.placeholder} value={o.query} onValueChange={o.setQuery} />
          <CommandList className="max-h-64 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
            <CommandEmpty>{o.empty}</CommandEmpty>
            <CommandGroup>
              {o.items.map((it) => (
                <CommandItem key={it.id} value={`${it.title} ${it.id}`} onSelect={() => o.onPick(it.id)}>
                  <div className="flex flex-col">
                    <span className="text-sm">{it.title}</span>
                    {it.hint ? <span className="text-[11px] text-muted-foreground">{it.hint}</span> : null}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
  const gridTotalRow = (t: { label: string; value: number; roundKey: string; strong?: boolean }) => (
    <tr className={cn("border-b border-blue-500/20", t.strong ? "bg-blue-500/20" : "bg-blue-500/10")} data-total-row>
      {showSalaryTick ? <td /> : null}
      <td className="px-3 py-2">
        <div className={cn("flex items-center gap-2 text-xs uppercase tracking-wider text-blue-700 dark:text-blue-300", t.strong ? "font-bold" : "font-semibold")}>
          {t.label}
          <RoundOffToggle
            on={!!roundTotals[t.roundKey]}
            label={t.label}
            onToggle={() => preserveDialogScroll(() => setRoundTotals((p) => ({ ...p, [t.roundKey]: !p[t.roundKey] })))}
          />
        </div>
      </td>
      <td className={cn("px-3 py-2 text-right tabular-nums text-foreground", t.strong ? "font-bold" : "font-semibold")}>{fmtGrid(t.value)}</td>
      <td />
    </tr>
  );

  const content = (
        <div className="space-y-4 py-2">
          {/* Role — who and how many */}
          <div className="grid gap-4 sm:grid-cols-3">
            {!isWages && (<>
            <Field label="Designation *">
              <Popover open={designationOpen} onOpenChange={setDesignationOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    className="h-10 w-full justify-between rounded-lg font-normal"
                  >
                    {selectedDesignation ? (
                      <span className="truncate">
                        {selectedDesignation.name}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Select…</span>
                    )}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-[--radix-popover-trigger-width] p-0"
                  align="start"
                  onWheel={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                >
                  <Command shouldFilter={false}>
                    <CommandInput
                      autoFocus
                      placeholder="Search designation…"
                      value={designationQuery}
                      onValueChange={setDesignationQuery}
                    />
                    <CommandList className="max-h-64 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
                      <CommandEmpty>No designation found.</CommandEmpty>
                      <CommandGroup>
                        {filteredDesignations.map((d) => (
                          <CommandItem
                            key={d.id}
                            value={`${d.code} ${d.name} ${d.id}`}
                            onSelect={() => {
                              setDesignationId(d.id);
                              setDesignationQuery("");
                              setDesignationOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                designationId === d.id
                                  ? "opacity-100"
                                  : "opacity-0",
                              )}
                            />
                            <div className="flex flex-col">
                              <span className="text-sm">{d.name}</span>
                              {d.code && (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {d.code}
                                </span>
                              )}
                            </div>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </Field>

            <Field label="Service Type *">
              <SearchSelect
                value={serviceTypeId}
                onChange={setServiceTypeId}
                options={serviceTypes.map((s) => ({ value: s.id, label: s.name }))}
                placeholder="Select"
                searchPlaceholder="Search service type…"
                emptyText="No service type found."
              />
            </Field>

            <Field label="Agreed Deployment *">
              <Input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </Field>

            </>)}
            <Field label="Shift Hours *">
              <Select value={shiftHours} onValueChange={setShiftHours}>
                <SelectTrigger className="h-10 rounded-lg">
                  <SelectValue placeholder="Select shift" />
                </SelectTrigger>
                <SelectContent>
                  <DutyHoursSelectItems current={shiftHours} />
                </SelectContent>
              </Select>
            </Field>
          </div>

          {!isWages && experienceBandLoaded ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Rate by experience">
                <Select value={experienceBand || "__none"} onValueChange={(v) => setExperienceBand(v === "__none" ? "" : (v as "regular" | "increment"))}>
                  <SelectTrigger className="h-10 rounded-lg"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Not by experience</SelectItem>
                    <SelectItem value="regular">Regular (up to the contract's months of service)</SelectItem>
                    <SelectItem value="increment">Increment (after that)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {experienceBand ? (
                <Field label={experienceBand === "regular" ? "Increment designation of this post" : "Regular designation of this post"}>
                  <SearchSelect
                    value={experiencePairDesignationId}
                    onChange={setExperiencePairDesignationId}
                    options={designations.filter((d) => d.id !== designationId).map((d) => ({ value: d.id, label: d.name }))}
                    placeholder="Pick the paired designation"
                    searchPlaceholder="Search designation…"
                    emptyText="No designation found."
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Used only when the contract's "Rates by experience" switch is on: attendance moves to the paired designation by each employee's joining date.
                  </p>
                </Field>
              ) : null}
            </div>
          ) : null}


          {!isWages && (
          <Field label="Access role">
            <SearchSelect
              value={roleKey || "__none"}
              onChange={(v) => setRoleKey(v === "__none" ? "" : v)}
              options={[
                { value: "__none", label: "— None —" },
                ...rolesList.map((r) => ({ value: r.key, label: r.name })),
              ]}
              placeholder="Access role in Radiant (optional)"
              searchPlaceholder="Search role…"
              emptyText="No role found."
            />
          </Field>


          )}

          {/* Key figures: billing (invoice) · salary (payroll) · margin */}
          {!isWages ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {([
                { label: "Billing gross", value: summaryGross },
                { label: "Billing CTC", value: summaryTotalCtc },
                { label: "Final billing rate", value: summaryFinal, tone: "billing" },
                { label: "Salary gross", value: salaryGross },
                { label: "Net pay", value: salaryNet },
                { label: "Salary cost", value: salaryCost, tone: "salary" },
                // Reliever charges are paid to relievers (a cost), so margin = management fee + any salary saving.
                { label: "Margin", value: Math.round((summaryFinal - salaryCost - summaryReliever) * 100) / 100, margin: true },
              ] as { label: string; value: number; tone?: "billing" | "salary"; margin?: boolean }[]).map((t) => (
                <div
                  key={t.label}
                  className={cn(
                    "min-h-[3.75rem] rounded-xl border px-3 py-2",
                    t.tone === "billing" ? "border-primary/40 bg-primary/5" : t.tone === "salary" ? "border-sky-500/40 bg-sky-500/5" : "border-border bg-card",
                    t.margin && (t.value < 0 ? "border-destructive/50 bg-destructive/10" : "border-emerald-500/40 bg-emerald-500/5"),
                  )}
                >
                  <div className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{t.label}</div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-foreground">₹{fmtGrid(t.value)}</div>
                  {t.margin && summaryFinal > 0 ? <div className="text-[10px] text-muted-foreground">{((t.value / summaryFinal) * 100).toFixed(1)}% of billing{summaryReliever > 0 ? " · reliever is cost" : ""}</div> : null}
                </div>
              ))}
            </div>
          ) : null}

          {salaryWarnings.length > 0 ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-100">
              <ul className="list-disc space-y-0.5 pl-4">
                {salaryWarnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            </div>
          ) : null}

          {/* Two structures side by side: Billing (invoice) and Salary (payroll) — no link between them */}
          <div className={cn("grid items-start gap-4", !isWages && "xl:grid-cols-2")}>
          <section className={cn("min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm", isWages ? "border-border" : "border-blue-500/40")} data-billing-structure data-structure="billing">
            {!isWages ? (
              <header className="space-y-2 border-b border-blue-500/30 border-t-4 border-t-blue-500 bg-blue-500/[0.06] px-4 py-3" data-structure-header>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">Billing</span>
                    Billing structure
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">The invoice bills this. Payroll never reads it.</div>
                </div>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <SearchSelect
                    className="h-8 text-xs"
                    value={billingDayBaseId}
                    onChange={(value) => { setBillingDayBaseId(value); if (!value) setInvoicePresentCap(false); }}
                    options={billingDayBases.map((p) => ({ value: p.id, label: p.name, hint: dayBaseHint(p), highlight: p.weeklyOffTopUp ? (p.method === "actual_minus_days" ? "5th Sunday as P" : "Sunday top-up") : undefined }))}
                    placeholder="Billing days: same as payroll"
                    searchPlaceholder="Search billing-days rule…"
                    emptyText="No billing-days rule found."
                  />
                  <label className="flex items-center gap-2 text-[11px] text-muted-foreground" title="Limit invoice Present duties to Billing Days × contract strength">
                    Present limit
                    <Switch
                      aria-label="Limit invoice Present duties by Billing Days times contract strength"
                      checked={invoicePresentCap}
                      disabled={!billingDayBaseId || readOnly}
                      onCheckedChange={setInvoicePresentCap}
                    />
                  </label>
                </div>
                <StructureProofs resourceId={initial?.id} kind="billing" canEdit={!readOnly} compact />
              </header>
            ) : null}
          <div className="min-w-0">
            {/* Fixed columns: the table always fits its panel (long names/formulas end in "…"), never scrolls sideways. */}
            <table className="w-full table-fixed border-collapse text-sm" data-rate-grid>
              <colgroup>
                {showSalaryTick ? <col className="w-24" /> : null}
                <col />
                <col className="w-[13.5rem]" />
                <col className="w-[6.5rem]" />
              </colgroup>
              <thead>
                {showSalaryTick ? (
                  <tr className="border-b border-border text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="px-0 py-1.5 text-center font-semibold text-emerald-700 dark:text-emerald-300" title="Ticked lines are copied into the salary structure">Salary</th>
                    <th className="px-3 py-1.5 text-left font-semibold">Component</th>
                    <th className="px-3 py-1.5 text-right font-semibold">Monthly amount</th>
                    <th />
                  </tr>
                ) : null}
                {isWages ? (
                  <tr className="border-b border-border">
                    <td colSpan={3} className="px-3 py-2">
                      <SearchSelect
                        className="h-8 max-w-sm text-xs"
                        value={payrollDayBaseId}
                        onChange={setPayrollDayBaseId}
                        options={payrollDayBases.map((p) => ({ value: p.id, label: p.name, hint: dayBaseHint(p), highlight: p.weeklyOffTopUp ? (p.method === "actual_minus_days" ? "5th Sunday as P" : "Sunday top-up") : undefined }))}
                        placeholder="Payroll days (required)"
                        searchPlaceholder="Search payroll-days rule…"
                        emptyText="No payroll-days rule found."
                      />
                    </td>
                  </tr>
                ) : null}
              </thead>

              {/* ── Earnings ─────────────────────────────────────────── */}
              <tbody>
                <tr className="bg-muted/40" data-section-row>
                  <td colSpan={gridCols} className="px-3 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Earnings</span>
                      {!readOnly ? gridPicker({
                        open: allowancePickerOpen, setOpen: setAllowancePickerOpen, query: allowanceQuery, setQuery: setAllowanceQuery,
                        placeholder: "Search allowance…", empty: "No more allowances.", label: "Add earning",
                        items: filteredAvailableExtras.map((a) => ({ id: a.id, title: standardPayItemName(a.shortName || a.displayName || a.name), hint: a.name })),
                        onPick: (id) => { const a = availableExtras.find((x) => x.id === id); if (a) addComponent(a); },
                      }) : null}
                    </div>
                  </td>
                </tr>
                {components.length === 0 ? (
                  <tr><td colSpan={gridCols} className="px-3 py-4 text-center text-xs text-muted-foreground">No earnings yet — add Basic, DA, HRA…</td></tr>
                ) : null}
                {components.map((c, ci) => {
                  const name = standardPayItemName(c.name);
                  const fKey = `cf-${c.allowanceId}-${ci}`;
                  return (
                    <Fragment key={`c-${c.allowanceId}-${ci}`}>
                    <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                      {salaryTick("components", c)}
                      <td data-label="Component" className="px-3 py-1.5">
                        <div className="truncate font-medium text-foreground" title={name}>{name}</div>
                        {hasConfiguredFormula(c) ? (
                          <div className="truncate font-mono text-[10px] text-muted-foreground" title={readableFormula(c)}>{readableFormula(c)}</div>
                        ) : (
                          <div className="truncate text-[10px] text-muted-foreground">Fixed amount</div>
                        )}
                        {!readOnly ? <MoveToSelect current="components" label={name} onMove={(to) => moveBillingLine("components", c, to)} /> : null}
                      </td>
                      <td data-label="Amount" className="px-3 py-1.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <RoundOffToggle on={!!c.roundOff} label={name} onToggle={() => toggleComponentRoundOff(c)} />
                          <DecimalAmountInput value={c.amount} className="h-8 w-28" onValueChange={(amount) => updateAmount(c, amount)} />
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        {!readOnly ? (
                          <div className="flex items-center justify-end gap-1">
                            <button type="button" onClick={() => setRuleEditKey((k) => (k === fKey ? null : fKey))} className={cn("grid h-7 w-7 place-items-center rounded-full", ruleEditKey === fKey ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary hover:bg-primary/20")} title="Edit formula" aria-label={`Edit formula for ${name}`}>
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            {c.contractOverride ? (
                              <button type="button" onClick={() => resetComponentLine(c)} className="grid h-7 w-7 place-items-center rounded-full bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300" title="Edited on this contract — reset to the master formula" aria-label={`Reset ${name} to master`}>
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                            <GridMoveButtons label={name} onUp={() => setComponents((p) => moveLine(p, c, -1))} onDown={() => setComponents((p) => moveLine(p, c, 1))} />
                            <button type="button" onClick={() => removeComponent(c)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                    {ruleEditKey === fKey ? (
                      <tr className="border-b border-border/60 bg-muted/10">
                        <td colSpan={gridCols} className="px-3 py-2">
                          <FormulaBox
                            label={name}
                            initial={hasConfiguredFormula(c) ? readableFormula(c) : String(c.amount ?? "")}
                            varNames={Array.from(new Set(components.filter((x) => x !== c).map((x) => slugifyVar(x.name)).filter(Boolean)))}
                            onCancel={() => setRuleEditKey(null)}
                            onApply={(f) => preserveDialogScroll(() => { setComponents((prev) => prev.map((x) => (x === c ? { ...x, formulaMode: "advanced", formulaExpression: f, contractOverride: false } : x))); setRuleEditKey(null); })}
                          />
                        </td>
                      </tr>
                    ) : null}
                    </Fragment>
                  );
                })}
                {benefits.map((b, bi) => {
                  if (isBillingAddOn(b)) return null;
                  const name = standardPayItemName(b.name);
                  return (
                    <tr key={`b-${b.costComponentId}-${bi}`} className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                      {salaryTick("benefits", b)}
                      <td data-label="Component" className="px-3 py-1.5">
                        <div className="truncate font-medium text-foreground" title={name}>{name}</div>
                        <div className="truncate text-[10px] text-muted-foreground">{describeFormulaItem(b)}</div>
                        {!readOnly ? <MoveToSelect current="components" label={name} onMove={(to) => moveBillingLine("benefits", b, to)} /> : null}
                      </td>
                      <td data-label="Amount" className="px-3 py-1.5">
                        <div className="flex items-center justify-end">
                          <DecimalAmountInput value={Number(b.amount) || 0} className="h-8 w-28" onValueChange={(amount) => updateBenefitAmount(b, amount)} />
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        {!readOnly ? (
                          <div className="flex items-center justify-end gap-1">
                            <GridMoveButtons label={name} onUp={() => setBenefits((p) => moveLine(p, b, -1, (x) => !isBillingAddOn(x)))} onDown={() => setBenefits((p) => moveLine(p, b, 1, (x) => !isBillingAddOn(x)))} />
                            <button type="button" onClick={() => removeBenefit(b)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {gridTotalRow({ label: "Gross", value: summaryGross, roundKey: "gross" })}
              </tbody>

              {/* ── Deductions (employee — paid out of salary, not billed) ── */}
              <tbody>
                <tr className="bg-muted/40" data-section-row>
                  <td colSpan={gridCols} className="px-3 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        Deductions <span className="font-normal normal-case tracking-normal">· from the employee, not billed</span>
                      </span>
                      {!readOnly ? gridPicker({
                        open: deductionPickerOpen, setOpen: setDeductionPickerOpen, query: deductionQuery, setQuery: setDeductionQuery,
                        placeholder: "Which deduction would you like to add?", empty: "No more components.", label: "Add deduction", keyStr: deductionOptionsKey,
                        items: filteredAvailableDeductions.map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: costOptionHint(c) })),
                        onPick: (id) => { const c = availableDeductions.find((x) => x.id === id); if (c) addDeduction(c); },
                      }) : null}
                    </div>
                  </td>
                </tr>
                {deductions.length === 0 ? (
                  <tr><td colSpan={gridCols} className="px-3 py-3 text-center text-xs text-muted-foreground">No deductions — add PF, ESIC, PT, LWF…</td></tr>
                ) : null}
                {deductions.map((b, bi) => {
                  const name = standardPayItemName(b.name);
                  const key = `d-${b.costComponentId}-${bi}`;
                  const shown = round2Display(!(b.calcType === "fixed" && !hasConfiguredFormula(b)) && isStatutoryEsi(b) ? esiEmployeeAmount : Number(b.amount) || 0);
                  const amountInput = (
                    <div className="flex items-center justify-end gap-1.5">
                      <RoundOffToggle on={!!b.roundOff} label={name} onToggle={() => toggleDeductionRoundOff(b)} />
                      <DecimalAmountInput value={shown} className="h-8 w-28" onValueChange={(amount) => updateDeductionAmount(b, amount)} />
                    </div>
                  );
                  return (
                    <Fragment key={key}>
                      <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                        {salaryTick("deductions", b)}
                        <td data-label="Component" className="px-3 py-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 truncate font-medium text-foreground" title={name}>{name}</span>
                            {b.state && b.state !== "N/A" ? <span className="rounded bg-secondary px-1 text-[9px] uppercase tracking-wider text-muted-foreground">{b.state}</span> : null}
                            {b.contractOverride ? <ContractOverrideBadge /> : null}
                          </div>
                          {!readOnly ? <MoveToSelect current="deductions" label={name} onMove={(to) => moveBillingLine("deductions", b, to)} /> : null}
                          <div className="truncate text-[10px] text-muted-foreground" title={hasConfiguredFormula(b) ? String(b.formulaExpression ?? "") : undefined}>{lineRuleText(b)}</div>
                        </td>
                        <td data-label="Amount" className="px-3 py-1.5 text-right">{amountInput}</td>
                        <td className="px-2 py-1.5">
                          {!readOnly ? (
                            <div className="flex items-center justify-end gap-1">
                              <LineRuleActions
                                editing={ruleEditKey === key}
                                onToggle={() => setRuleEditKey((k) => (k === key ? null : key))}
                                showReset={!!b.contractOverride}
                                onReset={() => resetDeductionLine(b)}
                                label={name}
                              />
                              <GridMoveButtons label={name} onUp={() => setDeductions((p) => moveLine(p, b, -1))} onDown={() => setDeductions((p) => moveLine(p, b, 1))} />
                              <button type="button" onClick={() => removeDeduction(b)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                      {ruleEditKey === key ? (
                        <tr className="border-b border-border/60 bg-muted/10">
                          <td colSpan={gridCols} className="px-3 py-2">
                            <LineRuleEditor item={b} componentNames={components.map((x) => x.name)} onApply={(next) => applyDeductionLineRule(b, next)} onCancel={() => setRuleEditKey(null)} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {gridTotalRow({ label: "Total deductions", value: summaryDeductions, roundKey: "deductions" })}
                {gridTotalRow({ label: "Net pay", value: summaryNetPayable, roundKey: "net", strong: true })}
              </tbody>

              {/* ── Employer contributions ─────────────────────────────── */}
              <tbody>
                <tr className="bg-muted/40" data-section-row>
                  <td colSpan={gridCols} className="px-3 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        Employer contributions <span className="font-normal normal-case tracking-normal">· billed · salary = actually paid</span>
                      </span>
                      {!readOnly ? gridPicker({
                        open: employerPickerOpen, setOpen: setEmployerPickerOpen, query: employerQuery, setQuery: setEmployerQuery,
                        placeholder: "Which contribution would you like to add?", empty: "No more components.", label: "Add contribution", keyStr: employerOptionsKey,
                        items: filteredAvailableEmployer.map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: costOptionHint(c) })),
                        onPick: (id) => { const c = availableEmployer.find((x) => x.id === id); if (c) addEmployerContribution(c); },
                      }) : null}
                    </div>
                  </td>
                </tr>
                {employerContributions.filter((b) => !isBillingAddOn(b)).length === 0 ? (
                  <tr><td colSpan={gridCols} className="px-3 py-3 text-center text-xs text-muted-foreground">No employer contributions — add ER PF, ER ESIC, Bonus, Gratuity…</td></tr>
                ) : null}
                {employerContributions.map((b, bi) => {
                  if (isBillingAddOn(b)) return null;
                  const name = standardPayItemName(b.name);
                  const key = `e-${b.costComponentId}-${bi}`;
                  const shown = round2Display(!(b.calcType === "fixed" && !hasConfiguredFormula(b)) && isStatutoryEsi(b) ? esiEmployerAmount : Number(b.amount) || 0);
                  return (
                    <Fragment key={key}>
                      <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                        {salaryTick("employerContributions", b)}
                        <td data-label="Component" className="px-3 py-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 truncate font-medium text-foreground" title={name}>{name}</span>
                            {b.state && b.state !== "N/A" ? <span className="rounded bg-secondary px-1 text-[9px] uppercase tracking-wider text-muted-foreground">{b.state}</span> : null}
                            {b.contractOverride ? <ContractOverrideBadge /> : null}
                          </div>
                          {!readOnly ? <MoveToSelect current="employerContributions" label={name} onMove={(to) => moveBillingLine("employerContributions", b, to)} /> : null}
                          <div className="truncate text-[10px] text-muted-foreground" title={hasConfiguredFormula(b) ? String(b.formulaExpression ?? "") : undefined}>{lineRuleText(b)}</div>
                        </td>
                        <td data-label="Amount" className="px-3 py-1.5">
                          <div className="flex items-center justify-end gap-1.5">
                            <RoundOffToggle on={!!b.roundOff} label={name} onToggle={() => toggleEmployerRoundOff(b)} />
                            <DecimalAmountInput value={shown} className="h-8 w-28" onValueChange={(amount) => updateEmployerAmount(b, amount)} />
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          {!readOnly ? (
                            <div className="flex items-center justify-end gap-1">
                              <LineRuleActions
                                editing={ruleEditKey === key}
                                onToggle={() => setRuleEditKey((k) => (k === key ? null : key))}
                                showReset={!!b.contractOverride}
                                onReset={() => resetEmployerLine(b)}
                                label={name}
                              />
                              <GridMoveButtons label={name} onUp={() => setEmployerContributions((p) => moveLine(p, b, -1, (x) => !isBillingAddOn(x)))} onDown={() => setEmployerContributions((p) => moveLine(p, b, 1, (x) => !isBillingAddOn(x)))} />
                              <button type="button" onClick={() => removeEmployerContribution(b)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                      {ruleEditKey === key ? (
                        <tr className="border-b border-border/60 bg-muted/10">
                          <td colSpan={gridCols} className="px-3 py-2">
                            <LineRuleEditor item={b} componentNames={components.map((x) => x.name)} onApply={(next) => applyEmployerLineRule(b, next)} onCancel={() => setRuleEditKey(null)} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {gridTotalRow({ label: "Employer contribution", value: summaryEmployer, roundKey: "employer" })}
                {gridTotalRow({ label: "Total CTC", value: summaryTotalCtc, roundKey: "ctc", strong: true })}
              </tbody>

              {/* ── Billing add-ons (after CTC, billing only) ─────────────── */}
              {!isWages ? (
                <tbody>
                  <tr className="bg-muted/40" data-section-row>
                    <td colSpan={gridCols} className="px-3 py-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        Billing add-ons <span className="font-normal normal-case tracking-normal">· after Total CTC, billing only</span>
                      </span>
                    </td>
                  </tr>
                  {([
                    { kind: "reliever" as const, label: "Reliever charges", masters: relieverMasters, selected: selectedRelieverId },
                    { kind: "mgmt" as const, label: "Management fee", masters: mgmtFeeMasters, selected: selectedMgmtFeeId },
                  ]).map((cfg) => {
                    const item = employerContributions.find((b) => (cfg.kind === "reliever" ? isRelieverLine(b) : isMgmtFeeLine(b)));
                    const key = `addon-${cfg.kind}`;
                    return (
                      <Fragment key={cfg.kind}>
                        <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                          {showSalaryTick ? (item ? salaryTick("employerContributions", item) : <td className="w-10" />) : null}
                          <td data-label="Component" className="px-3 py-1.5">
                            <div className="font-medium text-foreground">{cfg.label}</div>
                            <SearchSelect
                              className="mt-1 h-8 max-w-xs text-xs"
                              value={cfg.selected || "__none__"}
                              onChange={(v) => setBillingAddOn(cfg.kind, v)}
                              options={[
                                { value: "__none__", label: "Not applicable" },
                                ...cfg.masters.map((c) => ({ value: c.id, label: c.name, hint: c.code ?? undefined })),
                                { value: cfg.kind === "mgmt" ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID, label: "Custom amount" },
                              ]}
                              placeholder={`Select ${cfg.label.toLowerCase()}`}
                              searchPlaceholder={`Search ${cfg.label.toLowerCase()}…`}
                              emptyText="Nothing found."
                            />
                            {item ? <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{describeFormulaItem(item)}</div> : null}
                            {(() => {
                              const placed = placedAddOn(cfg.kind);
                              if (placed) {
                                return (
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                                    <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">Placed in {PLACE_LABEL[placed.place]}</span>
                                    {!readOnly ? <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => returnAddOn(cfg.kind)}>Move back to add-ons</button> : null}
                                    {cfg.kind === "reliever" && placed.place !== "deductions" && employerContributions.some((b) => isMgmtFeeLine(b) && /reliev/i.test(String(b.formulaExpression ?? "")))
                                      ? <div className="w-full text-[11px] font-medium text-amber-700 dark:text-amber-300">The management fee formula still adds Reliever Charges on top of Total CTC, which now already includes it — edit the fee formula (✎) if it should count once.</div>
                                      : null}
                                  </div>
                                );
                              }
                              if (!item || readOnly) return null;
                              return (
                                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span>Place in</span>
                                  <select
                                    className="h-7 rounded-md border border-border bg-background px-1.5 text-[11px] text-foreground"
                                    value=""
                                    aria-label={`Place ${cfg.label} in another section`}
                                    onChange={(e) => { const v = e.target.value as AddOnPlace | ""; if (v) placeAddOn(cfg.kind, v); }}
                                  >
                                    <option value="">Billing add-on (after Total CTC)</option>
                                    <option value="earnings">Earnings — counts in gross</option>
                                    <option value="employer">Employer contributions</option>
                                    <option value="deductions">Deductions</option>
                                  </select>
                                </div>
                              );
                            })()}
                          </td>
                          <td data-label="Amount" className="px-3 py-1.5">
                            {item ? (
                              <div className="flex items-center justify-end gap-1.5">
                                <RoundOffToggle on={!!item.roundOff} label={cfg.label} onToggle={() => toggleAddOnRoundOff(cfg.kind)} />
                                {!isComputedLine(item) ? (
                                  <DecimalAmountInput
                                    value={Number(item.roundOff ? item.unroundedAmount ?? item.amount : item.amount) || 0}
                                    className="h-8 w-28"
                                    onValueChange={(amount) => updateEmployerAmount(item, Math.max(0, amount))}
                                  />
                                ) : (
                                  <span className="min-w-[5.5rem] px-2 text-right text-sm tabular-nums">{fmtGrid(liveAddOnAmount(cfg.kind, item))}</span>
                                )}
                              </div>
                            ) : (
                              <div className="text-right text-xs text-muted-foreground">—</div>
                            )}
                          </td>
                          <td className="px-2 py-1.5">
                            {item && !readOnly ? (
                              <div className="flex items-center justify-end gap-1">
                                {item.contractOverride ? <ContractOverrideBadge /> : null}
                                <LineRuleActions
                                  editing={ruleEditKey === key}
                                  onToggle={() => setRuleEditKey((k) => (k === key ? null : key))}
                                  showReset={!!item.contractOverride && cfg.masters.some((m) => m.id === item.costComponentId)}
                                  onReset={() => resetEmployerLine(item)}
                                  label={cfg.label}
                                />
                              </div>
                            ) : null}
                          </td>
                        </tr>
                        {item && ruleEditKey === key ? (
                          <tr className="border-b border-border/60 bg-muted/10">
                            <td colSpan={gridCols} className="px-3 py-2">
                              <LineRuleEditor
                                key={`${cfg.kind}-${item.costComponentId}`}
                                item={item}
                                componentNames={[...components.map((x) => x.name), ...benefits.filter((x) => !isBillingAddOn(x)).map((x) => x.name)]}
                                billingAddOn
                                onApply={(next) => applyEmployerLineRule(item, next)}
                                onCancel={() => setRuleEditKey(null)}
                              />
                            </td>
                          </tr>
                        ) : null}
                        {cfg.kind === "reliever"
                          ? gridTotalRow({ label: "Billing rate", value: summaryBillingRate, roundKey: "billing" })
                          : null}
                      </Fragment>
                    );
                  })}
                  <tr className="border-t-2 border-blue-500/50 bg-blue-500/25" data-total-row>
                    {showSalaryTick ? <td /> : null}
                    <td className="px-3 py-2 font-semibold text-foreground">
                      <div className="flex items-center gap-2">
                        Final billing rate
                        <RoundOffToggle on={roundOffFinal} label="Final billing rate" onToggle={() => preserveDialogScroll(() => setRoundOffFinal((v) => !v))} />
                      </div>
                      {roundOffFinal && summaryFinal !== summaryFinalRaw ? (
                        <div className="text-[10px] font-normal text-muted-foreground">exact ₹{fmtGrid(summaryFinalRaw)}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right text-base font-bold tabular-nums text-foreground">₹{fmtGrid(summaryFinal)}</td>
                    <td />
                  </tr>
                </tbody>
              ) : null}
            </table>
          </div>
          </section>

          {!isWages ? (
            <SalaryStructureCard
              value={salaryLines}
              settled={salarySettled}
              billing={{ components, benefits, deductions, employerContributions }}
              canEdit={canEditSalary}
              earningOptions={[...salaryEarningOptions, ...salaryAddOnEarningOptions]}
              deductionOptions={salaryDeductionOptions}
              employerOptions={salaryEmployerOptions}
              describe={(l) => ("costComponentId" in l ? lineRuleText(l as BenefitItem) : "Fixed amount")}
              onCopyAll={copyAllToSalary}
              addOnMasters={{ reliever: relieverMasters, mgmt: mgmtFeeMasters }}
              buildAddOn={(kind, id, previousAmount) => {
                if (id === "__none__") return null;
                if (id === CUSTOM_MANAGEMENT_FEE_ID || id === CUSTOM_RELIEVER_ID) {
                  const mgmt = kind === "mgmt";
                  return {
                    costComponentId: mgmt ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID,
                    name: mgmt ? "Custom Management Fee" : "Custom Reliever Charges",
                    calcType: "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null,
                    amount: Number(previousAmount) || 0, state: "Custom fixed amount",
                    formulaMode: null, formulaExpression: null, formulaVersion: null,
                  } as BenefitItem;
                }
                const master = costComponents.find((c) => c.id === id);
                return master ? buildEmployerItem(master) : null;
              }}
              onChange={(next) => preserveDialogScroll(() => setSalaryLines(next))}
              header={
                <div className="space-y-2">
                  <SearchSelect
                    className="h-8 text-xs"
                    value={payrollDayBaseId}
                    onChange={setPayrollDayBaseId}
                    options={payrollDayBases.map((p) => ({ value: p.id, label: p.name, hint: dayBaseHint(p), highlight: p.weeklyOffTopUp ? (p.method === "actual_minus_days" ? "5th Sunday as P" : "Sunday top-up") : undefined }))}
                    placeholder="Payroll days (required)"
                    searchPlaceholder="Search payroll-days rule…"
                    emptyText="No payroll-days rule found."
                  />
                  <StructureProofs resourceId={initial?.id} kind="salary" canEdit={canEditSalary} compact />
                </div>
              }
            />
          ) : null}
          </div>

          {/* OT (Extra Duty) rate: which pay lines OT is paid on, multiplier / fixed hourly / formula, invoice-only ED rules. Open by default so it is always found. */}
          <details open className="group rounded-xl border border-border bg-secondary/20">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5">
              <span>
                <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">OT (Extra Duty) rate &amp; invoice-only rules</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  ED on {otBasis === "components" ? "selected components" : otBasis === "gross" ? "Gross" : otBasis === "earned_gross" ? "Earned Gross" : otBasis === "hourly" ? "per-hour rate" : "custom formula"}
                  {otBasis !== "formula" && otBasis !== "hourly" ? ` × ${Number(otMultiplier) > 0 ? Number(otMultiplier) : 1}` : ""}
                  {invoiceDayRateFormula.trim() ? " · invoice day rate set" : ""}
                  {invoiceEdRateFormula.trim() ? " · invoice ED rate set" : ""}
                  {otEsi?.enabled ? " · ESI on ED" : ""}
                </span>
              </span>
              <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-1 pb-1">
          {/* Overtime basis — per-resource selection of wage components */}
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  Extra Duty (ED)
                </h4>
                <p className="text-[11px] text-muted-foreground">
                  Pick which wage components form the ED base for this resource. All wage components are included by default — remove any that shouldn't be paid on extra duty.
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  disabled={components.length === 0}
                  onClick={() => setAllOtComponents(true)}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  disabled={components.length === 0}
                  onClick={() => setAllOtComponents(false)}
                >
                  Clear all
                </Button>
              </div>
            </div>

            {components.length === 0 ? (
              <div className="py-4 text-center text-xs text-muted-foreground">
                Add wage components first — extra duty is calculated from them.
              </div>
            ) : (
              <>
                {otBasis !== "components" ? (
                  <div className="mb-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
                    ED is set to <b>{otBasis === "gross" ? "Gross (full month)" : otBasis === "earned_gross" ? "Earned Gross" : otBasis === "hourly" ? "Custom per-hour rate" : "Custom formula"}</b>, so the ticks below are not used. Choose <b>Selected components</b> in "ED on" to pay ED only on the ticked items.
                  </div>
                ) : components.every((c) => c.includeInOt === false) ? (
                  <div className="mb-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                    No component is ticked — Extra Duty will pay ₹0 for this designation.
                  </div>
                ) : null}
                <div className={cn("grid gap-2 sm:grid-cols-3", otBasis !== "components" && "pointer-events-none opacity-40")}>
                  {components.map((c, idx) => {
                    const on = c.includeInOt !== false;
                    return (
                      <button
                        key={`ot-${idx}-${c.name}`}
                        type="button"
                        onClick={() => toggleOtComponent(idx)}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                          on
                            ? "border-primary/40 bg-primary/10"
                            : "border-border bg-card opacity-60",
                        )}
                        aria-pressed={on}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-foreground">
                            {standardPayItemName(c.name)}
                          </span>
                          <span className="block text-[11px] tabular-nums text-muted-foreground">
                            {Number(c.amount || 0).toFixed(2)}
                          </span>
                        </span>
                        {on ? (
                          <Check className="h-4 w-4 shrink-0 text-primary" />
                        ) : (
                          <Plus className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border pt-3">
                  <span className={cn("text-[11px] text-muted-foreground", otBasis === "hourly" && "hidden")}>
                    {otBasis === "earned_gross" ? "ED per duty = Earned Gross (this month) ÷ payroll days × multiplier · " : ""}
                    ED per duty = {otBasis === "components" ? "ED base" : "Gross"} ÷ payroll days
                    {otDivisorDays ? ` (${otDivisorDays})` : ""}
                    {` × ${Number(otMultiplier) > 0 ? Number(otMultiplier) : 1}`}
                    {otDivisorDays ? ` = ${((otBaseTotal / otDivisorDays) * (Number(otMultiplier) > 0 ? Number(otMultiplier) : 1)).toFixed(2)}` : ""}
                  </span>
                  <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                    ED on
                    <Select value={otBasis} onValueChange={(v) => preserveDialogScroll(() => setOtBasis(v as typeof otBasis))}>
                      <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="components">Selected components</SelectItem>
                        <SelectItem value="gross">Gross (full month)</SelectItem>
                        <SelectItem value="earned_gross">Earned Gross</SelectItem>
                        <SelectItem value="formula">Custom formula</SelectItem>
                        <SelectItem value="hourly">Custom per-hour rate</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                  {otBasis === "formula" ? (
                    <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                      <div className="text-[11px] font-semibold text-muted-foreground">ED rate per duty =</div>
                      <Input
                        className="h-8 font-mono text-xs"
                        value={otFormula}
                        onChange={(e) => setOtFormula(e.target.value)}
                        placeholder="earned_gross / payroll_days * 2"
                      />
                      <div className="flex flex-wrap gap-1">
                        {[
                          ["Earned Gross ×2", "earned_gross / payroll_days * 2"],
                          ["Basic ×2", "basic / payroll_days * 2"],
                          ["Basic + DA ×2", "(basic + da) / payroll_days * 2"],
                          ["Full Gross ×1.5", "fixed_gross / payroll_days * 1.5"],
                        ].map(([label, f]) => (
                          <Button key={label} type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => setOtFormula(f)}>
                            {label}
                          </Button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {[
                          ...components.map((c) => slugifyVar(c.name)).filter(Boolean),
                          "earned_gross", "fixed_gross", "payroll_days", "present",
                          "+", "-", "*", "/", "(", ")",
                        ].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
                          <button key={v} type="button" className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOtFormula((f) => `${f.trimEnd()} ${v}`.trim())}>
                            {v}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Tap a name to add it, or type. Component values are what the employee earned that month; fixed_gross is the full-month wages. Result is paid × ED days.
                      </p>
                    </div>
                  ) : null}
                  {otBasis === "hourly" ? (
                    <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                      <div className="grid gap-2 sm:grid-cols-3">
                        <label className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                          ED rate per hour (₹)
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            className="h-8"
                            value={otHourlyRate}
                            onChange={(e) => setOtHourlyRate(e.target.value)}
                            placeholder="134"
                          />
                        </label>
                        <label className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                          ESIC per hour (₹)
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            className="h-8"
                            value={otHourlyEsic}
                            onChange={(e) => setOtHourlyEsic(e.target.value)}
                            placeholder="5"
                          />
                        </label>
                        <div className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                          Billing rate per hour
                          <div className="flex h-8 items-center rounded-md border border-border bg-muted/50 px-3 text-sm font-semibold tabular-nums text-foreground">
                            ₹{((Number(otHourlyRate) || 0) + (Number(otHourlyEsic) || 0)).toFixed(2)}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Payroll pays the ED rate per hour for each Extra Duty hour (
                        {normShift(Number.parseInt(shiftHours, 10))} h duty = ₹
                        {((Number(otHourlyRate) || 0) * normShift(Number.parseInt(shiftHours, 10))).toFixed(2)}
                        ). The invoice bills ED rate + ESIC per hour.
                      </p>
                    </div>
                  ) : null}
                  <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                    <div className="text-xs font-semibold text-foreground">Invoice day rate (agreed per-duty rate — invoice only, payroll unchanged)</div>
                    <Input
                      className="h-8 font-mono text-xs"
                      value={invoiceDayRateFormula}
                      onChange={(e) => setInvoiceDayRateFormula(e.target.value)}
                      placeholder="Blank = monthly billing ÷ billing days · e.g. the PO rate 545.24"
                    />
                    {invoiceDayRateFormula.trim() && !validateExpression(invoiceDayRateFormula).ok ? (
                      <p className="text-[11px] text-destructive">Formula is not valid.</p>
                    ) : null}
                    <p className="text-[11px] text-muted-foreground">
                      Use when the client pays a flat rate per duty (PO / work order). Every duty bills at this rate; pay lines, payroll and the billing divisor stay as they are. Same variables as the Extra Duty formula.
                    </p>
                  </div>
                  <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                    <div className="text-xs font-semibold text-foreground">Invoice Extra Duty rate (invoice only — payroll unchanged)</div>
                    <Input
                      className="h-8 font-mono text-xs"
                      value={invoiceEdRateFormula}
                      onChange={(e) => setInvoiceEdRateFormula(e.target.value)}
                      placeholder="Blank = usual ED rate · e.g. round(monthly_billing / 26 * 2, 2)"
                    />
                    <div className="flex flex-wrap gap-1">
                      {[
                        ...components.map((c) => slugifyVar(c.name)).filter(Boolean),
                        "ot_wage", "monthly_billing", "billing_days", "round(", ", 2)",
                        "+", "-", "*", "/", "(", ")",
                      ].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
                        <button key={v} type="button" className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setInvoiceEdRateFormula((f) => `${f.trimEnd()} ${v}`.trim())}>
                          {v}
                        </button>
                      ))}
                    </div>
                    {invoiceEdRateFormula.trim() && !validateExpression(invoiceEdRateFormula).ok ? (
                      <p className="text-[11px] text-destructive">Formula is not valid.</p>
                    ) : null}
                    <p className="text-[11px] text-muted-foreground">
                      Per-duty Extra Duty billing rate. ot_wage = pay lines ticked for Extra Duty; monthly_billing = saved monthly billing; billing_days = this line's billing divisor; round(x, 2) rounds to paise.
                    </p>
                    <label className="flex cursor-pointer items-center gap-2 text-xs">
                      <input type="checkbox" checked={invoiceEdPerHour} onChange={(e) => setInvoiceEdPerHour(e.target.checked)} className="h-4 w-4 accent-accent" />
                      Show this designation's Extra Duty per hour on the invoice
                    </label>
                    <Input
                      className="h-8 text-xs"
                      value={invoiceEdLabel}
                      onChange={(e) => setInvoiceEdLabel(e.target.value)}
                      placeholder="Optional Extra Duty line text · {monthly} = monthly rate"
                    />
                  </div>
                  <label className={`${otBasis === "formula" || otBasis === "hourly" ? "hidden" : "flex"} items-center gap-2 text-xs font-semibold text-muted-foreground`}>
                    Multiplier ×
                    <Input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="5"
                      className="h-8 w-20"
                      value={otMultiplier}
                      onChange={(e) => setOtMultiplier(e.target.value)}
                    />
                  </label>
                  <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                    <label className="flex items-center justify-between gap-3 text-xs font-semibold text-foreground">
                      <span>
                        Charge ESI on Extra Duty
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          Only for sites that ask for it. Formula variables (basic, da…) mean the Extra Duty share of each pay item; PF and PT stay off ED.
                        </span>
                      </span>
                      <Switch
                        checked={otEsi?.enabled === true}
                        onCheckedChange={(on) => setOtEsi(on ? { enabled: true, ...(otEsi ?? {}) } : null)}
                      />
                    </label>
                    {otEsi?.enabled ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {([
                          ["ee", "Employee ESI formula", ["employee", "both"]],
                          ["er", "Employer ESI formula (billed on invoice)", ["employer", "both"]],
                        ] as const).map(([side, label, parties]) => {
                          const opts = costComponents.filter((c) => /\besi(c)?\b/i.test(c.name) && c.formulaMode === "advanced" && (c.formulaExpression ?? "").trim() && (parties as readonly string[]).includes(c.party));
                          const idKey = side === "ee" ? "eeId" : "erId";
                          return (
                            <label key={side} className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                              {label}
                              <Select
                                value={otEsi[idKey] || "none"}
                                onValueChange={(v) => {
                                  const cc = opts.find((o) => o.id === v);
                                  setOtEsi({
                                    ...otEsi,
                                    [idKey]: cc?.id ?? null,
                                    [side === "ee" ? "eeName" : "erName"]: cc?.name ?? null,
                                    [side === "ee" ? "eeFormula" : "erFormula"]: cc?.formulaExpression ?? null,
                                  });
                                }}
                              >
                                <SelectTrigger className="h-8"><SelectValue placeholder="Not charged" /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">Not charged</SelectItem>
                                  {opts.map((o) => (
                                    <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {otEsi[side === "ee" ? "eeFormula" : "erFormula"] ? (
                                <span className="block font-mono font-normal">{otEsi[side === "ee" ? "eeFormula" : "erFormula"]}</span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    ED Base
                  </span>
                  <span className="text-base font-bold text-foreground">
                    {otBaseTotal.toFixed(2)}
                  </span>
                </div>
              </>
            )}
          </div>
            </div>
          </details>
        </div>
  );

  if (inline) {
    return (
      <div ref={dialogContentRef} className="modern-business-form">
        <div className="modern-business-form">{content}</div>
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={dialogContentRef}
        overlayClassName={isWages ? "z-[110]" : undefined}
        className={`max-h-[94dvh] overflow-y-auto sm:w-[calc(100vw-3rem)] sm:max-w-6xl xl:max-w-7xl${isWages ? " z-[110]" : ""}`}
        // The rate grid needs the room: the shared wide "document" size (76rem, full height;
        // full screen on phones) instead of the 56rem form cap.
        size="document"
        data-rate-editor=""
        data-workspace=""
      >
        <DialogHeader>
          <DialogTitle>
            {readOnly
              ? "View Resource (present rate — locked)"
              : isWages
                ? initial?.id ? "Edit Wages" : "Add Wages"
                : isProposal
                  ? "Billing & salary for this proposal"
                  : initial?.id ? "Edit Resource" : "Add Resource"}
          </DialogTitle>
          <DialogDescription>
            {readOnly
              ? "This is the locked present rate. To change it, use Copy as revised rate on the resource card."
              : isWages
                ? "Configure this employee's own wage sheet — shift hours, payroll days and wage components."
                : isProposal
                  ? "Build what the client pays (Billing) and what payroll pays (Salary). It goes onto the contract exactly as built once leadership approves — nothing is saved until you save the proposal."
                  : "Map a designation, service type and quantity, then configure wage components."}
          </DialogDescription>
        </DialogHeader>

        {isWages && subject && (
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <div className="text-sm font-semibold text-foreground">
              {subject.name || "—"}
              {subject.employeeCode ? (
                <span className="ml-2 font-mono text-[11px] text-muted-foreground">{subject.employeeCode}</span>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
              {subject.designationName ? (
                <span className="rounded-full bg-secondary px-2 py-0.5">{subject.designationName}</span>
              ) : null}
              {subject.departmentName ? (
                <span className="rounded-full bg-secondary px-2 py-0.5">{subject.departmentName}</span>
              ) : null}
            </div>
          </div>
        )}

        <fieldset disabled={readOnly} className="contents">
          {content}
        </fieldset>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {readOnly ? "Close" : "Cancel"}
          </Button>
          {!readOnly && (
            <Button
              type="button"
              data-force-enabled={resourceHasChanges ? "true" : undefined}
              data-no-confirm={isProposal ? "true" : undefined}
              onClick={handleSubmit}
            >
              {isProposal ? "Use in proposal" : initial?.id ? "Save Resource" : "Add Resource"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Salary Breakdown Table                                             */
/* ------------------------------------------------------------------ */

export function SalaryBreakdownTable({
  designationName,
  payrollDayBase,
  components,
  benefits,
  deductions,
  employerContributions,
  componentDescriptions,
  hidePayableAndBelow = false,
  roundOffFinal = false,
  roundOffTotals = {},
  liveEsi = false,
}: {
  designationName: string;
  payrollDayBase: PayrollDayBase | undefined;
  components: ResourceComponent[];
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
  componentDescriptions?: Record<string, string>;
  hidePayableAndBelow?: boolean;
  /** Round the Final Billing Rate row to the nearest rupee. */
  roundOffFinal?: boolean;
  /** Saved per-total rounding (gross, employer, ctc, billing…), as on the summary card. */
  roundOffTotals?: Record<string, boolean>;
  /** Editor only, after a line changed: show the live statutory ESI instead of the saved one. */
  liveEsi?: boolean;
}) {
  const describeRow = (b: BenefitItem) =>
    describeComponentFormula(b, b.contractOverride ? null : componentDescriptions?.[b.costComponentId] ?? null);
  const payableDays = computePayableDays(payrollDayBase);
  const divisorDays = payableDays;

  // Every total and add-on row here comes from contractEditorTotals — the same figures as
  // the Total Summary card, the resource list and invoices (one calculation, never two).
  const totals = contractEditorTotals({
    components,
    benefits,
    deductions,
    employerContributions,
    roundOffFinal,
    roundOffTotals,
  }, { liveEsi });
  const isReliever = (b: BenefitItem) => isRelieverLine(b);
  const isMgmtFee = (b: BenefitItem) => isMgmtFeeLine(b);
  const coreEmployer = employerContributions.filter((b) => !isReliever(b) && !isMgmtFee(b));
  const coreBenefits = benefits.filter((b) => !isReliever(b) && !isMgmtFee(b));
  const esiEmployeeAmount = totals.esiEmployeeAmount;
  const esiEmployerAmount = totals.esiEmployerAmount;
  const gross = totals.gross;
  const deductionsTotal = totals.deductions;
  const coreEmployerTotal = totals.employer;
  const relieverItems = totals.relieverLines;
  const mgmtFeeItems = totals.mgmtFeeLines;
  const relieverAmountFor = (item: BenefitItem) => Number(item.amount) || 0;
  const managementAmountFor = (item: BenefitItem) => Number(item.amount) || 0;
  const relieverTotal = totals.reliever;
  const totalCTC = totals.ctc;
  const totalRate = totals.billing;
  const mgmtFeeTotal = totals.mgmtFee;
  const grandTotalRaw = totals.finalRaw;
  const grandTotal = totals.final;

  const basisLabel = payrollDayBase
    ? payrollDayBase.method === "fixed_days"
      ? `${payrollDayBase.fixedDays ?? 0} Days`
      : payrollDayBase.method === "fixed_annual_average"
        ? `30.4166 Days (annual average)`
        : payrollDayBase.method === "actual_minus_weekly_off"
          ? `${payableDays} Days (actual − weekly off)`
          : payrollDayBase.method === "actual_minus_days"
            ? `${payableDays} Days (actual − ${payrollDayBase.fixedDays ?? 0})`
          : payrollDayBase.method === "custom_weekdays"
            ? `${payableDays} Days (custom weekdays)`
            : `${payableDays} Days (actual)`
    : "—";

  const earnedFor = (amount: number) =>
    divisorDays > 0 ? (amount / divisorDays) * payableDays : 0;

  const earnedGross = earnedFor(gross);
  const earnedDeductions = earnedFor(deductionsTotal);
  const netPayable = gross - deductionsTotal;
  const earnedNetPayable = earnedFor(netPayable);
  const earnedCTC = earnedFor(totalCTC);
  const earnedRate = earnedFor(totalRate);
  const earnedGrand = earnedFor(grandTotal);

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <div className="border-b border-border bg-secondary/40 px-4 py-2.5">
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Salary Breakdown Preview
        </h4>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Auto-computed from wage components, benefits, deductions and the selected payroll-days rule.
        </p>
      </div>
      <div className="overflow-x-clip">
        <table className="ios-table w-full text-sm">
          <tbody className="[&_tr]:border-b [&_tr]:border-border/60 [&_td]:px-3 [&_td]:py-2">
            <tr className="bg-secondary/20">
              <td className="font-medium text-muted-foreground">Designation</td>
              <td className="text-center font-semibold">{designationName || "—"}</td>
              <td className="text-right text-muted-foreground">Total Payable Days</td>
              <td className="text-right">
                <span className="inline-block rounded bg-amber-200/70 px-2 py-0.5 font-bold text-amber-900 dark:bg-amber-300/30 dark:text-amber-100">
                  {payableDays || "—"}
                </span>
              </td>
            </tr>
            <tr className="bg-muted/40">
              <td className="font-bold uppercase text-foreground">Salary Particulars</td>
              <td className="text-center font-bold">{basisLabel}</td>
              <td />
              <td className="text-right font-bold tracking-wider">( EARNED ) Rs.</td>
            </tr>
            {(() => {
              const visibleComponents = mergePayItems(components).filter((c) => Number(c.amount) > 0);
              const visibleBenefits = coreBenefits.filter((b) => Number(b.amount) > 0);
              if (visibleComponents.length === 0 && visibleBenefits.length === 0) {
                return (
                  <tr>
                    <td colSpan={4} className="py-3 text-center text-xs text-muted-foreground">
                      No salary particulars configured.
                    </td>
                  </tr>
                );
              }
              return (
                <>
                  {visibleComponents.map((c) => (
                    <tr key={`c-${c.name}`}>
                      <td>{standardPayItemName(c.name)}</td>
                      <td className="text-center tabular-nums">{Number(c.amount).toFixed(2)}</td>
                      <td />
                      <td className="text-right tabular-nums">{earnedFor(Number(c.amount)).toFixed(2)}</td>
                    </tr>
                  ))}
                  {visibleBenefits.map((b) => (
                    <tr key={`b-${b.costComponentId}`}>
                      <td>
                        {standardPayItemName(b.name)}
                        {previewLineHint(b) && (
                          <span className="ml-2 text-[11px] text-muted-foreground">{previewLineHint(b)}</span>
                        )}
                      </td>
                      <td className="text-center tabular-nums">{Number(b.amount).toFixed(2)}</td>
                      <td />
                      <td className="text-right tabular-nums">{earnedFor(Number(b.amount)).toFixed(2)}</td>
                    </tr>
                  ))}
                </>
              );
            })()}
            <tr className="bg-sky-100 font-bold dark:bg-sky-500/20">
              <td className="uppercase">TOTAL Gross Rs.</td>
              <td className="text-center tabular-nums">{gross.toFixed(2)}</td>
              <td />
              <td className="text-right text-base tabular-nums">{earnedGross.toFixed(2)}</td>
            </tr>
            <tr className="bg-muted/40">
              <td className="font-bold uppercase text-foreground">Deductions</td>
              <td />
              <td />
              <td className="text-right font-bold tracking-wider">( EARNED ) Rs.</td>
            </tr>
            {(() => {
              const visibleDeductions = deductions.filter((b) => Number(b.amount) > 0 || isStatutoryEsi(b));
              if (visibleDeductions.length === 0) {
                return (
                  <tr>
                    <td colSpan={4} className="py-3 text-center text-xs text-muted-foreground">
                      No deductions configured.
                    </td>
                  </tr>
                );
              }
              return visibleDeductions.map((b) => (
                <tr key={`d-${b.costComponentId}`}>
                  <td>
                    {standardPayItemName(b.name)}
                    {isStatutoryEsi(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">
                        {describeRow(b) || `${b.percentage}% · ${ESI_CONTRACT_NOTE}`}
                      </span>
                    ) : describeRow(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">{describeRow(b)}</span>
                    ) : null}


                  </td>
                  <td className="text-center tabular-nums">{isStatutoryEsi(b) ? esiEmployeeAmount.toFixed(2) : Number(b.amount).toFixed(2)}</td>
                  <td />
                  <td className="text-right tabular-nums">{isStatutoryEsi(b) ? earnedFor(esiEmployeeAmount).toFixed(2) : earnedFor(Number(b.amount)).toFixed(2)}</td>
                </tr>
              ));
            })()}
            <tr className="bg-rose-100 font-semibold dark:bg-rose-500/20">
              <td className="uppercase">Total Deductions Rs.</td>
              <td className="text-center tabular-nums">{deductionsTotal.toFixed(2)}</td>
              <td />
              <td className="text-right tabular-nums">{earnedDeductions.toFixed(2)}</td>
            </tr>
            {!hidePayableAndBelow && <tr className="bg-cyan-100 font-bold dark:bg-cyan-500/20">
              <td className="uppercase">Total Amount (Payable) Rs.</td>
              <td className="text-center tabular-nums">{netPayable.toFixed(2)}</td>
              <td />
              <td className="text-right text-base tabular-nums">{earnedNetPayable.toFixed(2)}</td>
            </tr>}
            {!hidePayableAndBelow && <>
            <tr className="bg-muted/40">
              <td className="font-bold uppercase text-foreground">Employer Contribution</td>
              <td />
              <td />
              <td className="text-right font-bold tracking-wider">( EARNED ) Rs.</td>
            </tr>
            {(() => {
              const visibleEmployer = coreEmployer.filter((b) => Number(b.amount) > 0 || isStatutoryEsi(b));
              if (visibleEmployer.length === 0) {
                return (
                  <tr>
                    <td colSpan={4} className="py-3 text-center text-xs text-muted-foreground">
                      No employer contributions configured.
                    </td>
                  </tr>
                );
              }
              return visibleEmployer.map((b) => (
                <tr key={`e-${b.costComponentId}`}>
                  <td>
                    {standardPayItemName(b.name)}
                    {isStatutoryEsi(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">
                        {describeRow(b) || `${b.percentage}% · ${ESI_CONTRACT_NOTE}`}
                      </span>
                    ) : describeRow(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">{describeRow(b)}</span>
                    ) : null}


                  </td>
                  <td className="text-center tabular-nums">{isStatutoryEsi(b) ? esiEmployerAmount.toFixed(2) : Number(b.amount).toFixed(2)}</td>
                  <td />
                  <td className="text-right tabular-nums">{isStatutoryEsi(b) ? earnedFor(esiEmployerAmount).toFixed(2) : earnedFor(Number(b.amount)).toFixed(2)}</td>
                </tr>
              ));
            })()}
            <tr className="bg-emerald-100 font-bold dark:bg-emerald-500/20">
              <td className="uppercase">Total CTC Rs.</td>
              <td className="text-center tabular-nums">{totalCTC.toFixed(2)}</td>
              <td />
              <td className="text-right text-base tabular-nums">{earnedCTC.toFixed(2)}</td>
            </tr>
            {relieverItems.map((b) => {
              const liveAmount = relieverAmountFor(b);
              return (
              <tr key={`r-${b.costComponentId}`}>
                <td>
                  {standardPayItemName(b.name)}
                  {previewLineHint(b) && (
                    <span className="ml-2 text-[11px] text-muted-foreground">{previewLineHint(b)}</span>
                  )}
                </td>
                <td className="text-center tabular-nums">{liveAmount.toFixed(2)}</td>
                <td />
                <td className="text-right tabular-nums">{earnedFor(liveAmount).toFixed(2)}</td>
              </tr>
              );
            })}
            {relieverItems.length > 0 && (
              <tr className="bg-teal-100 font-bold dark:bg-teal-500/20">
                <td className="uppercase">Billing Rate Rs.</td>
                <td className="text-center tabular-nums">{totalRate.toFixed(2)}</td>
                <td />
                <td className="text-right text-base tabular-nums">{earnedRate.toFixed(2)}</td>
              </tr>
            )}
            {mgmtFeeItems.map((b) => {
              const liveAmount = managementAmountFor(b);
              return (
              <tr key={`m-${b.costComponentId}`} className="bg-amber-50 dark:bg-amber-500/10">
                <td className="font-semibold">
                  {standardPayItemName(b.name)}
                  {previewLineHint(b) && (
                    <span className="ml-2 text-[11px] text-muted-foreground">{previewLineHint(b)}</span>
                  )}
                </td>
                <td className="text-center tabular-nums">{liveAmount.toFixed(2)}</td>
                <td />
                <td className="text-right tabular-nums">{earnedFor(liveAmount).toFixed(2)}</td>
              </tr>
              );
            })}
            {mgmtFeeItems.length > 0 && (
              <tr className="bg-indigo-100 font-bold dark:bg-indigo-500/20">
                <td className="uppercase">
                  Final Billing Rate Rs.
                  {roundOffFinal && grandTotal !== grandTotalRaw ? (
                    <span className="ml-2 text-[11px] font-normal normal-case text-muted-foreground">
                      rounded from ₹{grandTotalRaw.toFixed(2)}
                    </span>
                  ) : null}
                </td>
                <td className="text-center tabular-nums">{grandTotal.toFixed(2)}</td>
                <td />
                <td className="text-right text-base tabular-nums">{earnedGrand.toFixed(2)}</td>
              </tr>
            )}
            </>}
          </tbody>
        </table>
      </div>
    </div>
  );
}


/**
 * The full contract form for ONE contract, opened outside the register (Sales › Clients › Edit, after
 * leadership allowed editing). Saves exactly like the register: same update path + persistResources;
 * approval fields are left as they are (the editor cannot change approval here).
 */
export function ContractEditDialogById({ contractId, onClose, onSaved }: { contractId: string; onClose: () => void; onSaved?: () => void }) {
  const qc = useQueryClient();
  const { updateMut } = useContracts({ load: false });
  const q = useQuery({
    queryKey: ["contract-edit-one", contractId],
    queryFn: async (): Promise<ClientContract> => {
      const { data, error } = await supabase.from("client_contracts" as never)
        .select("id,contract_code,prospect_code,record_type,prospect_stage,promoted_at,unit_id,start_date,end_date,expiry_date,original_start_date,renewal_count,description,service_type_id,payroll_window_id,billing_type_id,invoice_ed_mode,invoice_ed_unit,invoice_whole_ed_day_rate,invoice_main_fills_posts,invoice_main_fills_from,salary_guard_count_from,salary_guard_second_duty,salary_duty_limit,invoice_duty_limit,experience_rates,experience_months,salary_fill_from_billing,invoice_hourly_ed_as_days,invoice_per_duty_label,invoice_double_shift_2x,invoice_double_shift_from,invoice_double_shift_until,gst_option,wo_as_present,status,approval_status,rejection_reason,created_by,created_at")
        .eq("id", contractId).single();
      if (error) throw error;
      const row = data as unknown as Record<string, unknown>;
      const { data: u } = await supabase.from("units" as never).select("id, code, name, customer_id, billing_state, billing_city").eq("id", String(row.unit_id ?? "")).maybeSingle();
      const unit = u as unknown as Record<string, unknown> | null;
      let customers: Record<string, unknown> | null = null;
      if (unit?.customer_id) {
        const { data: c } = await supabase.from("customers" as never).select("id, name").eq("id", String(unit.customer_id)).maybeSingle();
        customers = (c as unknown as Record<string, unknown>) ?? null;
      }
      return rowToContract({ ...row, units: unit ? { ...unit, customers } : null });
    },
  });
  if (!q.data) return null;
  return (
    <ContractFormDialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      editing={q.data}
      existingProspectCodes={[]}
      canManageApproval={false}
      approvedEdit
      onSubmit={async (p, resources) => {
        try {
          await updateMut.mutateAsync({ id: contractId, p, canApproveApproval: false });
          await persistResources(contractId, resources);
          await qc.invalidateQueries({ queryKey: ["admin", "contract-resources", contractId] });
          void qc.invalidateQueries({ queryKey: ["contract-edit-one", contractId] });
          void qc.invalidateQueries({ queryKey: ["crm", "client"] });
          void qc.invalidateQueries({ queryKey: ["payroll-register-compute"] });
          void qc.invalidateQueries({ queryKey: ["invoice-compute"] });
          void qc.invalidateQueries({ queryKey: ["dashboard-pnl"] });
          void qc.invalidateQueries({ queryKey: ["attendance-contract"] });
          onSaved?.();
          return null;
        } catch (e) {
          const err = e as { message?: string; details?: string } | null;
          return [err?.message, err?.details].filter(Boolean).join(" · ") || "Could not save contract";
        }
      }}
    />
  );
}


const shortDate = (d: string | null | undefined) =>
  d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

/** List cell: agreement start → end on one line, with a small "ends in N days" / "ended" note (India date). */
function AgreementPeriod({ start, end, noExpiry }: { start?: string | null; end?: string | null; noExpiry: boolean }) {
  const today = todayIST();
  const days = end ? Math.round((Date.parse(`${end.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;
  const note = noExpiry ? "No expiry" : !end ? null : days == null ? null : days < 0 ? "Ended" : days <= 60 ? `Ends in ${days} ${days === 1 ? "day" : "days"}` : null;
  return (
    <div className="whitespace-nowrap">
      <div className="text-[13px] tabular-nums text-foreground">
        {shortDate(start)} <span className="px-1 text-muted-foreground/60">→</span> {noExpiry || !end ? <span className="text-muted-foreground">No end date</span> : shortDate(end)}
      </div>
      {note ? (
        <div className={cn("mt-0.5 text-[11px] font-medium", noExpiry ? "text-muted-foreground" : days != null && days < 0 ? "text-destructive" : "text-warning")}>{note}</div>
      ) : null}
    </div>
  );
}
