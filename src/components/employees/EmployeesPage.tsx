import { OldRecordsButton } from "@/components/OldRecordsButton";
import { normalizeBaseComponents } from "@/lib/base-components";
import { recruiterSide } from "@/lib/recruiter-desk";
import { firstActiveFieldOfficer } from "@/lib/site-field-officer";
import { grantableRoles } from "@/lib/role-keys";
import { WhyHint } from "@/components/WhyHint";
import { AddPersonDialog, type AddPersonPrefill } from "@/components/employees/AddPersonDialog";
import { TEMPORARY_QK, checkPerson, employeeSection, fetchTemporaryPeople, isTempCode, personCheckText, requestMakeRegular, temporaryStateText, type EmployeeSection } from "@/lib/person-check";
import { CameraCaptureDialog } from "@/components/CameraCaptureDialog";
import { whyNoMobile } from "@/lib/why";
import { todayIST } from "@/lib/contract-renewals";
import { DutyHoursSelectItems } from "@/components/DutyHoursSelectItems";
import { temporaryRequest } from "@/lib/temporary-access";
import { formatDate } from "@/lib/format";
import { normShift } from "@/lib/shift-resources";
import { matchesSearch as matchesSearchText, buildSearchHay, compileSearch, type SearchHay, rankBySearch } from "@/lib/search-match";
import { EmployeeRowActions } from "@/components/EmployeeRowActions";
import { requestEmployeeStatusAction } from "@/lib/employee-status-action";
import { hasEmployeeOffboarding } from "@/lib/employee-workspace";
import { patchEmployeeSlice } from "@/lib/employee-list-cache";
import { DocumentChecklist } from "@/components/recruitment/DocumentChecklist";
import { fetchTeamExits } from "@/lib/team-exits";
import { OffboardingDocuments } from "@/components/OffboardingDocuments";
import { AssetsHeld } from "@/components/assets/AssetsHeld";
import { EmployeeHeldPay } from "@/components/HeldPay";
import { EmployeeOwedToUs } from "@/components/OwedToUs";
import { saveFile } from "@/lib/save-file";
import { employeeLetterFields } from "@/lib/employment-letters";
import { DOCUMENT_FOLLOWUP_QK } from "@/lib/document-followup-data";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useIsHrHead } from "@/lib/use-hr-head";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { EmployeePostingsDialog } from "@/components/EmployeePostingsDialog";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import { SensitiveInput, SensitiveValue } from "@/components/SensitiveValue";
import { EmployeeRecordView } from "@/components/EmployeeRecordView";
import { maskSensitive, withoutHiddenDetails } from "@/lib/sensitive";
import { useServerFn } from "@tanstack/react-start";
import { endOffboardedSessions } from "@/lib/offboarding.functions";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { ScrollingText } from "@/components/ScrollingText";
import { NOMANS_UNIT_ID as NOMANS_UNIT_ID_CONST } from "@/lib/business-constants";
import { autoIssuePostingOrder } from "@/lib/posting-order-auto";
import {
  ComplianceSection,
  KnowledgeSection,
  PhysicalSection,
  IdentificationSection,
  CriminalSection,
  NomineeSection,
  SectionHeaderContext,
} from "@/components/candidate-extra-sections";
import { GuardReportingManagersEditor } from "@/components/GuardReportingManagersEditor";
import { UnitDesignationSelect } from "@/components/UnitDesignationSelect";
import { type ContractResource, computeBenefitAmount, hasConfiguredFormula } from "@/lib/contract-lines";
import { useAllowanceTypes, usePayrollDayBases, useCostComponentOptions } from "@/lib/contract-masters";
import { SalaryBreakdownTable } from "@/components/contracts/SalaryBreakdownTable";
import { assertRowSaved } from "@/lib/saved-row";
import { notifyOnboardingApprovers, notifyUser, createNotification, notifyReportingManagers } from "@/lib/notifications";
import { hiringSides } from "@/lib/recruitment";
import { createContext, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Clock,
  Download,
  Edit2,
  FileJson,
  FileSpreadsheet,
  FileText,
  HeartHandshake,
  LayoutList,
  Loader2,
  MapPin,
  Network,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
  UserPlus,
  X,
  BellRing,
  Eye,
  AlertTriangle,
  Undo2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { downloadCsv, csvJoin, csvDate, csvYesNo, csvStatus } from "@/lib/csv-export";
import { SignDocumentDialog } from "@/components/SignDocumentDialog";
import type { DocType } from "@/lib/company-documents";
import { toast } from "sonner";
import { changedFields, clashMessage } from "@/lib/changed-fields";
import { supabase } from "@/integrations/supabase/client";
import { useFileViewer } from "@/components/FileViewer";
import { useCurrentPermissions } from "@/lib/rbac";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { findCandidateByAadhaar } from "@/lib/workflows";
import { RehireRequestDialog, type ExistingCandidateMatch } from "@/components/RehireRequestDialog";
import { ReasonChoice } from "@/components/ReasonChoice";
import { AADHAAR_SKIP_REASONS } from "@/lib/onboarding-followups";
import { DigilockerVerify } from "@/components/DigilockerVerify";
import { PanVerify } from "@/components/PanVerify";
import { BankVerify } from "@/components/BankVerify";
import { useEmployeeVerificationEnabled } from "@/lib/platform-settings";
import { hasCompletedDigilockerVerification } from "@/lib/surepass.functions";
import { logActivity } from "@/lib/activity-log";
import { prepareUpload, withUploadRetry } from "@/lib/robust-upload";
import { RehireApprovalsCard, useRehireByCandidate } from "@/components/RehirePipelineCard";
import { RehireEnableDialog } from "@/components/RehireEnableDialog";
import { RehireReviewDialog } from "@/components/RehireReviewDialog";
import { fetchRehireMatch, type RehireRequest } from "@/lib/workflows";
import { fetchWorkflowByKey, fetchWorkflowSteps, REHIRE_WORKFLOW_KEY } from "@/lib/workflows";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { oneRead } from "@/lib/one-read";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useDialogPortalContainer,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { CalendarIcon } from "lucide-react";
import { format as formatDateFns, parseISO } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { confirmAction, confirmDiscardChanges, notifySaved } from "@/components/ConfirmProvider";
import {
  QK_CANDIDATE_UNITS,
  QK_SCOPE_ASSIGNMENTS,
  SCOPE_TYPE_LABEL,
  useScopeAssignments,
  useCandidateUnits,
  type ScopeAssignment,
  type ScopeType,
} from "@/lib/deployment";
import { useBranches, useCustomers, useStates } from "@/lib/admin-data";
import { type LocationType } from "@/lib/inv-helpers";
import { collectFromPerson, newRequestKey } from "@/lib/inventory-api";
import { Skeleton } from "@/components/ui/skeleton";
import { EmployeeDocumentsExportDialog } from "@/components/employee-documents-export-dialog";
import { CopyableId } from "@/components/CopyableId";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";


export type EmployeesSearch = { tab?: "employee" | "candidate"; rehire?: string; edit?: string; review?: string; mine?: 1; add?: 1; exit?: string };
type JoinerApprovalState = {
  candidate_id: string; request_id: string; step_order: number; step_name: string | null; step_count: number;
  is_last: boolean; can_act: boolean; waiting_on: string[]; since: string; last_nudged_at: string | null;
};

const EMPTY_WAGE: ContractResource = {
  designationId: "",
  roleKey: null,
  serviceTypeId: "",
  quantity: 1,
  shiftHours: 8,
  billingDayBaseId: null,
  components: [],
  payrollDayBaseId: null,
  benefits: [],
  deductions: [],
  employerContributions: [],
};

/**
 * Lightweight inline wage editor for non-billable employees. Rendered directly
 * inside the employee wizard (no nested dialog). Only uses Select/Input
 * primitives — Popover/Command pickers trigger a Radix ref loop when mounted
 * inline inside the wizard's Dialog, so they are intentionally avoided here.
 */
function InlineWageEditor({
  value,
  onChange,
}: {
  value: ContractResource;
  onChange: (r: ContractResource) => void;
}) {
  const allowanceTypes = useAllowanceTypes();
  const payrollDayBases = usePayrollDayBases();
  const costComponents = useCostComponentOptions();
  const components = value.components ?? [];
  const benefits = value.benefits ?? [];
  const deductions = value.deductions ?? [];
  const employerContribs = value.employerContributions ?? [];
  const gross = components.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  const edBase = components
    .filter((component) => component.includeInOt !== false)
    .reduce((sum, component) => sum + (Number(component.amount) || 0), 0);
  const selectedPayrollBase = payrollDayBases.find((base) => base.id === value.payrollDayBaseId);
  const edDivisor =
    selectedPayrollBase?.method === "fixed_days"
      ? Number(selectedPayrollBase.fixedDays ?? 0)
      : selectedPayrollBase?.method === "fixed_annual_average"
        ? 30.4166
        : selectedPayrollBase
          ? 30
          : 0;
  const patch = (p: Partial<ContractResource>) => onChange({ ...value, ...p });

  // Recompute percentage / formula-based amounts whenever wage components change.
  useEffect(() => {
    let changed = false;
    const nextComponents = components.map((c) => {
      const at = allowanceTypes.find((a) => a.id === c.allowanceId);
      if (!at) return c;
      if (!hasConfiguredFormula(at) && at.calcType !== "percentage") return c;
      const others = components.filter((x) => x.allowanceId !== c.allowanceId);
      const amt = computeBenefitAmount(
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
        },
        others,
        [],
        allowanceTypes,
      );
      if (amt === c.amount) return c;
      changed = true;
      return { ...c, amount: amt };
    });
    const componentMaster = new Map(costComponents.map((item) => [item.id, item]));
    const syncMaster = (item: (typeof deductions)[number]) => {
      const master = componentMaster.get(item.costComponentId);
      if (!master) return item;
      const next = {
        ...item,
        formulaMode: master.formulaMode ?? null,
        formulaExpression: master.formulaExpression ?? null,
        formulaVersion: master.formulaVersion ?? null,
      };
      if (
        next.formulaMode !== item.formulaMode ||
        next.formulaExpression !== item.formulaExpression ||
        next.formulaVersion !== item.formulaVersion
      )
        changed = true;
      return next;
    };
    const recomputeItems = (
      items: typeof deductions,
      wageBenefits = benefits,
      employerItems = employerContribs,
    ) =>
      items.map((b) => {
        const synced = syncMaster(b);
        if (!hasConfiguredFormula(synced) && synced.calcType !== "percentage") return synced;
        const amt = computeBenefitAmount(
          synced,
          nextComponents,
          wageBenefits,
          allowanceTypes,
          employerItems,
        );
        if (amt === synced.amount) return synced;
        changed = true;
        return { ...synced, amount: amt };
      });
    const nextBenefits = recomputeItems(benefits, []);
    const nextDeductions = recomputeItems(deductions, nextBenefits);
    const firstEmployerPass = recomputeItems(employerContribs, nextBenefits);
    const referencesCtc = (item: (typeof employerContribs)[number]) =>
      normalizeBaseComponents(item.baseComponents).some((base) =>
        ["ctc", "total ctc"].includes(base.label.trim().toLowerCase()),
      );
    const ctcBase = firstEmployerPass.filter(
      (item) => !referencesCtc(item) && !/management\s*fee/i.test(item.name),
    );
    const nextEmployer = firstEmployerPass.map((item) => {
      if ((!hasConfiguredFormula(item) && item.calcType !== "percentage") || !referencesCtc(item))
        return item;
      const amount = computeBenefitAmount(
        item,
        nextComponents,
        nextBenefits,
        allowanceTypes,
        ctcBase,
      );
      if (amount === item.amount) return item;
      changed = true;
      return { ...item, amount };
    });
    if (changed) {
      onChange({
        ...value,
        components: nextComponents,
        benefits: nextBenefits,
        deductions: nextDeductions,
        employerContributions: nextEmployer,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [components, allowanceTypes, costComponents]);

  const usedComponentIds = new Set(components.map((c) => c.allowanceId));
  const usedBenefitIds = new Set(benefits.map((b) => b.costComponentId));
  const usedDeductionIds = new Set(deductions.map((b) => b.costComponentId));
  const usedEmployerIds = new Set(employerContribs.map((b) => b.costComponentId));
  const PT_SYNTHETIC_ID = "__pt__";
  const ptSynthetic = {
    id: PT_SYNTHETIC_ID,
    name: "Professional Tax (PT)",
    calcType: "fixed" as const,
    percentage: 0,
    baseComponents: [],
    capAmount: null,
    capFlatAmount: null,
    amount: 0,
    state: "Per state slab (resolved at payroll from unit state, employee gender, earned gross)",
    description: "",
    party: "employee" as const,
    deductionCalcType: "fixed_amount" as const,
    fixedCalcMethod: "flat" as const,
    fixedDutyComponents: [],
    fixedDutyDivisor: "base_days" as const,
    formulaMode: null,
    formulaExpression: null,
    formulaVersion: null,
  };

  const toBenefitItem = (c: (typeof costComponents)[number]) => ({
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

  const addComponent = (id: string) => {
    const at = allowanceTypes.find((a) => a.id === id);
    if (!at) return;
    let amount = 0;
    if (hasConfiguredFormula(at) || at.calcType === "percentage") {
      amount = computeBenefitAmount(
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
        },
        components,
        [],
        allowanceTypes,
      );
    }
    patch({
      components: [
        ...components,
        {
          allowanceId: at.id,
          name: at.shortName || at.displayName || at.name,
          amount,
          includeInOt: at.includeInOt !== false,
          formulaMode: at.formulaMode ?? null,
          formulaExpression: at.formulaExpression ?? null,
          formulaVersion: at.formulaVersion ?? null,
          fixedCalcMethod: at.fixedCalcMethod ?? "flat",
          fixedDutyComponents: at.fixedDutyComponents ?? [],
          fixedDutyDivisor: at.fixedDutyDivisor ?? "base_days",
        },
      ],
    });
  };

  const addDeduction = (id: string) => {
    const c = id === PT_SYNTHETIC_ID ? ptSynthetic : costComponents.find((x) => x.id === id);
    if (!c) return;
    const item = toBenefitItem(c);
    if (hasConfiguredFormula(item) || item.calcType === "percentage") {
      item.amount = computeBenefitAmount(item, components, [], allowanceTypes);
    }
    patch({ deductions: [...deductions, item] });
  };

  const addBenefit = (id: string) => {
    const c = costComponents.find((x) => x.id === id);
    if (!c) return;
    const item = toBenefitItem(c);
    if (hasConfiguredFormula(item) || item.calcType === "percentage") {
      item.amount = computeBenefitAmount(item, components, [], allowanceTypes);
    }
    patch({ benefits: [...benefits, item] });
  };

  const addEmployer = (id: string) => {
    const c = costComponents.find((x) => x.id === id);
    if (!c) return;
    const item = toBenefitItem(c);
    if (hasConfiguredFormula(item) || item.calcType === "percentage") {
      item.amount = computeBenefitAmount(item, components, [], allowanceTypes, employerContribs);
    }
    patch({ employerContributions: [...employerContribs, item] });
  };

  const dialogFrame = useDialogPortalContainer();
  const picker = (
    placeholder: string,
    options: { id: string; label: string }[],
    onPick: (id: string) => void,
  ) => (
    <Select value="" onValueChange={(v) => v && onPick(v)}>
      <SelectTrigger className="h-8 w-full text-xs sm:w-[190px]">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      {/* The wizard clips anything outside its frame, so keep the list inside the dialog
          (not just the viewport) and never wider than it. */}
      <SelectContent
        collisionBoundary={dialogFrame ?? undefined}
        className="max-w-[min(22rem,calc(100vw-2rem))]"
      >
        {options.length === 0 ? (
          <SelectItem value="__empty" disabled className="text-xs">
            All components added
          </SelectItem>
        ) : (
          options.map((o) => (
            <SelectItem key={o.id} value={o.id} className="text-xs">
              {o.label}
            </SelectItem>
          ))
        )}
      </SelectContent>
    </Select>
  );

  const itemRow = (
    key: string,
    name: string,
    amount: number,
    onAmount: (n: number) => void,
    onRemove: () => void,
  ) => (
    <div key={key} className="grid gap-1">
      <Label className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
        <span className="truncate">{name}</span>
        <button
          type="button"
          onClick={onRemove}
          className="text-muted-foreground hover:text-destructive"
          aria-label={`Remove ${name}`}
        >
          <X className="h-3 w-3" />
        </button>
      </Label>
      <Input
        type="number"
        className="h-9"
        value={Number.isFinite(amount) ? amount : 0}
        onChange={(e) => onAmount(Number(e.target.value) || 0)}
      />
    </div>
  );

  const itemDescription = (item: (typeof deductions)[number]) => {
    if (hasConfiguredFormula(item))
      return `Formula${item.formulaVersion ? ` · v${item.formulaVersion}` : ""}: ${item.formulaExpression ?? ""}`;
    if (item.calcType === "percentage") {
      const basis =
        item.baseComponents
          .map((base, index) => `${index === 0 ? "" : `${base.operator} `}${base.label}`)
          .join(" ") || "configured base";
      return `${item.percentage}% of ${basis}${item.capAmount ? ` · cap ₹${item.capAmount.toLocaleString("en-IN")}` : ""}`;
    }
    return item.fixedCalcMethod === "per_duty" ? "Fixed per duty" : "Fixed amount";
  };

  const detailedItemRow = (
    item: (typeof deductions)[number],
    onAmount: (amount: number) => void,
    onRemove: () => void,
  ) => (
    <div
      key={item.costComponentId}
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-3 py-2"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">{item.name}</span>
          {item.state && item.state !== "N/A" && (
            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
              {item.state}
            </span>
          )}
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
            {hasConfiguredFormula(item)
              ? "Formula"
              : item.calcType === "percentage"
                ? `${item.percentage}%`
                : "Fixed"}
          </span>
        </div>
        <p
          className="mt-0.5 truncate text-[11px] text-muted-foreground"
          title={itemDescription(item)}
        >
          {itemDescription(item)}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {item.calcType === "fixed" && !hasConfiguredFormula(item) ? (
          <Input
            type="number"
            className="h-9 w-28"
            value={Number.isFinite(item.amount) ? item.amount : 0}
            onChange={(event) => onAmount(Number(event.target.value) || 0)}
          />
        ) : (
          <span className="w-28 text-right text-sm font-semibold tabular-nums text-foreground">
            {Number(item.amount).toFixed(2)}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
          aria-label={`Remove ${item.name}`}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label className="text-xs">Shift Hours *</Label>
          <Select
            value={String(value.shiftHours ?? 8)}
            onValueChange={(v) => patch({ shiftHours: normShift(v) })}
          >
            <SelectTrigger className="h-10 rounded-lg">
              <SelectValue placeholder="Select shift" />
            </SelectTrigger>
            <SelectContent>
              <DutyHoursSelectItems current={value.shiftHours} />
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label className="text-xs">Payroll Days *</Label>
          <Select
            value={value.payrollDayBaseId ?? ""}
            onValueChange={(v) => patch({ payrollDayBaseId: v || null })}
          >
            <SelectTrigger className="h-10 rounded-lg">
              <SelectValue placeholder="Select payroll-days rule" />
            </SelectTrigger>
            <SelectContent>
              {payrollDayBases.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name} ·{" "}
                  {p.method === "fixed_days"
                    ? `Fixed ${p.fixedDays ?? 26} days`
                    : p.method === "fixed_annual_average"
                      ? "Fixed 30.4166 days"
                      : p.method === "actual_minus_weekly_off"
                        ? "Actual − weekly off"
                        : "Actual days in month"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-secondary/30 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Wage Components
          </h4>
          {picker(
            "Add component…",
            allowanceTypes
              .filter((a) => !usedComponentIds.has(a.id))
              .map((a) => ({ id: a.id, label: a.shortName || a.displayName || a.name })),
            addComponent,
          )}
        </div>
        {components.length === 0 ? (
          <div className="py-3 text-center text-xs text-muted-foreground">
            No wage components yet.
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              {components.map((c) => (
                <div key={c.allowanceId} className="grid gap-1">
                  <Label className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                    <span className="truncate">{c.name}</span>
                    <span className="flex items-center gap-1.5">
                      <button
                        type="button"
                        title="Include in Extra Duty base"
                        onClick={() =>
                          patch({
                            components: components.map((x) =>
                              x.allowanceId === c.allowanceId
                                ? { ...x, includeInOt: x.includeInOt === false }
                                : x,
                            ),
                          })
                        }
                        className={cn(
                          "rounded px-1 text-[10px] font-bold uppercase",
                          c.includeInOt !== false
                            ? "bg-primary/15 text-primary"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        ED
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          patch({
                            components: components.filter((x) => x.allowanceId !== c.allowanceId),
                          })
                        }
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Remove ${c.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  </Label>
                  <Input
                    type="number"
                    className="h-9"
                    value={Number.isFinite(c.amount) ? c.amount : 0}
                    onChange={(e) =>
                      patch({
                        components: components.map((x) =>
                          x.allowanceId === c.allowanceId
                            ? { ...x, amount: Number(e.target.value) || 0 }
                            : x,
                        ),
                      })
                    }
                  />
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-end border-t border-border pt-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Gross
              </span>
              <span className="ml-3 text-base font-bold text-foreground">{gross.toFixed(2)}</span>
            </div>
          </>
        )}
      </div>

      <div className="rounded-xl border border-border bg-secondary/30 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Extra Duty (ED)
            </h4>
            <p className="text-[11px] text-muted-foreground">
              Choose the wage components that form the Extra Duty base.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8"
              disabled={components.length === 0}
              onClick={() =>
                patch({
                  components: components.map((component) => ({ ...component, includeInOt: true })),
                })
              }
            >
              Select all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8"
              disabled={components.length === 0}
              onClick={() =>
                patch({
                  components: components.map((component) => ({ ...component, includeInOt: false })),
                })
              }
            >
              Clear all
            </Button>
          </div>
        </div>
        {components.length === 0 ? (
          <div className="py-3 text-center text-xs text-muted-foreground">
            Add wage components first.
          </div>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-3">
              {components.map((component) => {
                const selected = component.includeInOt !== false;
                return (
                  <Button
                    key={`ed-${component.allowanceId}`}
                    type="button"
                    variant="outline"
                    onClick={() =>
                      patch({
                        components: components.map((entry) =>
                          entry.allowanceId === component.allowanceId
                            ? { ...entry, includeInOt: !selected }
                            : entry,
                        ),
                      })
                    }
                    className={cn(
                      "h-auto justify-between px-3 py-2",
                      selected && "border-primary/40 bg-primary/10",
                    )}
                  >
                    <span className="min-w-0 text-left">
                      <span className="block truncate text-xs font-semibold">{component.name}</span>
                      <span className="block text-[11px] tabular-nums text-muted-foreground">
                        {Number(component.amount).toFixed(2)}
                      </span>
                    </span>
                    {selected ? (
                      <Check className="h-4 w-4 text-primary" />
                    ) : (
                      <Plus className="h-4 w-4 text-muted-foreground" />
                    )}
                  </Button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border pt-3">
              <span className="text-[11px] text-muted-foreground">
                ED per duty = ED base ÷ payroll days
                {edDivisor ? ` (${edDivisor}) = ${(edBase / edDivisor).toFixed(2)}` : ""}
              </span>
              <span className="text-xs font-semibold uppercase text-muted-foreground">ED Base</span>
              <span className="text-base font-bold">{edBase.toFixed(2)}</span>
            </div>
          </>
        )}
      </div>

      <div className="rounded-xl border border-border bg-secondary/30 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Benefits
            </h4>
            <p className="text-[11px] text-muted-foreground">
              Add earnings and benefit components included in gross pay.
            </p>
          </div>
          {picker(
            "Add benefit…",
            costComponents
              .filter((c) => !usedBenefitIds.has(c.id))
              .map((c) => ({ id: c.id, label: c.name })),
            addBenefit,
          )}
        </div>
        {benefits.length === 0 ? (
          <div className="py-3 text-center text-xs text-muted-foreground">No benefits added.</div>
        ) : (
          <div className="space-y-2">
            {benefits.map((item) =>
              detailedItemRow(
                item,
                (amount) =>
                  patch({
                    benefits: benefits.map((entry) =>
                      entry.costComponentId === item.costComponentId ? { ...entry, amount } : entry,
                    ),
                  }),
                () =>
                  patch({
                    benefits: benefits.filter(
                      (entry) => entry.costComponentId !== item.costComponentId,
                    ),
                  }),
              ),
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-border bg-secondary/30 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Deductions
          </h4>
          {picker(
            "Add deduction…",
            [
              ...costComponents.filter(
                (c) => !usedDeductionIds.has(c.id) && c.party !== "employer",
              ),
              ...(usedDeductionIds.has(PT_SYNTHETIC_ID) ? [] : [ptSynthetic]),
            ].map((c) => ({ id: c.id, label: c.name })),
            addDeduction,
          )}
        </div>
        {deductions.length === 0 ? (
          <div className="py-3 text-center text-xs text-muted-foreground">No deductions added.</div>
        ) : (
          <div className="space-y-2">
            {deductions.map((b) =>
              detailedItemRow(
                b,
                (n) =>
                  patch({
                    deductions: deductions.map((x) =>
                      x.costComponentId === b.costComponentId ? { ...x, amount: n } : x,
                    ),
                  }),
                () =>
                  patch({
                    deductions: deductions.filter((x) => x.costComponentId !== b.costComponentId),
                  }),
              ),
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-border bg-secondary/30 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Employer Contributions
          </h4>
          {picker(
            "Add contribution…",
            costComponents
              .filter((c) => !usedEmployerIds.has(c.id) && c.party !== "employee")
              .map((c) => ({ id: c.id, label: c.name })),
            addEmployer,
          )}
        </div>
        {employerContribs.length === 0 ? (
          <div className="py-3 text-center text-xs text-muted-foreground">
            No employer contributions added.
          </div>
        ) : (
          <div className="space-y-2">
            {employerContribs.map((b) =>
              detailedItemRow(
                b,
                (n) =>
                  patch({
                    employerContributions: employerContribs.map((x) =>
                      x.costComponentId === b.costComponentId ? { ...x, amount: n } : x,
                    ),
                  }),
                () =>
                  patch({
                    employerContributions: employerContribs.filter(
                      (x) => x.costComponentId !== b.costComponentId,
                    ),
                  }),
              ),
            )}
          </div>
        )}
      </div>

      <SalaryBreakdownTable
        designationName=""
        payrollDayBase={selectedPayrollBase}
        components={components}
        benefits={benefits}
        deductions={deductions}
        employerContributions={employerContribs}
      />
    </div>
  );
}

// ---------------- Reference lists ---------------- //
const RELIGIONS = [
  "Hindu",
  "Muslim",
  "Christian",
  "Sikh",
  "Buddhist",
  "Jain",
  "Parsi",
  "Jewish",
  "Other",
];
const CASTE_CATEGORIES = ["General", "OBC", "SC", "ST", "EWS"];
const MARITAL_STATUSES = ["Single", "Married", "Divorced", "Widowed", "Separated"];
const GENDERS = ["Male", "Female", "Other"];
const MOCK_OTP = "1111";

// ---------------- Types ---------------- //
type AddressBlock = {
  address1: string;
  address2: string;
  landmark: string;
  pincode: string;
  city: string;
  district: string;
  state: string;
  country: string;
};

type Candidate = {
  id: string;
  candidate_code: string;
  employee_code: string;
  rejection_reason: string;
  aadhaar_number: string;
  full_name: string;
  photo_url: string;
  aadhaar_image_url: string;
  aadhaar_back_image_url: string;
  signature_url: string;
  date_of_birth: string | null;
  gender: string;
  religion: string;
  caste_category: string;
  marital_status: string;
  birthplace: string;
  mobile: string;
  alt_mobile: string;
  personal_mobile: string;
  email: string;
  // Permanent address (structured)
  permanent_address1: string;
  permanent_address2: string;
  permanent_landmark: string;
  permanent_pincode: string;
  permanent_city: string;
  permanent_district: string;
  permanent_state: string;
  permanent_country: string;
  permanent_police_station: string;
  // Present address (structured)
  present_address1: string;
  present_address2: string;
  present_landmark: string;
  present_pincode: string;
  present_city: string;
  present_district: string;
  present_state: string;
  present_country: string;
  present_police_station: string;
  same_as_permanent: boolean;
  // PAN
  pan_number: string;
  pan_image_url: string;
  // Bank Details
  bank_account_holder: string;
  bank_account_number: string;
  bank_ifsc: string;
  bank_name: string;
  bank_branch: string;
  bank_account_type: string;
  // Emergency Contact (legacy, derived from primary contact on save)
  emergency_contact_name: string;
  emergency_contact_relation: string;
  emergency_contact_mobile: string;
  // Contacts (list, one marked as emergency)
  contacts: CandidateContact[];
  // References
  references: CandidateReference[];
  // Ex-Service
  is_ex_service: boolean;
  ex_service_id: string | null;
  // Languages / Experiences / Education
  languages: string[];
  experiences: CandidateExperience[];
  educations: CandidateEducation[];
  application_date: string;
  preferred_joining_date: string | null;
  unit_id: string | null;
  designation_id: string | null;
  department_id: string | null;
  status: string;
  // Extended (JSONB) sections
  physical_health: Record<string, any>;
  compliance: Record<string, any>;
  identification_proofs: any[];
  criminal_history: { has_history: boolean; incidents: any[] };
  extra_curricular: any[];
  other_info: Record<string, any>;
  documents: any[];
  nominations: any[];
  kyc_completed: boolean;
  // Offboarding & HR
  assigned_asset_ids: string[];
  no_hire: boolean;
  offboarding_details: OffboardingDetails;
};

export type OffboardingAssetReturn = {
  asset_id: string;
  returned: boolean;
  remarks?: string;
};

export type OffboardingInventoryReturn = {
  item_id: string;
  item_name: string;
  size_value: string;
  unit: string;
  on_hand: number;
  qty_returned: number;
  destination_type: LocationType;
  destination_id: string;
  destination_label: string;
  remarks?: string;
};

export type OffboardingDetails = {
  date_of_offboarding?: string | null;
  date_of_resignation?: string | null;
  date_of_last_working?: string | null;
  date_of_pf_update?: string | null;
  date_of_esic_update?: string | null;
  reason_text?: string;
  review?: string;
  asset_returns?: OffboardingAssetReturn[];
  inventory_returns?: OffboardingInventoryReturn[];
  rating?: number;
  rating_remarks?: string;
  // Offboarding-collection handshake with the Field Officer
  pending_collection_fo_id?: string | null;
  pending_collection_fo_name?: string | null;
  /** after_exit: the exit was closed before the uniform came back; the officer can still collect it. */
  collection_status?: "pending" | "completed" | "after_exit" | null;
  collection_requested_at?: string | null;
  collection_completed_at?: string | null;
  collection_completed_by?: string | null;
};

export type OnboardingDetails = {
  // Onboarding-issuance handshake with the Field Officer.
  // Mirrors offboarding: on approval, if assets are assigned and a FO is
  // resolvable, the candidate stays at status='approved' until the FO
  // confirms issuance in Uniform Manager → Collections → Issuances.
  pending_issuance_fo_id?: string | null;
  pending_issuance_fo_name?: string | null;
  issuance_status?: "pending" | "completed" | null;
  issuance_requested_at?: string | null;
  issuance_completed_at?: string | null;
  issuance_completed_by?: string | null;
  issuance_asset_ids?: string[];
};

type CandidateExperience = {
  company_name: string;
  designation: string;
  location: string;
  joined_date: string;
  resigned_date: string;
  reason: string;
  remarks: string;
};

type CandidateEducation = {
  education_name: string;
  university: string;
  course: string;
  institution: string;
  year_of_passing: string;
  percentage: string;
};

type CandidateReference = {
  name: string;
  relation_type: string;
  mobile: string;
  address: string;
};

type CandidateContact = {
  name: string;
  relation: string;
  mobile: string;
  dob?: string;
  address?: string;
  guardian_name?: string;
  guardian_mobile?: string;
  guardian_address?: string;
  is_emergency: boolean;
};

const RELATION_TYPES = ["Family", "Friend", "Colleague", "Neighbor", "Other"] as const;
const REFERENCE_RELATIONS = [
  "Father",
  "Mother",
  "Spouse",
  "Brother",
  "Sister",
  "Son",
  "Daughter",
  "Friend",
  "Colleague",
  "Neighbor",
  "Relative",
  "Other",
] as const;
const BANK_ACCOUNT_TYPES = ["Savings", "Current", "Salary"] as const;

type CandidateListItem = Pick<
  Candidate,
  | "id"
  | "candidate_code"
  | "rejection_reason"
  | "aadhaar_number"
  | "full_name"
  | "photo_url"
  | "mobile"
  | "email"
  | "unit_id"
  | "designation_id"
  | "status"
> & {
  employee_code: string;
  photo_thumb_url?: string | null;
  role_key: string;
  non_billable: boolean;
  is_enabled: boolean;
  reports_to: string | null;
  department_id: string | null;
  offboarding_reason_id: string | null;
  offboarded_at: string | null;
  assigned_asset_ids: string[];
  no_hire: boolean;
  offboarding_details: OffboardingDetails;
  onboarding_details: OnboardingDetails;
  date_of_birth: string | null;
  preferred_joining_date: string | null;
  approved_at: string | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type ReactivationResult = {
  id: string;
  employee_code: string;
  full_name: string;
  status: string;
  reusedExisting?: boolean;
  sourceId?: string;
};

type RoleLite = { key: string; name: string };

type UnitLite = {
  id: string;
  code: string;
  name: string;
  customer_id: string | null;
  branch_id: string | null;
  uniform_included?: boolean | null;
  uniform_fee_amount?: number | string | null;
  is_billable?: boolean | null;
  customer_name?: string;
};

type DesignationLite = { id: string; name: string; code: string; billable: boolean };
type ExServiceLite = { id: string; name: string; description: string };
type LanguageLite = { id: string; name: string };

const QK = ["admin", "candidates"] as const;
const QK_WORKING = ["admin", "candidates", "working"] as const;
const QK_INACTIVE = ["admin", "candidates", "inactive"] as const;
// New joiners page: joiners, staff (managers / field officers for pickers) and people mid-rehire — not the
// ~7k enabled guards. Shares the QK prefix so every save refreshes it too.
const QK_JOINERS = ["admin", "candidates", "joiners"] as const;
const QK_UNITS = ["admin", "units-lite"] as const;
const QK_DESIG = ["admin", "designations-lite"] as const;
const QK_EX_SERVICES = ["admin", "ex-services-lite"] as const;
const QK_LANGUAGES = ["admin", "languages-lite"] as const;
const QK_ESIC_BRANCHES = ["admin", "esic-branches-lite"] as const;

function getMutationErrorMessage(error: unknown, fallback: string) {
  const parts: string[] = [];
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    for (const key of ["message", "details", "hint", "code"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) parts.push(value.trim());
    }
  }
  if (typeof error === "string" && error.trim()) parts.push(error.trim());
  const raw = parts.join(" · ");
  if (/candidates_mobile_unique|Key \(mobile\)=/i.test(raw)) {
    return "This mobile number is already used by an active candidate or employee. Open the existing profile or use a different number.";
  }
  if (/candidates_candidate_code_key|Key \(candidate_code\)=/i.test(raw)) {
    return "Candidate number generation collided with an existing record. Please retry once; the next number will be allocated automatically.";
  }
  if (/candidate_units|row-level security|infinite recursion/i.test(raw)) {
    return `Unit assignment failed: ${raw}`;
  }
  if (raw) return raw;
  return fallback;
}

function normalizeIdArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed === "{}") return [];
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      return trimmed
        .slice(1, -1)
        .split(",")
        .map((item) => item.replace(/^"|"$/g, "").trim())
        .filter(Boolean);
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parsed.map((item) => String(item).trim()).filter(Boolean);
    } catch {
      /* fall through */
    }
    return [trimmed];
  }
  return [];
}

function toTime(value: string | null | undefined) {
  if (!value) return 0;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

function employeeCodeNumber(code: string | null | undefined) {
  const match = (code ?? "").match(/(\d+)$/);
  return match ? Number(match[1]) : 0;
}

function employeeLifecycleTime(candidate: CandidateListItem) {
  return (
    toTime(candidate.approved_at) ||
    toTime(candidate.created_at) ||
    toTime(candidate.updated_at) ||
    toTime(candidate.offboarded_at)
  );
}

function employeeStatusRank(candidate: CandidateListItem) {
  if (candidate.status !== "inactive" && candidate.is_enabled) return 4;
  if (candidate.status === "active") return 3;
  if (candidate.status === "approved") return 2;
  return 1;
}

function newestEmployeeRecordFirst(a: CandidateListItem, b: CandidateListItem) {
  return (
    employeeCodeNumber(b.employee_code) - employeeCodeNumber(a.employee_code) ||
    employeeLifecycleTime(b) - employeeLifecycleTime(a) ||
    toTime(b.created_at) - toTime(a.created_at) ||
    b.id.localeCompare(a.id)
  );
}

function preferredEmployeeRecordFirst(a: CandidateListItem, b: CandidateListItem) {
  return employeeStatusRank(b) - employeeStatusRank(a) || newestEmployeeRecordFirst(a, b);
}

/**
 * Approved / active people must carry an EMP-### employee ID. Rows that still
 * display their candidate number (CAN-###, EC-###) — or nothing at all — are
 * repaired here by allocating the next free EMP number.
 * Returns how many rows were fixed.
 */
async function healEmployeeCodes(rows: CandidateListItem[]): Promise<number> {
  const needsCode = rows.filter(
    (r) =>
      ["active", "approved"].includes(r.status) &&
      (!r.employee_code || /^(CAN|EC)[-_]?\d*/i.test(r.employee_code)),
  );
  if (needsCode.length === 0) return 0;

  const { data } = await supabase
    .from("candidates" as never)
    .select("employee_code")
    .ilike("employee_code", "EMP-%")
    .limit(5000);
  let next = 0;
  for (const row of (data ?? []) as Array<{ employee_code: string | null }>) {
    const n = Number(String(row.employee_code ?? "").replace(/\D/g, ""));
    if (Number.isFinite(n) && n > next) next = n;
  }

  let fixed = 0;
  for (const r of needsCode) {
    next += 1;
    const code = `EMP-${String(next).padStart(3, "0")}`;
    const { error } = await supabase
      .from("candidates" as never)
      .update({ employee_code: code } as never)
      .eq("id", r.id);
    if (!error) fixed += 1;
  }
  return fixed;
}

type EsicBranchLite = { id: string; location: string; esic_code: string };

function useEsicBranchesLite() {
  return useQuery({
    queryKey: QK_ESIC_BRANCHES,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async (): Promise<EsicBranchLite[]> => {
      const { data, error } = await supabase
        .from("esic_branches" as never)
        .select("id,location,esic_code,enabled")
        .eq("enabled", true)
        .order("location", { ascending: true })
        .limit(500);
      if (error) throw error;
      return (data as unknown as EsicBranchLite[]) ?? [];
    },
  });
}

type DepartmentLite = { id: string; name: string };

function useDepartmentsLite() {
  return useQuery({
    queryKey: ["admin", "departments-lite"] as const,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async (): Promise<DepartmentLite[]> => {
      const { data, error } = await supabase
        .from("departments" as never)
        .select("id,name")
        .order("name", { ascending: true })
        .limit(500);
      if (error) throw error;
      return (data as unknown as DepartmentLite[]) ?? [];
    },
  });
}

async function runWithQueryTimeout<T>(
  label: string,
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 8_000,
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`${label} request timed out. Please retry.`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ---------------- Hooks ---------------- //

// Employee and client data are reused only in the current query cache.

const CANDIDATE_LIST_COLUMNS =
  "id,candidate_code,employee_code,rejection_reason,aadhaar_number,full_name,photo_url,photo_thumb_url,mobile,email,unit_id,designation_id,department_id,status,role_key,non_billable,is_enabled,reports_to,offboarding_reason_id,offboarded_at,assigned_asset_ids,no_hire,offboarding_details,onboarding_details,date_of_birth,preferred_joining_date,approved_at,created_by,created_at,updated_at";

type InlinePickerOption = { id: string; label: string; hint?: string };

/** Compact searchable cell editor used for designation / department / reporting manager. */
function InlinePicker({
  value,
  options,
  onChange,
  placeholder,
  searchPlaceholder,
}: {
  value: string | null;
  options: InlinePickerOption[];
  onChange: (id: string | null) => void;
  placeholder: string;
  searchPlaceholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const indexed = useMemo(() => options.map((option) => ({
    option, hay: buildSearchHay([option.label, option.hint, option.id]),
  })), [options]);
  const visibleOptions = useMemo(() => {
    if (!open) return [];
    const test = compileSearch(deferredQuery);
    const matches = indexed.filter(({ hay }) => !test || test(hay)).map(({ option }) => option);
    return rankBySearch(matches, deferredQuery, (o) => [o.label, o.id, o.hint]).slice(0, 60);
  }, [indexed, deferredQuery, open]);
  const current = value ? options.find((o) => o.id === value) : undefined;
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-9 min-w-0 flex-1 justify-start rounded-xl border-border/60 bg-card px-2.5 text-left text-xs font-normal sm:w-[150px] sm:flex-none"
          title={current?.label ?? placeholder}
        >
          <ScrollingText text={current?.label ?? placeholder} className={cn("flex-1", !current && "text-muted-foreground")} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(268px,calc(100vw-1rem))] p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder={searchPlaceholder} value={query} onValueChange={setQuery} className="h-9 text-xs" />
          <CommandList>
            <CommandEmpty>No match found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__clear__"
                className="text-xs"
                onSelect={() => {
                  setOpen(false);
                  if (value !== null) onChange(null);
                }}
              >
                {placeholder}
              </CommandItem>
              {visibleOptions.map((o) => (
                <CommandItem
                  key={o.id}
                  value={`${o.label} ${o.hint ?? ""}`}
                  className="text-xs"
                  onSelect={() => {
                    setOpen(false);
                    if (o.id !== value) onChange(o.id);
                  }}
                >
                  <span className="truncate">{o.label}</span>
                  {o.hint && (
                    <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                      {o.hint}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Read bounded batches without an exact-count waterfall or an unbounded request burst. */
async function fetchCandidateSlice(inactive: boolean, signal: AbortSignal, joinersOnly = false): Promise<CandidateListItem[]> {
  const pageSize = 1000;
  const rows: CandidateListItem[] = [];
  const seen = new Set<string>();
  // The full lists are 8-22 pages: four at a time. New joiners fit in one or two.
  const together = joinersOnly ? 2 : 4;
  for (let firstPage = 0; ; firstPage += together) {
    const results = await Promise.all(Array.from({ length: together }, (_, i) => firstPage + i).map((page) => {
      let q = supabase.from("candidates" as never).select(CANDIDATE_LIST_COLUMNS);
      q = inactive ? q.eq("status", "inactive") : q.neq("status", "inactive");
      if (joinersOnly) q = q.or('status.in.(draft,pending,rejected),non_billable.eq.true,role_key.not.in.(guard,""),is_enabled.eq.false');
      return q.order("created_at", { ascending: false }).order("id", { ascending: true })
        .range(page * pageSize, (page + 1) * pageSize - 1).abortSignal(signal);
    }));
    for (const result of results) {
      if (result.error) throw result.error;
      for (const row of (result.data ?? []) as unknown as CandidateListItem[]) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
      }
    }
    if (results.some((result) => (result.data?.length ?? 0) < pageSize)) return rows;
  }
}

/**
 * Working staff (~7k) load on open; the large inactive history (~22k) loads
 * only when the Inactive tab or an offboarding filter needs it — it used to be fetched
 * and processed on every visit, which made the page slow.
 */
function useCandidates(includeInactive: boolean, joinersOnly = false) {
  const hasSession = useHasSupabaseSession();
  const common = {
    enabled: hasSession,
    retry: 2,
    retryDelay: (attempt: number) => Math.min(1_000 * 2 ** attempt, 4_000),
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
  } as const;
  const working = useQuery({
    ...common,
    queryKey: joinersOnly ? QK_JOINERS : QK_WORKING,
    queryFn: () => runWithQueryTimeout(joinersOnly ? "New joiners" : "Employees", (signal) => joinersOnly
      ? fetchCandidateSlice(false, signal, true)
      // The whole working list in one answer (same columns, order and access rules); paged if it cannot answer.
      : oneRead<CandidateListItem>(supabase, "employee_working_rows", {}, () => fetchCandidateSlice(false, signal)), 90_000),
  });
  const inactive = useQuery({
    ...common,
    queryKey: QK_INACTIVE,
    enabled: hasSession && includeInactive,
    queryFn: () => runWithQueryTimeout("Inactive employees", (signal) => fetchCandidateSlice(true, signal), 90_000),
  });
  const inactiveCount = useQuery({
    ...common,
    queryKey: [...QK, "inactive-count"],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("candidates" as never)
        .select("id", { count: "exact", head: true })
        .eq("status", "inactive");
      if (error) throw error;
      return count ?? 0;
    },
  });
  const data = useMemo(() => {
    if (!working.data) return undefined;
    return includeInactive && inactive.data ? [...working.data, ...inactive.data] : working.data;
  }, [working.data, inactive.data, includeInactive]);
  return {
    data,
    isLoading: working.isLoading,
    inactiveLoading: includeInactive && inactive.isLoading,
    inactiveLoaded: !!inactive.data,
    inactiveCount: inactiveCount.data,
    error: working.error ?? inactive.error,
    refetch: () => Promise.all([working.refetch(), includeInactive ? inactive.refetch() : null]),
  };
}

/** The newest people first, so the first names show while the whole list is still coming (same columns, order and access rules). */
const FIRST_ROWS = 40;
function useFirstEmployees(enabled: boolean) {
  return useQuery({
    queryKey: [...QK, "first-rows"],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("candidates" as never).select(CANDIDATE_LIST_COLUMNS).neq("status", "inactive")
        .order("created_at", { ascending: false }).order("id", { ascending: true }).range(0, FIRST_ROWS - 1);
      if (error) throw error;
      return (data ?? []) as unknown as CandidateListItem[];
    },
  });
}

function EmployeeSearchInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    if (value !== draft) setDraft(value);
  }, [value]);

  useEffect(() => {
    const timer = window.setTimeout(() => onChange(draft), 220);
    return () => window.clearTimeout(timer);
  }, [draft, onChange]);

  return <RegisterSearch value={draft} onChange={setDraft} placeholder="Search name, Aadhaar, mobile, code…" />;
}

function useUnits() {
  return useQuery({
    queryKey: QK_UNITS,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<UnitLite[]> => {
      /**
       * PostgREST caps a single response at its `max-rows` limit (1000), so a
       * plain `.limit(5000)` silently truncates and unit lookups by id miss
       * every site past the cap. Page explicitly until a short page arrives.
       */
      const PAGE = 1000;
      const units: UnitLite[] = [];
      for (let page = 0; page < 20; page++) {
        const { data, error } = await runWithQueryTimeout(
          "Clients",
          async (signal) =>
            await supabase
              .from("units" as never)
              .select(
                "id,code,name,customer_id,branch_id,uniform_included,uniform_fee_amount,is_billable",
              )
              .eq("status", "active")
              .order("name", { ascending: true })
              .order("id", { ascending: true })
              .range(page * PAGE, page * PAGE + PAGE - 1)
              .abortSignal(signal),
        );
        if (error) throw error;
        const rows = (data as unknown as UnitLite[]) ?? [];
        units.push(...rows);
        if (rows.length < PAGE) break;
      }
      const custIds = Array.from(
        new Set(units.map((u) => u.customer_id).filter(Boolean)),
      ) as string[];
      let custMap = new Map<string, string>();
      if (custIds.length) {
        const { data: cs } = await runWithQueryTimeout(
          "Customers",
          async (signal) =>
            await supabase
              .from("customers" as never)
              .select("id,name")
              .in("id", custIds)
              .abortSignal(signal),
        );
        custMap = new Map(
          ((cs ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]),
        );
      }
      const withNames = units.map((u) => ({
        ...u,
        customer_name: u.customer_id ? (custMap.get(u.customer_id) ?? "") : "",
      }));
      return withNames;
    },
  });
}

/**
 * Contract health per unit, used to label (never hide) units in the picker.
 * A unit whose contract has expired stays fully selectable — deployment often
 * continues while a renewal is being drawn up.
 */
type UnitContractState = "active" | "expired" | "none";

function useUnitContractState() {
  return useQuery({
    queryKey: ["admin", "unit-contract-state"],
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Record<string, UnitContractState>> => {
      const { fetchContractSites } = await import("@/lib/contract-structure");
      const rows = (await fetchContractSites(null)) as Array<{
        unit_id: string;
        status: string | null;
        end_date: string | null;
      }>;
      const today = todayIST();
      const out: Record<string, UnitContractState> = {};
      for (const r of rows) {
        const live = r.status === "active" && (!r.end_date || r.end_date >= today);
        if (live) out[r.unit_id] = "active";
        else if (out[r.unit_id] !== "active") out[r.unit_id] = "expired";
      }
      return out;
    },
  });
}

const QK_HOME_UNITS = ["admin", "home-units"] as const;

/**
 * Non-billable "Radiant home" units only (Corporate Office etc.).
 * Deliberately separate from the heavy all-units list so the employee
 * onboarding dropdown never waits on (or dies with) the 5000-row query.
 */
function useHomeUnits() {
  return useQuery({
    queryKey: QK_HOME_UNITS,
    retry: 1,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<UnitLite[]> => {
      const { data, error } = await runWithQueryTimeout(
        "HomeUnits",
        async (signal) =>
          await supabase
            .from("units" as never)
            .select("id,code,name,customer_id,branch_id,is_billable")
            .eq("status", "active")
            .eq("is_billable", false)
            .order("name", { ascending: true })
            .limit(200)
            .abortSignal(signal),
      );
      if (error) throw error;
      return (data as unknown as UnitLite[]) ?? [];
    },
  });
}

type OperationalMapping = {
  scope_type: "unit" | "customer";
  scope_id: string;
  scope_label: string;
};

/**
 * Inline mapping picker for non-billable employees: pick one or more
 * organizations first, then pick client units belonging to those
 * organizations. Both levels are multi-select and searchable. Rendered inline
 * (no Popover) because popup pickers are unreliable inside the full-screen
 * wizard dialog.
 */
function OperationalMappingPicker({
  units,
  customers,
  value,
  onChange,
  disabled = false,
  loading = false,
  error = null,
  onRetry,
}: {
  units: UnitLite[];
  customers: { id: string; name: string }[];
  value: OperationalMapping[];
  onChange: (rows: OperationalMapping[]) => void;
  disabled?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const [orgQuery, setOrgQuery] = useState("");
  const [unitQuery, setUnitQuery] = useState("");

  const selectedOrgIds = useMemo(
    () => value.filter((m) => m.scope_type === "customer").map((m) => m.scope_id),
    [value],
  );
  const selectedOrgSet = useMemo(() => new Set(selectedOrgIds), [selectedOrgIds]);
  const selectedUnitSet = useMemo(
    () => new Set(value.filter((m) => m.scope_type === "unit").map((m) => m.scope_id)),
    [value],
  );

  const orgOptions = useMemo(() => {
    const rows = customers.map((c) => ({ id: c.id, label: c.name }));
    rows.sort((a, b) => a.label.localeCompare(b.label));
    const needle = orgQuery.trim().toLowerCase();
    return needle ? rankBySearch(rows, needle, (o) => [o.label]) : rows;
  }, [customers, orgQuery]);

  // Units of the selected organizations are fetched directly (paginated) rather
  // than filtered from the shared units list — that list is truncated by the
  // API row cap, so many real client units were simply missing from search.
  const orgKey = useMemo(() => [...selectedOrgIds].sort().join(","), [selectedOrgIds]);
  const orgUnitsQuery = useQuery({
    queryKey: ["admin", "org-units", orgKey],
    enabled: selectedOrgIds.length > 0,
    retry: 1,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<UnitLite[]> => {
      const ids = [...selectedOrgIds];
      const rows = await fetchAllPages<UnitLite>((from, to) =>
        supabase
          .from("units" as never)
          .select("id,code,name,customer_id,branch_id,is_billable")
          .eq("status", "active")
          .in("customer_id", ids)
          .order("name", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );
      return rows ?? [];
    },
  });

  const orgUnits = orgUnitsQuery.data ?? [];
  const orgNameById = useMemo(() => new Map(customers.map((c) => [c.id, c.name])), [customers]);

  const unitOptions = useMemo(() => {
    const rows = orgUnits
      .filter((u) => u.is_billable !== false)
      .map((u) => ({
        id: u.id,
        label: `${u.name}${u.code ? ` · ${u.code}` : ""}`,
        sub: (u.customer_id && orgNameById.get(u.customer_id)) || "",
      }));
    rows.sort((a, b) => a.label.localeCompare(b.label));
    const needle = unitQuery.trim().toLowerCase();
    return needle ? rankBySearch(rows, needle, (o) => [o.label, o.sub]) : rows;
  }, [orgUnits, orgNameById, unitQuery]);

  const toggleOrg = (o: { id: string; label: string }) => {
    if (selectedOrgSet.has(o.id)) {
      // Dropping an organization also drops its unit mappings.
      const unitIdsOfOrg = new Set(
        [...orgUnits, ...units].filter((u) => u.customer_id === o.id).map((u) => u.id),
      );
      onChange(
        value.filter(
          (m) =>
            !(m.scope_type === "customer" && m.scope_id === o.id) &&
            !(m.scope_type === "unit" && unitIdsOfOrg.has(m.scope_id)),
        ),
      );
    } else {
      onChange([...value, { scope_type: "customer", scope_id: o.id, scope_label: o.label }]);
    }
  };

  const toggleUnit = (o: { id: string; label: string }) => {
    if (selectedUnitSet.has(o.id)) {
      onChange(value.filter((m) => !(m.scope_type === "unit" && m.scope_id === o.id)));
    } else {
      onChange([...value, { scope_type: "unit", scope_id: o.id, scope_label: o.label }]);
    }
  };

  const removeMapping = (m: OperationalMapping) => {
    if (m.scope_type === "customer") {
      toggleOrg({ id: m.scope_id, label: m.scope_label });
      return;
    }
    onChange(value.filter((x) => !(x.scope_type === "unit" && x.scope_id === m.scope_id)));
  };

  const listShell =
    "max-h-48 overflow-y-auto rounded-lg border border-border/60 divide-y divide-border/40";

  const renderRow = (
    o: { id: string; label: string; sub?: string },
    checked: boolean,
    onToggle: () => void,
  ) => (
    <label
      key={o.id}
      className={cn(
        "flex items-center gap-2 px-3 py-2 text-sm transition",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-muted/40",
      )}
    >
      <input
        type="checkbox"
        className="h-4 w-4 rounded border-border accent-primary"
        disabled={disabled}
        checked={checked}
        onChange={onToggle}
      />
      <span className="flex-1 truncate">
        {o.label}
        {o.sub && <span className="ml-1.5 text-xs text-muted-foreground">{o.sub}</span>}
      </span>
      {checked && <Check className="h-4 w-4 shrink-0 text-primary" />}
    </label>
  );

  return (
    <div className="space-y-3">
      {/* Step 1 — organizations */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-foreground">1 · Organization</p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={orgQuery}
            onChange={(e) => setOrgQuery(e.target.value)}
            disabled={disabled || loading}
            placeholder="Search organizations…"
            className="h-9 pl-8"
          />
        </div>
        <div className={listShell}>
          {loading ? (
            <div className="flex items-center justify-center gap-2 p-4 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
            </div>
          ) : error ? (
            <div className="flex items-center justify-center gap-2 p-4 text-xs text-destructive">
              <span className="truncate">Could not load: {error}</span>
              {onRetry && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={onRetry}
                >
                  Retry
                </Button>
              )}
            </div>
          ) : orgOptions.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted-foreground">
              {orgQuery ? "No matches — try a different search." : "No organizations found."}
            </div>
          ) : (
            orgOptions.map((o) => renderRow(o, selectedOrgSet.has(o.id), () => toggleOrg(o)))
          )}
        </div>
      </div>

      {/* Step 2 — units of the chosen organizations */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-foreground">2 · Client / Unit</p>
        {selectedOrgSet.size === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 p-4 text-center text-xs text-muted-foreground">
            Select an organization above to see its clients.
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={unitQuery}
                onChange={(e) => setUnitQuery(e.target.value)}
                disabled={disabled}
                placeholder="Search clients by name or code…"
                className="h-9 pl-8"
              />
            </div>
            <div className={listShell}>
              {orgUnitsQuery.isLoading ? (
                <div className="flex items-center justify-center gap-2 p-4 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading clients…
                </div>
              ) : orgUnitsQuery.isError ? (
                <div className="flex items-center justify-center gap-2 p-4 text-xs text-destructive">
                  <span className="truncate">Could not load clients.</span>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => void orgUnitsQuery.refetch()}
                  >
                    Retry
                  </Button>
                </div>
              ) : unitOptions.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted-foreground">
                  {unitQuery
                    ? "No matches — try a different search."
                    : "No clients under the selected organizations."}
                </div>
              ) : (
                unitOptions.map((o) => renderRow(o, selectedUnitSet.has(o.id), () => toggleUnit(o)))
              )}
            </div>
          </>
        )}
      </div>

      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((m) => (
            <Badge
              key={`${m.scope_type}:${m.scope_id}`}
              variant="secondary"
              className="gap-1 font-normal"
            >
              <span className="max-w-[220px] truncate">
                {m.scope_type === "customer" ? "Org · " : ""}
                {m.scope_label}
              </span>
              <button
                type="button"
                aria-label={`Remove ${m.scope_label}`}
                className="rounded-full p-0.5 hover:bg-foreground/10"
                onClick={() => removeMapping(m)}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        {value.length} mapping{value.length === 1 ? "" : "s"} selected — payroll always stays on the
        Radiant home unit.
      </p>
    </div>
  );
}

function useDesignations() {
  return useQuery({
    queryKey: QK_DESIG,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async (): Promise<DesignationLite[]> => {
      const { data, error } = await runWithQueryTimeout(
        "Designations",
        async (signal) =>
          await supabase
            .from("designations" as never)
            .select("id,name,code,enabled,billable")
            .eq("enabled", true)
            .order("name", { ascending: true })
            .limit(500)
            .abortSignal(signal),
      );
      if (error) throw error;
      return (data as unknown as DesignationLite[]) ?? [];
    },
  });
}

function useExServices() {
  return useQuery({
    queryKey: QK_EX_SERVICES,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async (): Promise<ExServiceLite[]> => {
      const { data, error } = await runWithQueryTimeout(
        "Ex-Services",
        async (signal) =>
          await supabase
            .from("ex_services" as never)
            .select("id,name,description,enabled")
            .eq("enabled", true)
            .order("name", { ascending: true })
            .limit(500)
            .abortSignal(signal),
      );
      if (error) throw error;
      return (data as unknown as ExServiceLite[]) ?? [];
    },
  });
}

function useLanguagesLite() {
  return useQuery({
    queryKey: QK_LANGUAGES,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async (): Promise<LanguageLite[]> => {
      const { data, error } = await runWithQueryTimeout(
        "Languages",
        async (signal) =>
          await supabase
            .from("languages" as never)
            .select("id,name,enabled")
            .eq("enabled", true)
            .order("name", { ascending: true })
            .limit(500)
            .abortSignal(signal),
      );
      if (error) throw error;
      return (data as unknown as LanguageLite[]) ?? [];
    },
  });
}

const QK_ROLES = ["admin", "roles-lite"] as const;
function useRolesLite() {
  return useQuery({
    queryKey: QK_ROLES,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async (): Promise<RoleLite[]> => {
      const { data, error } = await supabase
        .from("roles" as never)
        .select("key,name,sort_order")
        .order("sort_order", { ascending: true })
        .limit(200);
      if (error) throw error;
      return (data as unknown as RoleLite[]) ?? [];
    },
  });
}

/**
 * One people screen, two modes:
 *  - "employees": everyone who works here (active / inactive), read and manage employees only;
 *  - "joiners":   the hiring hub's New joiners (add a joiner, approval chain, rehire), at /admin/hr/joiners.
 */
export function EmployeesPage({ mode: pageMode = "employees" }: { mode?: "employees" | "joiners" } = {}) {
  const routeSearch = useSearch({ strict: false }) as EmployeesSearch & { review?: string };
  const navigate = useNavigate();
  const [search, setSearch] = useSessionState("admin.employees:search", "");
  const [empStatusTab, setEmpStatusTab] = useState<EmployeeSection>("active");
  const [filterOffboardReasonEarly, setFilterOffboardReasonEarly] = useSessionState("admin.employees:filterOffboardReasonEarly", false);
  const candidatesQuery = useCandidates(
    pageMode === "employees" && (empStatusTab === "inactive" || filterOffboardReasonEarly),
    pageMode === "joiners",
  );
  const hasSession = useHasSupabaseSession();
  const firstQuery = useFirstEmployees(hasSession && pageMode === "employees" && candidatesQuery.isLoading);
  const unitsQuery = useUnits();
  const designationsQuery = useDesignations();
  const exServicesQuery = useExServices();
  const languagesQuery = useLanguagesLite();
  const rolesQuery = useRolesLite();
  const esicBranchesQuery = useEsicBranchesLite();
  const candidates = candidatesQuery.data ?? [];
  const rowCandidates = candidates;
  const units = unitsQuery.data ?? [];
  const designations = designationsQuery.data ?? [];
  const exServices = exServicesQuery.data ?? [];
  const languagesList = languagesQuery.data ?? [];
  const rolesList = rolesQuery.data ?? [];
  const esicBranches = esicBranchesQuery.data ?? [];
  const isLoading = candidatesQuery.isLoading || (empStatusTab === "inactive" && candidatesQuery.inactiveLoading);
  const candidatesError = candidatesQuery.error;
  const qc = useQueryClient();
  const showSavedEmployee = (record: CandidateListItem) => {
    qc.setQueryData<CandidateListItem[]>(QK_WORKING, (rows) => patchEmployeeSlice(rows, record, false));
    qc.setQueryData<CandidateListItem[]>(QK_INACTIVE, (rows) => patchEmployeeSlice(rows, record, true));
  };

  // Self-heal: an approved/active person must carry an EMP-### employee ID.
  // Older records (or rows created before the DB trigger existed) sometimes
  // still show their CAN-### candidate number in the Emp ID column.
  const codeHealRef = useRef(false);
  useEffect(() => {
    if (codeHealRef.current || candidates.length === 0) return;
    codeHealRef.current = true;
    void healEmployeeCodes(candidates).then((n) => {
      if (n > 0) qc.invalidateQueries({ queryKey: QK });
    });
  }, [candidates, qc]);

  const { roleKey, isSuperAdmin, can, canSub, canAction, canExplicit } = useCurrentPermissions();
  const isFieldOfficer = roleKey === "field_officer" && !isSuperAdmin;
  const isHrExecutive = roleKey === "hr_executive" && !isSuperAdmin;
  const canAddEmployee = canAction(
    "employees",
    "create",
    "edit",
    isSuperAdmin || ["admin", "super_admin", "hr", "leadership"].includes(roleKey ?? ""),
  );
  // Temporary people and what is still missing for each; null = the database has no temporary hiring yet.
  const temporaryQ = useQuery({
    queryKey: TEMPORARY_QK, enabled: can("employees", "view") || canAddEmployee, staleTime: 60_000, retry: 1, queryFn: fetchTemporaryPeople,
  });
  const temporaryPeople = temporaryQ.data ?? null;
  const sectionOf = (c: CandidateListItem): EmployeeSection => {
    const at = employeeSection(c);
    return at !== "inactive" && !temporaryPeople ? "active" : at;
  };
  // Everyone is added through one start: Aadhaar check, then Regular or Temporary.
  const [adding, setAdding] = useState<"billable" | "nonbillable" | null>(null);
  const [wizardPrefill, setWizardPrefill] = useState<AddPersonPrefill | null>(null);
  const [makingRegular, setMakingRegular] = useState(false);
  const canOffboard = canAction("employees", "offboard", "edit");
  // Edit buttons (row menu, record view, ?edit= links) follow Employees → Edit employee details.
  const canEditEmployees = isSuperAdmin || canAction("employees", "edit", "edit");
  // A recruiter of one side only looks at the Employees page; joiners are completed in Hiring.
  const canEditHere = canEditEmployees && (pageMode === "joiners" || !recruiterSide({ isSuperAdmin, can, canAction }));
  // Internal (non-billable) staff: HR / leadership by Access Control; field officers add billable guards only.
  const canAddNonBillable = isSuperAdmin || canAction("employees", "non_billable", "edit", false);
  // Recruitment is split in two sides: office staff (non-billable) and guards / field staff (billable).
  const mySides = hiringSides(canAction);
  const hiresField = mySides.includes("billable");
  const hiresStaff = mySides.includes("non_billable");
  // Onboarding approval is scoped to the Employees → Approvals sub-module only.
  // Using the module-level `can("employees","approve")` leaked the button to any
  // role holding approve on ANY sub-module (e.g. Field Officers with Rehire approve).
  // Joiner approval follows the "New joiner approval" chain in Workflow Manager: the person decides
  // only when the joiner is at their step; the last step completes the hire.
  const joinerStatesQ = useQuery({
    queryKey: ["joiner-approval-states"],
    enabled: pageMode === "joiners",
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("joiner_approval_states" as never);
      if (error) throw error;
      return new Map(((data ?? []) as unknown as JoinerApprovalState[]).map((r) => [r.candidate_id, r]));
    },
  });
  const joinerState = (id: string) => joinerStatesQ.data?.get(id);
  const canDecideJoiner = (id: string) => {
    const st = joinerState(id);
    return st ? st.can_act : isSuperAdmin || canSub("employees", "approvals", "approve");
  };
  const canApproveOnboarding = isSuperAdmin || canSub("employees", "approvals", "approve");
  const advanceJoinerStep = async (c: { id: string; full_name?: string | null; employee_code?: string | null; onboarding_details?: unknown }) => {
    const st = joinerState(c.id);
    if (!st) return false;
    // A temporary guard: the last approval gives the TEMP ID and opens the app for the chosen days.
    const temp = temporaryRequest(c);
    if (temp) {
      if (!(await confirmAction({
        title: `Accept ${c.full_name || "this guard"} for ${temp.days} ${temp.days === 1 ? "day" : "days"}?`,
        description: st.is_last ? `Gets a TEMP ID and the app from ${formatDate(temp.startsOn)} to ${formatDate(temp.endsOn)}. The app closes by itself after that.` : "It then goes to the next approver. The app opens after the last approval.",
        confirmText: "Yes, accept", cancelText: "Go back",
      }))) return true;
      const { error } = await supabase.rpc("approval_decide" as never, { _id: st.request_id, _decision: "approve", _note: "" } as never);
      if (error) { toast.error(error.message); return true; }
      toast.success(`${c.full_name || "Guard"} ${st.is_last ? "accepted. The field officer is told." : "accepted. Sent to the next approver."}`);
      for (const queryKey of [["joiner-approval-states"], QK, TEMPORARY_QK, QK_CANDIDATE_UNITS]) void qc.invalidateQueries({ queryKey });
      return true;
    }
    if (st.is_last) return false;
    if (!(await confirmAction({
      title: `Approve ${c.full_name || "this joiner"}?`,
      description: `This completes "${st.step_name}" and sends the joiner to the next approver.`,
      confirmText: "Yes, approve", cancelText: "Go back",
    }))) return true;
    const { error } = await supabase.rpc("approval_decide" as never, { _id: st.request_id, _decision: "approve", _note: "" } as never);
    if (error) { toast.error(error.message); return true; }
    toast.success(`${c.full_name || "Joiner"} approved at "${st.step_name}" — sent to the next approver`);
    void qc.invalidateQueries({ queryKey: ["joiner-approval-states"] });
    return true;
  };
  // "Step 1 of 2 · waiting on …" with a Remind bell — shown on each pending joiner.
  const remindJoiner = async (st: JoinerApprovalState) => {
    const { data, error } = await supabase.rpc("pending_nudge" as never, { _kind: "approval", _id: st.request_id } as never);
    if (error) { toast.error(error.message); return; }
    toast.success(`Reminder sent to ${Number(data) || st.waiting_on.length} ${Number(data) === 1 ? "person" : "people"}`);
    void qc.invalidateQueries({ queryKey: ["joiner-approval-states"] });
  };
  const temporaryDaysChip = (c: { employee_code?: string | null; onboarding_details?: unknown }) => {
    const temp = temporaryRequest(c);
    return temp && <span className="inline-flex shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300" title={`${formatDate(temp.startsOn)} to ${formatDate(temp.endsOn)}`}>Temporary · {temp.days} {temp.days === 1 ? "day" : "days"}</span>;
  };
  const joinerWaitingChip = (c: { id: string; status?: string | null }) => {
    if (pageMode !== "joiners" || c.status !== "pending") return null;
    const st = joinerState(c.id);
    if (!st) return null;
    const recent = !!st.last_nudged_at && Date.now() - new Date(st.last_nudged_at).getTime() < 30 * 60_000;
    const who = st.can_act ? "you" : st.waiting_on.length ? st.waiting_on.slice(0, 2).join(", ") + (st.waiting_on.length > 2 ? " +" : "") : "no approver set";
    return (
      <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-violet-300/60 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-300"
        title={`Step ${st.step_order} of ${st.step_count}: ${st.step_name ?? ""} — waiting on ${st.waiting_on.join(", ") || "nobody (set approvers in Workflow Manager)"}`}>
        <span className="truncate">{st.step_count > 1 ? `Step ${st.step_order}/${st.step_count} · ` : ""}Waiting on {who}</span>
        {!st.can_act && st.waiting_on.length > 0 && (
          <button type="button" data-force-enabled="true" disabled={recent} onClick={(e) => { e.stopPropagation(); void remindJoiner(st); }}
            className="ml-0.5 rounded-full p-0.5 hover:bg-violet-200/60 disabled:opacity-40 dark:hover:bg-violet-500/20" title={recent ? "Reminded in the last 30 minutes" : "Send a reminder"}>
            <BellRing className="h-3 w-3" />
          </button>
        )}
      </span>
    );
  };
  const { map: rehireByCandidate } = useRehireByCandidate();
  const [enableRehireTarget, setEnableRehireTarget] = useState<RehireRequest | null>(null);
  const [rehireReviewTarget, setRehireReviewTarget] = useState<RehireRequest | null>(null);
  const rehireStepsQ = useQuery({
    queryKey: ["workflows", "rehire", "steps"],
    queryFn: async () => {
      const wf = await fetchWorkflowByKey(REHIRE_WORKFLOW_KEY);
      return wf ? (await fetchWorkflowSteps(wf.id)).filter((step) => step.is_active) : [];
    },
  });
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setCurrentUserId(data.user?.id ?? null));
  }, []);

  const tab: "employee" | "candidate" = pageMode === "joiners" ? "candidate" : "employee";
  // Moving between Employees and New joiners is a page change.
  const setTab = (next: "employee" | "candidate") => {
    if (next === tab) return;
    void navigate(next === "candidate" ? { to: "/admin/hr/joiners" } : { to: "/admin/employees" });
  };
  // Old links (notifications, bookmarks) used /admin/employees?tab=candidate — send them to New joiners.
  useEffect(() => {
    if (pageMode === "employees" && routeSearch.tab === "candidate") {
      void navigate({
        to: "/admin/hr/joiners",
        search: { rehire: routeSearch.rehire, review: routeSearch.edit ?? routeSearch.review } as never,
        replace: true,
      });
    }
  }, [pageMode, routeSearch.tab]);
  useEffect(() => {
    if (!routeSearch.rehire) return;
    const match = Array.from(rehireByCandidate.values()).find(
      (info) => info.request.id === routeSearch.rehire,
    );
    if (match) {
      if (pageMode !== "joiners") {
        void navigate({ to: "/admin/hr/joiners", search: { rehire: routeSearch.rehire } as never });
        return;
      }
      setRehireReviewTarget(match.request);
    }
  }, [routeSearch.rehire, rehireByCandidate]);

  const [viewMode, setViewMode] = useSessionState<"list" | "tree">("admin.employees:viewMode", "list");
  const [openWizard, setOpenWizard] = useState(false);
  const [wizardMode, setWizardMode] = useState<"candidate" | "employee">("candidate");
  const [editing, setEditing] = useState<Candidate | null>(null);
  const [openingCandidateId, setOpeningCandidateId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CandidateListItem | null>(null);
  const [postingsFor, setPostingsFor] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<CandidateListItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  // Read-only record view (View / eye / ?review= links). Editing only via the explicit Edit.
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [signTarget, setSignTarget] = useState<{ id: string; docType: DocType } | null>(null);
  const [offboardTarget, setOffboardTargetRaw] = useState<CandidateListItem | null>(null);
  const setOffboardTarget = (c: CandidateListItem | null) => {
    if (c && !canOffboard) {
      toast.error("You do not have permission to offboard employees");
      return;
    }
    setOffboardTargetRaw(c);
  };
  const [offboardReasonId, setOffboardReasonId] = useState<string>("");
  const [comebackMatch, setComebackMatch] = useState<ExistingCandidateMatch | null>(null);
  const [reactivateTarget, setReactivateTarget] = useState<CandidateListItem | null>(null);

  const offboardReasonsQuery = useQuery({
    queryKey: ["offboarding_reasons_lite"],
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("offboarding_reasons" as never)
        .select("id,name,enabled,sort_order")
        .eq("enabled", true)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true })
        .limit(100);
      if (error) throw error;
      return (data as unknown as Array<{ id: string; name: string }>) ?? [];
    },
  });
  const offboardReasons = offboardReasonsQuery.data ?? [];

  const assetsQuery = useQuery({
    queryKey: ["assets_lite_available"],
    enabled: openWizard || !!offboardTarget,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    queryFn: async () => {
      const [assetsRes, balRes, invItemsRes, invCatsRes] = await Promise.all([
        supabase
          .from("assets" as never)
          .select("id,name,category,enabled,unit_price")
          .eq("enabled", true)
          .order("name", { ascending: true })
          .limit(500),
        supabase
          .from("inv_stock_balances" as never)
          .select("qty,item_id,inv_items:item_id(name,enabled)"),
        supabase
          .from("inv_items" as never)
          .select("id,name,category_id,enabled,standard_issue_price")
          .eq("enabled", true)
          .order("name", { ascending: true })
          .limit(1000),
        supabase.from("inv_item_categories" as never).select("id,name"),
      ]);
      if (assetsRes.error) throw assetsRes.error;
      if (balRes.error) throw balRes.error;
      if (invItemsRes.error) throw invItemsRes.error;
      if (invCatsRes.error) throw invCatsRes.error;

      const rows =
        (assetsRes.data as unknown as Array<{
          id: string;
          name: string;
          category: string;
          unit_price: number | string | null;
        }>) ?? [];
      const availByName = new Map<string, number>();
      const availByItemId = new Map<string, number>();
      type BalRow = {
        qty: number | string;
        item_id: string;
        inv_items: { name: string; enabled: boolean } | null;
      };
      for (const b of (balRes.data as unknown as BalRow[]) ?? []) {
        const q = Number(b.qty ?? 0);
        if (b.item_id) availByItemId.set(b.item_id, (availByItemId.get(b.item_id) ?? 0) + q);
        const it = b.inv_items;
        if (!it || it.enabled === false) continue;
        const key = (it.name ?? "").trim().toLowerCase();
        if (!key) continue;
        availByName.set(key, (availByName.get(key) ?? 0) + q);
      }

      const catNameById = new Map(
        ((invCatsRes.data as unknown as Array<{ id: string; name: string }>) ?? []).map((c) => [
          c.id,
          c.name,
        ]),
      );
      const assetNameSet = new Set(rows.map((r) => (r.name ?? "").trim().toLowerCase()));
      const invRows = (
        (invItemsRes.data as unknown as Array<{
          id: string;
          name: string;
          category_id: string | null;
          standard_issue_price: number | string | null;
        }>) ?? []
      )
        .filter((it) => !assetNameSet.has((it.name ?? "").trim().toLowerCase()))
        .map((it) => ({
          id: it.id,
          name: it.name,
          category: (it.category_id && catNameById.get(it.category_id)) || "Inventory",
          available_qty: availByItemId.get(it.id) ?? 0,
          unit_price: Number(it.standard_issue_price ?? 0) || 0,
        }));

      // Asset Manager items (ID card, phone, laptop…) are not stock-tracked unless an
      // inventory item carries the same name; untracked ones stay pickable (available_qty undefined).
      const invNameSet = new Set(
        ((invItemsRes.data as unknown as Array<{ name: string }>) ?? []).map((it) => (it.name ?? "").trim().toLowerCase()),
      );
      const merged = rows.map((a) => ({
        ...a,
        available_qty: invNameSet.has((a.name ?? "").trim().toLowerCase())
          ? availByName.get((a.name ?? "").trim().toLowerCase()) ?? 0
          : undefined,
        unit_price: Number(a.unit_price ?? 0) || 0,
      }));
      return [...merged, ...invRows];
    },
  });
  const assets = assetsQuery.data ?? [];

  // Filters
  const [filterRole, setFilterRole] = useSessionState<string>("admin.employees:filterRole", "all");
  const [filterDesignation, setFilterDesignation] = useSessionState<string>("admin.employees:filterDesignation", "all");
  const [filterCustomer, setFilterCustomer] = useSessionState<string>("admin.employees:filterCustomer", "all");
  const [filterUnit, setFilterUnit] = useSessionState<string>("admin.employees:filterUnit", "all");
  const [filterManager, setFilterManager] = useSessionState<string>("admin.employees:filterManager", "all");
  const [filterEnabled, setFilterEnabled] = useSessionState<"all" | "enabled" | "disabled">("admin.employees:filterEnabled", "all");
  const [filterBillable, setFilterBillable] = useSessionState<"all" | "billable" | "nonbillable">("admin.employees:filterBillable", "all");
  const [filterOffboardReason, setFilterOffboardReason] = useSessionState<string>("admin.employees:filterOffboardReason", "all");
  useEffect(() => {
    setFilterOffboardReasonEarly(filterOffboardReason !== "all");
  }, [filterOffboardReason]);
  const [filterDepartment, setFilterDepartment] = useSessionState<string>("admin.employees:filterDepartment", "all");

  const departmentsListQuery = useDepartmentsLite();
  const departmentsList = departmentsListQuery.data ?? [];
  const deptMap = useMemo(
    () => new Map(departmentsList.map((d) => [d.id, d.name])),
    [departmentsList],
  );

  const DEFAULT_FILTERS_VIS = {
    role: true,
    designation: true,
    department: false,
    customer: true,
    unit: false,
    manager: false,
    enabled: true,
    billable: false,
    offboardReason: false,
  };
  const [filtersVisible, setFiltersVisible] = useState<typeof DEFAULT_FILTERS_VIS>(() => {
    if (typeof window === "undefined") return DEFAULT_FILTERS_VIS;
    try {
      const raw = localStorage.getItem("employees.filterPrefs");
      if (raw) return { ...DEFAULT_FILTERS_VIS, ...JSON.parse(raw) };
    } catch {}
    return DEFAULT_FILTERS_VIS;
  });
  useEffect(() => {
    try {
      localStorage.setItem("employees.filterPrefs", JSON.stringify(filtersVisible));
    } catch {}
  }, [filtersVisible]);

  // Configurable columns for the Employees table
  const DEFAULT_COLUMNS_VIS = {
    mobile: true,
    email: false,
    unit: true,
    designation: true,
    department: false,
    reportsTo: false,
    role: false,
    dob: false,
    doj: false,
    active: false,
  };
  const COLUMN_PREFS_KEY = "employees.columnPrefs.v3";
  const [columnsVisible, setColumnsVisible] = useState<typeof DEFAULT_COLUMNS_VIS>(() => {
    if (typeof window === "undefined") return DEFAULT_COLUMNS_VIS;
    try {
      const raw = localStorage.getItem(COLUMN_PREFS_KEY);
      if (raw) return { ...DEFAULT_COLUMNS_VIS, ...JSON.parse(raw) };
    } catch {}
    return DEFAULT_COLUMNS_VIS;
  });
  useEffect(() => {
    try {
      localStorage.setItem(COLUMN_PREFS_KEY, JSON.stringify(columnsVisible));
    } catch {}
  }, [columnsVisible]);

  const fmtDate = (d: string | null | undefined) => {
    if (!d) return "—";
    try {
      return new Date(d).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    } catch {
      return d;
    }
  };

  // Customers (org filter) + scope assignments
  const { customers } = useCustomers();
  const { branches } = useBranches();
  const { states } = useStates();
  const scopeQuery = useScopeAssignments();
  const scopeAssignments = scopeQuery.data ?? [];

  const unitMap = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  const desigMap = useMemo(() => new Map(designations.map((d) => [d.id, d])), [designations]);

  const { candidateId: currentCandidateId, isLoading: roleLoading } = useCurrentUserRole();
  const candidateUnitsQuery = useCandidateUnits();
  /**
   * Fallback unit for the list: `candidates.unit_id` mirrors the primary unit,
   * but older / non-billable records may only have rows in `candidate_units`.
   */
  const primaryUnitIdByCandidate = useMemo(() => {
    const m = new Map<string, string>();
    for (const cu of candidateUnitsQuery.data ?? []) {
      if (!cu.unit_id) continue;
      if (cu.is_primary || !m.has(cu.candidate_id)) m.set(cu.candidate_id, cu.unit_id);
    }
    return m;
  }, [candidateUnitsQuery.data]);
  const unitOfCandidate = (c: { id: string; unit_id: string | null }) => {
    const id = c.unit_id || primaryUnitIdByCandidate.get(c.id) || null;
    return id ? unitMap.get(id) : undefined;
  };
  /**
   * Every client site a person covers. A Field Officer's `unit_id` is only their
   * Radiant home/base unit — their real coverage lives in `candidate_units`.
   */
  const siteIdsByCandidate = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const cu of candidateUnitsQuery.data ?? []) {
      if (!cu.unit_id) continue;
      const list = m.get(cu.candidate_id);
      if (list) {
        if (!list.includes(cu.unit_id)) list.push(cu.unit_id);
      } else m.set(cu.candidate_id, [cu.unit_id]);
    }
    return m;
  }, [candidateUnitsQuery.data]);
  const siteCountOf = (candidateId: string) => siteIdsByCandidate.get(candidateId)?.length ?? 0;
  const [siteMapTarget, setSiteMapTarget] = useState<CandidateListItem | null>(null);
  const [siteMapSearch, setSiteMapSearch] = useState("");
  const siteMapRows = useMemo(() => {
    if (!siteMapTarget) return [];
    const q = siteMapSearch.trim().toLowerCase();
    return (siteIdsByCandidate.get(siteMapTarget.id) ?? [])
      .map((id) => unitMap.get(id))
      .filter((u): u is NonNullable<typeof u> => !!u)
      .filter(
        (u) =>
          !q ||
          matchesSearchText(q, [u.name, u.code, u.customer_name]),
      )
      .sort(
        (a, b) =>
          (a.customer_name ?? "").localeCompare(b.customer_name ?? "") ||
          (a.name ?? "").localeCompare(b.name ?? ""),
      );
  }, [siteMapTarget, siteMapSearch, siteIdsByCandidate, unitMap]);
  /** The saved employee classification is authoritative; unit mappings are operational scope. */
  const isBillableCandidate = (c: Pick<CandidateListItem, "non_billable">) => !c.non_billable;
  const NOMANS_UNIT_ID = NOMANS_UNIT_ID_CONST;

  /**
   * A field officer's own scope, resolved from their scope assignments plus
   * legacy candidate_units rows.
   *
   * NOTE: `scope_type='branch'` on a field officer is their **Home Branch**
   * (payroll/employment marker — always Radiant's own branch). It is NOT an
   * operational scope and must never be expanded into every unit of that
   * branch, otherwise the FO sees the whole organisation's units.
   */
  const myScope = useMemo(() => {
    if (!isFieldOfficer || !currentCandidateId)
      return { unitIds: [] as string[], customerIds: [] as string[] };
    const mine = scopeAssignments.filter((s) => s.candidate_id === currentCandidateId);
    const unitIds = new Set(mine.filter((s) => s.scope_type === "unit").map((s) => s.scope_id));
    const customerIds = new Set(
      mine.filter((s) => s.scope_type === "customer").map((s) => s.scope_id),
    );
    for (const cu of candidateUnitsQuery.data ?? []) {
      if (cu.candidate_id === currentCandidateId && cu.unit_id) unitIds.add(cu.unit_id);
    }
    // Always include "No Man's Land" as a fallback unit for FO onboarding.
    unitIds.add(NOMANS_UNIT_ID);
    return { unitIds: Array.from(unitIds), customerIds: Array.from(customerIds) };
  }, [isFieldOfficer, currentCandidateId, scopeAssignments, candidateUnitsQuery.data]);

  /**
   * Field officers get their handful of clients fetched directly instead of
   * waiting on (and filtering) the ~4,000-row client master, which regularly
   * exceeded the query timeout and made onboarding look unassigned.
   */
  const myUnitsQuery = useQuery({
    queryKey: ["admin", "fo-scoped-units", myScope.unitIds, myScope.customerIds],
    enabled: isFieldOfficer && (myScope.unitIds.length > 0 || myScope.customerIds.length > 0),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<UnitLite[]> => {
      const cols =
        "id,code,name,customer_id,branch_id,uniform_included,uniform_fee_amount,is_billable";
      const results = await Promise.all([
        myScope.unitIds.length
          ? supabase
              .from("units" as never)
              .select(cols)
              .eq("status", "active")
              .in("id", myScope.unitIds)
          : Promise.resolve({ data: [], error: null }),
        myScope.customerIds.length
          ? supabase
              .from("units" as never)
              .select(cols)
              .eq("status", "active")
              .in("customer_id", myScope.customerIds)
              .limit(500)
          : Promise.resolve({ data: [], error: null }),
      ]);
      const rows = new Map<string, UnitLite>();
      for (const res of results) {
        if (res.error) throw res.error;
        for (const u of (res.data as unknown as UnitLite[]) ?? []) rows.set(u.id, u);
      }
      const list = Array.from(rows.values());
      const custIds = Array.from(
        new Set(list.map((u) => u.customer_id).filter(Boolean)),
      ) as string[];
      let custMap = new Map<string, string>();
      if (custIds.length) {
        const { data: cs } = await supabase
          .from("customers" as never)
          .select("id,name")
          .in("id", custIds);
        custMap = new Map(
          ((cs ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]),
        );
      }
      return list
        .map((u) => ({
          ...u,
          customer_name: u.customer_id ? (custMap.get(u.customer_id) ?? "") : "",
        }))
        .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    },
  });

  const scopedUnitsForWizard = useMemo(() => {
    if (!isFieldOfficer) return units;
    if (!currentCandidateId) return [] as typeof units;
    const unitIds = new Set(myScope.unitIds);
    const customerIds = new Set(myScope.customerIds);
    const merged = new Map<string, UnitLite>();
    for (const u of myUnitsQuery.data ?? []) merged.set(u.id, u);
    for (const u of units) {
      if (merged.has(u.id)) continue;
      const custId = (u as { customer_id?: string | null }).customer_id ?? null;
      if (unitIds.has(u.id) || (custId != null && customerIds.has(custId))) merged.set(u.id, u);
    }
    return Array.from(merged.values());
  }, [isFieldOfficer, currentCandidateId, myScope, units, myUnitsQuery.data]);
  const scopedUnitIdSet = useMemo(
    () => new Set(scopedUnitsForWizard.map((u) => u.id)),
    [scopedUnitsForWizard],
  );

  // "You have no clients assigned" must only appear once every source that can
  // supply clients has actually settled — otherwise a slow client master reads
  // as an unassigned field officer.
  const scopeStillLoading =
    isFieldOfficer &&
    (roleLoading ||
      scopeQuery.isLoading ||
      !currentCandidateId ||
      candidateUnitsQuery.isLoading ||
      myUnitsQuery.isLoading ||
      myUnitsQuery.isFetching ||
      (unitsQuery.isLoading && (myUnitsQuery.data?.length ?? 0) === 0));

  // Search text is built once per list load; each keystroke only runs a cheap
  // compiled test, and filtering is deferred so typing never waits on the list.
  const searchHayById = useMemo(() => {
    const m = new Map<string, SearchHay>();
    for (const c of rowCandidates)
      m.set(c.id, buildSearchHay([c.full_name, c.aadhaar_number, c.mobile, c.email, c.candidate_code, c.employee_code]));
    return m;
  }, [rowCandidates]);
  const deferredSearch = useDeferredValue(search);
  const searchTest = useMemo(() => compileSearch(deferredSearch), [deferredSearch]);
  const matchesSearch = (c: CandidateListItem) => {
    if (!searchTest) return true;
    const hay = searchHayById.get(c.id);
    return hay ? searchTest(hay) : true;
  };

  const matchesFilters = (c: CandidateListItem) => {
    if (filterRole !== "all" && c.role_key !== filterRole) return false;
    if (filterDesignation !== "all" && c.designation_id !== filterDesignation) return false;
    if (filterUnit !== "all" && (unitOfCandidate(c)?.id ?? c.unit_id) !== filterUnit) return false;
    if (filterDepartment !== "all") {
      if (filterDepartment === "none") {
        if (c.department_id) return false;
      } else if (c.department_id !== filterDepartment) return false;
    }
    if (filterCustomer !== "all") {
      const unit = unitOfCandidate(c);
      if (!unit || unit.customer_id !== filterCustomer) return false;
    }
    if (filterManager !== "all" && c.reports_to !== filterManager) return false;
    if (filterEnabled === "enabled" && !c.is_enabled) return false;
    if (filterEnabled === "disabled" && c.is_enabled) return false;
    if (filterBillable !== "all") {
      // Use the employee's persisted classification. Non-billable staff can
      // have operational unit mappings without becoming billable employees.
      const isBillable = isBillableCandidate(c);
      if (filterBillable === "billable" && !isBillable) return false;
      if (filterBillable === "nonbillable" && isBillable) return false;
    }
    if (filterOffboardReason !== "all") {
      if (filterOffboardReason === "none") {
        if (c.offboarding_reason_id) return false;
      } else if (c.offboarding_reason_id !== filterOffboardReason) {
        return false;
      }
    }
    return true;
  };

  const isEmployeeStatus = (s: string) => s === "approved" || s === "active" || s === "inactive";

  const supersededEmployeeIds = useMemo(() => {
    const recordsByMobile = new Map<string, CandidateListItem[]>();
    for (const c of candidates) {
      const mobile = c.mobile?.trim();
      if (!mobile) continue;
      if (!recordsByMobile.has(mobile)) recordsByMobile.set(mobile, []);
      recordsByMobile.get(mobile)!.push(c);
    }

    const ids = new Set<string>();
    for (const list of recordsByMobile.values()) {
      const employeeRecords = list.filter((c) => isEmployeeStatus(c.status));
      if (employeeRecords.length <= 1) continue;

      const nonInactiveRecords = list.filter((c) => c.status !== "inactive");
      const visibleEmployee = nonInactiveRecords
        .filter((c) => isEmployeeStatus(c.status))
        .sort(preferredEmployeeRecordFirst)[0];

      if (nonInactiveRecords.length > 0 && !visibleEmployee) {
        // A pending reactivation/onboarding exists for this mobile; hide older inactive employee cards.
        for (const c of employeeRecords) ids.add(c.id);
        continue;
      }

      const keep = visibleEmployee ?? [...employeeRecords].sort(preferredEmployeeRecordFirst)[0];
      for (const c of employeeRecords) {
        if (c.id !== keep.id) ids.add(c.id);
      }
    }
    return ids;
  }, [candidates]);

  const mineScope = useOperationalUnitScope();
  // Searching: best matches on top (ID / name / phone that equals or starts with the text), active before inactive.
  const rankHits = <T extends CandidateListItem>(list: T[]) =>
    rankBySearch(
      list,
      deferredSearch,
      (c) => [c.employee_code, c.full_name, c.mobile, c.candidate_code, c.email, c.aadhaar_number],
      (c) => (c.is_enabled && c.status !== "inactive" ? 0 : 1),
    );
  const employees = useMemo(
    () =>
      rankHits(rowCandidates.filter((c) => {
        if (!isEmployeeStatus(c.status)) return false;
        if (rehireByCandidate.has(c.id)) return false;
        if (supersededEmployeeIds.has(c.id)) return false;
        if (!matchesSearch(c)) return false;
        if (!matchesFilters(c)) return false;
        if (mineScope.isScoped && (!c.unit_id || !mineScope.unitIds.has(c.unit_id))) return false;
        if (isFieldOfficer) {
          // FO sees active employees only within his assigned units.
          if (!c.unit_id || !scopedUnitIdSet.has(c.unit_id)) return false;
        }
        return sectionOf(c) === empStatusTab;
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      rowCandidates,
      supersededEmployeeIds,
      rehireByCandidate,
      searchTest,
      deferredSearch,
      searchHayById,
      filterRole,
      filterDesignation,
      filterCustomer,
      filterUnit,
      filterManager,
      filterEnabled,
      filterBillable,
      filterOffboardReason,
      filterDepartment,
      units,
      designations,
      isFieldOfficer,
      scopedUnitIdSet,
      empStatusTab,
      !temporaryPeople,
      mineScope.isScoped,
      mineScope.unitIds,
    ],
  );
  const onMyHiringSide = useCallback((c: { non_billable?: boolean | null }) => (c.non_billable ? hiresStaff : hiresField), [hiresStaff, hiresField]);
  const candidateRows = useMemo(
    () =>
      rankHits(rowCandidates.filter((c) => {
        const hasRehire = rehireByCandidate.has(c.id);
        if (isEmployeeStatus(c.status) && !hasRehire) return false;
        if (!onMyHiringSide(c)) return false;
        if (!matchesSearch(c)) return false;
        if (isFieldOfficer) {
          // FO sees pending/rejected/draft submissions within his units,
          // plus his own submissions regardless of unit (in case unit not yet set).
          const inMyUnits = !!c.unit_id && scopedUnitIdSet.has(c.unit_id);
          const isMine = !!currentUserId && c.created_by === currentUserId;
          if (!inMyUnits && !isMine) return false;
          if (c.status === "approved" && !hasRehire) return false;
        }
        return true;
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowCandidates, rehireByCandidate, searchTest, deferredSearch, searchHayById, isFieldOfficer, currentUserId, scopedUnitIdSet, onMyHiringSide],
  );

  const pgEmployees = usePagination(employees);
  // Only to look at until the whole list is in: never searched, counted, exported or edited from.
  const firstRows = !candidatesQuery.isLoading || deferredSearch.trim() || isFieldOfficer || roleLoading || mineScope.isLoading ? []
    : (firstQuery.data ?? []).filter((c) => isEmployeeStatus(c.status) && !rehireByCandidate.has(c.id) && matchesFilters(c)
      && (!mineScope.isScoped || (!!c.unit_id && mineScope.unitIds.has(c.unit_id))) && sectionOf(c) === empStatusTab).slice(0, pgEmployees.pageSize);
  const pgCandidates = usePagination(candidateRows);

  // ---------------- Export ---------------- //
  const [exporting, setExporting] = useState(false);
  const [docsExportOpen, setDocsExportOpen] = useState(false);

  const roleNameOf = (key: string | null | undefined) =>
    rolesList.find((r) => r.key === key)?.name ?? key ?? "";
  const unitLabel = (id: string | null | undefined) => {
    if (!id) return "";
    const u = unitMap.get(id);
    return u ? `${u.code} — ${u.name}` : "";
  };
  const customerNameOfUnit = (id: string | null | undefined) => {
    if (!id) return "";
    const u = unitMap.get(id);
    if (!u?.customer_id) return u?.customer_name ?? "";
    return customers.find((c) => c.id === u.customer_id)?.name ?? u.customer_name ?? "";
  };
  const desigName = (id: string | null | undefined) => (id && desigMap.get(id)?.name) || "";
  const candidateById = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates]);
  const managerName = (id: string | null | undefined) =>
    (id && candidateById.get(id)?.full_name) || "";
  const offboardReasonName = (id: string | null | undefined) =>
    (id && offboardReasons.find((r) => r.id === id)?.name) || "";

  const buildSummaryRow = (c: CandidateListItem) => ({
    employee_code: c.employee_code || "",
    candidate_code: c.candidate_code || "",
    full_name: c.full_name || "",
    // Exports carry Aadhaar masked unless the user may see hidden details (employees::view_sensitive).
    aadhaar_number: canExplicit("employees", "view_sensitive") ? c.aadhaar_number || "" : maskSensitive("aadhaar_number", c.aadhaar_number),
    mobile: c.mobile || "",
    email: c.email || "",
    role: roleNameOf(c.role_key),
    designation: desigName(c.designation_id),
    unit: unitLabel(c.unit_id),
    customer: customerNameOfUnit(c.unit_id),
    reports_to: managerName(c.reports_to),
    status: csvStatus(c.status),
    enabled: csvYesNo(c.is_enabled),
    no_hire: csvYesNo(c.no_hire),
    offboarding_reason: offboardReasonName(c.offboarding_reason_id),
    offboarded_at: csvDate(c.offboarded_at),
    assigned_assets: csvJoin(
      (c.assigned_asset_ids ?? [])
        .map((aid) => assets.find((a) => a.id === aid)?.name)
        .filter(Boolean),
    ),
    rejection_reason: c.rejection_reason || "",
  });

  const SUMMARY_COLS = [
    { key: "employee_code", header: "Employee code" },
    { key: "candidate_code", header: "Candidate code" },
    { key: "full_name", header: "Full name" },
    { key: "aadhaar_number", header: "Aadhaar" },
    { key: "mobile", header: "Mobile" },
    { key: "email", header: "Email" },
    { key: "role", header: "Role" },
    { key: "designation", header: "Designation" },
    { key: "unit", header: "Client" },
    { key: "customer", header: "Customer" },
    { key: "reports_to", header: "Reports to" },
    { key: "status", header: "Status" },
    { key: "enabled", header: "Enabled" },
    { key: "no_hire", header: "Do not re-hire" },
    { key: "offboarding_reason", header: "Offboarding reason" },
    { key: "offboarded_at", header: "Offboarded at" },
    { key: "assigned_assets", header: "Assigned assets" },
    { key: "rejection_reason", header: "Rejection reason" },
  ];

  const flattenValue = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "object") {
      try {
        return JSON.stringify(v);
      } catch {
        return String(v);
      }
    }
    return String(v);
  };

  const fetchFullCandidates = async (ids: string[]) => {
    if (ids.length === 0) return [] as Array<Record<string, unknown>>;
    const rows = await fetchInChunks<Record<string, unknown>>(ids, (chunk, from, to) =>
      supabase.from("candidates" as never).select("*").in("id", chunk).order("id").range(from, to) as never,
    );
    if (rows.length < new Set(ids).size) throw new Error(`Only ${rows.length} of ${new Set(ids).size} records could be read. Nothing was exported; try again.`);
    // Aadhaar, PAN, bank details etc. leave the system only with the hidden-details switch.
    return canExplicit("employees", "view_sensitive") ? rows : rows.map(withoutHiddenDetails);
  };

  const handleExport = async (kind: "summary-csv" | "full-csv" | "full-json") => {
    const sourceRows = tab === "employee" ? employees : candidateRows;
    if (sourceRows.length === 0) {
      toast.error("Nothing to export");
      return;
    }
    setExporting(true);
    try {
      const prefix = tab === "employee" ? "employees" : "candidates";
      if (kind === "summary-csv") {
        downloadCsv(prefix + "-summary", sourceRows.map(buildSummaryRow), SUMMARY_COLS);
      } else {
        const full = await fetchFullCandidates(sourceRows.map((r) => r.id));
        // enrich with friendly joins
        const enriched = full.map((row) => {
          const id = row.id as string;
          const src = sourceRows.find((s) => s.id === id);
          return {
            ...row,
            _role_name: roleNameOf((row.role_key as string) ?? src?.role_key),
            _designation_name: desigName(
              (row.designation_id as string) ?? src?.designation_id ?? null,
            ),
            _unit_label: unitLabel((row.unit_id as string) ?? src?.unit_id ?? null),
            _customer_name: customerNameOfUnit((row.unit_id as string) ?? src?.unit_id ?? null),
            _reports_to_name: managerName((row.reports_to as string) ?? src?.reports_to ?? null),
            _offboarding_reason_name: offboardReasonName(
              (row.offboarding_reason_id as string) ?? src?.offboarding_reason_id ?? null,
            ),
            _assigned_asset_names: csvJoin(
              ((row.assigned_asset_ids as string[]) ?? src?.assigned_asset_ids ?? [])
                .map((aid: string) => assets.find((a) => a.id === aid)?.name)
                .filter(Boolean),
            ),
          };
        });
        if (kind === "full-json") {
          const blob = new Blob([JSON.stringify(enriched, null, 2)], {
            type: "application/json;charset=utf-8;",
          });
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
          await saveFile(blob, `${prefix}-full-${stamp}.json`);
        } else {
          // full-csv: union of all keys, flatten objects to JSON strings
          const keySet = new Set<string>();
          for (const r of enriched) for (const k of Object.keys(r)) keySet.add(k);
          const keys = Array.from(keySet);
          const cols = keys.map((k) => ({ key: k, header: k }));
          const rows = enriched.map((r) => {
            const out: Record<string, string> = {};
            for (const k of keys) out[k] = flattenValue((r as Record<string, unknown>)[k]);
            return out;
          });
          downloadCsv(prefix + "-full", rows, cols);
        }
      }
      await logActivity({
        module: "Employees",
        action: "export",
        entityType: "candidate",
        entityLabel: `${sourceRows.length} ${prefix} (${kind})`,
      });
      // CSV kinds only open the export chooser here; its progress card reports the result.
      if (kind === "full-json") toast.success(`Exported ${sourceRows.length} ${prefix}`);
    } catch (e) {
      toast.error(errorText(e, "Export failed"));
    } finally {
      setExporting(false);
    }
  };

  const fieldOfficers = useMemo(
    () => candidates.filter((c) => c.role_key === "field_officer" && isEmployeeStatus(c.status)),
    [candidates],
  );
  const scopeByCandidate = useMemo(() => {
    const m = new Map<string, ScopeAssignment[]>();
    for (const s of scopeAssignments) {
      if (!m.has(s.candidate_id)) m.set(s.candidate_id, []);
      m.get(s.candidate_id)!.push(s);
    }
    return m;
  }, [scopeAssignments]);

  const stats = useMemo(() => {
    // Candidate-tab stats (only non-employee status records)
    const candidateOnly = candidates.filter(
      (c) => (!isEmployeeStatus(c.status) || rehireByCandidate.has(c.id)) && onMyHiringSide(c),
    );
    const candTotal = candidateOnly.length;
    const candDrafts = candidateOnly.filter((c) => c.status === "draft").length;
    const candPending = candidateOnly.filter((c) => c.status === "pending").length;
    const candRejected = candidateOnly.filter((c) => c.status === "rejected").length;

    // Employee-tab stats (employees only)
    const employeeOnly = candidates.filter(
      (c) =>
        isEmployeeStatus(c.status) &&
        !supersededEmployeeIds.has(c.id) &&
        !rehireByCandidate.has(c.id) &&
        // Counts follow the same unit scope as the list (field officers, "my team" scope).
        (!mineScope.isScoped || (!!c.unit_id && mineScope.unitIds.has(c.unit_id))) &&
        (!isFieldOfficer || (!!c.unit_id && scopedUnitIdSet.has(c.unit_id))),
    );
    const empActive = employeeOnly.filter((c) => c.is_enabled && c.status !== "inactive").length;
    const empTemporary = employeeOnly.filter((c) => sectionOf(c) === "temporary").length;
    const empToComplete = employeeOnly.filter((c) => sectionOf(c) === "to_complete").length;
    // Inactive people load only when their tab opens — until then use the server count.
    const loadedInactive = employeeOnly.length - empActive;
    // The server count is company-wide, so scoped viewers only count what they have loaded.
    const scopedView = isFieldOfficer || mineScope.isScoped;
    const empInactive = candidatesQuery.inactiveLoaded || scopedView ? loadedInactive : Math.max(loadedInactive, candidatesQuery.inactiveCount ?? 0);
    const empTotal = empActive + empInactive;
    const empBillable = employeeOnly.filter((c) => !c.non_billable && c.is_enabled && c.status !== "inactive").length;
    const empNonBillable = empActive - empBillable;

    return {
      candTotal,
      candDrafts,
      candPending,
      candRejected,
      empTotal,
      empActive,
      empTemporary,
      empToComplete,
      empInactive,
      empBillable,
      empNonBillable,
    };
  }, [candidates, supersededEmployeeIds, rehireByCandidate, candidatesQuery.inactiveLoaded, candidatesQuery.inactiveCount, isFieldOfficer, scopedUnitIdSet, mineScope, !temporaryPeople, onMyHiringSide]);

  const deleteMut = useMutation({
    mutationFn: async (c: CandidateListItem) => {
      const { data, error } = await supabase
        .from("candidates" as never)
        .delete()
        .eq("id", c.id)
        .select("id");
      if (error) throw error;
      if (!data || (data as unknown as { id: string }[]).length === 0) {
        throw new Error("You don't have permission to delete this candidate.");
      }
      await logActivity({
        module: "Employees",
        action: "delete",
        entityType: "candidate",
        entityId: c.id,
        entityLabel: c.full_name || c.aadhaar_number,
        before: c as unknown as Record<string, unknown>,
      });
    },
    onSuccess: () => {
      toast.success("Candidate deleted");
      qc.invalidateQueries({ queryKey: QK });
    },
    onError: (e) => toast.error(errorText(e, "Delete failed")),
  });

  const assignRoleMut = useMutation({
    mutationFn: async ({
      candidate,
      roleKey,
    }: {
      candidate: CandidateListItem;
      roleKey: string;
    }) => {
      const { data: saved, error } = await supabase
        .from("candidates" as never)
        .update({ role_key: roleKey } as unknown as never)
        .eq("id", candidate.id)
        .select("id");
      if (error) throw error;
      assertRowSaved(saved);
      await logActivity({
        module: "Employees",
        action: "assign_role",
        entityType: "candidate",
        entityId: candidate.id,
        entityLabel: candidate.full_name || candidate.employee_code,
        after: { role_key: roleKey },
        before: { role_key: candidate.role_key },
      });
    },
    onSuccess: (_d, vars) => {
      showSavedEmployee({ ...vars.candidate, role_key: vars.roleKey });
      const roleName = rolesList.find((r) => r.key === vars.roleKey)?.name ?? vars.roleKey;
      toast.success(`Role set to ${roleName}`);
      void qc.invalidateQueries({ queryKey: QK, refetchType: "none" });
    },
    onError: (e) => toast.error(errorText(e, "Failed to assign role")),
  });

  const endSessionsOf = useServerFn(endOffboardedSessions);
  const toggleEnabledMut = useMutation({
    mutationFn: async ({
      candidate,
      enabled,
    }: {
      candidate: CandidateListItem;
      enabled: boolean;
    }) => {
      if (enabled && candidate.no_hire) {
        throw new Error("Employee is flagged Do not re-hire and cannot be reactivated.");
      }
      const patch: Record<string, unknown> = {
        is_enabled: enabled,
        status: enabled ? "active" : "inactive",
      };
      if (enabled) {
        patch.offboarding_reason_id = null;
        patch.offboarded_at = null;
      }
      const { data: saved, error } = await supabase
        .from("candidates" as never)
        .update(patch as unknown as never)
        .eq("id", candidate.id)
        .select("id");
      if (error) throw error;
      assertRowSaved(saved);
      await logActivity({
        module: "Employees",
        action: enabled ? "enable" : "disable",
        entityType: "candidate",
        entityId: candidate.id,
        entityLabel: candidate.full_name || candidate.employee_code,
        before: { is_enabled: candidate.is_enabled, status: candidate.status },
        after: { is_enabled: enabled, status: enabled ? "active" : "inactive" },
      });
    },
    onSuccess: (_d, vars) => {
      showSavedEmployee({ ...vars.candidate, is_enabled: vars.enabled, status: vars.enabled ? "active" : "inactive",
        ...(vars.enabled ? { offboarding_reason_id: null, offboarded_at: null } : {}) });
      toast.success(vars.enabled ? "Employee activated" : "Employee deactivated");
      void qc.invalidateQueries({ queryKey: DOCUMENT_FOLLOWUP_QK });
      void qc.invalidateQueries({ queryKey: QK, refetchType: "none" });
      void qc.invalidateQueries({ queryKey: [...QK, "inactive-count"] });
      // Switched off: whoever is still signed in with this number is signed out.
      if (!vars.enabled) void endSessionsOf({ data: { candidateId: vars.candidate.id } }).catch(() => undefined);
    },
    onError: (e) => toast.error(errorText(e, "Toggle failed")),
  });

  const reactivateMut = useMutation({
    mutationFn: async ({ candidate }: { candidate: CandidateListItem }) => {
      // Fetch fresh source row so we don't act on stale cache (e.g. no_hire just toggled)
      const { data: src, error: fetchErr } = await supabase
        .from("candidates" as never)
        .select("*")
        .eq("id", candidate.id)
        .single();
      if (fetchErr) throw fetchErr;
      const source = src as unknown as Record<string, unknown>;
      if (source.no_hire === true) {
        throw new Error(
          "Employee is flagged Do not re-hire. Uncheck it on the profile and save before reactivating.",
        );
      }

      const canDirectActivate =
        isSuperAdmin || ["admin", "super_admin", "hr", "leadership"].includes(roleKey ?? "");
      const newStatus = canDirectActivate ? "active" : "pending";
      const sourceMobile = typeof source.mobile === "string" ? source.mobile.trim() : "";

      // Check if a non-inactive record already exists for this mobile (pending reactivation
      // or an active employee). If so we cannot create/keep another one alongside it.
      let existingReactivation: {
        id: string;
        employee_code: string;
        full_name: string;
        status: string;
      } | null = null;
      if (sourceMobile) {
        const { data: existing, error: existingErr } = await supabase
          .from("candidates" as never)
          .select("id,employee_code,full_name,status")
          .eq("mobile", sourceMobile)
          .neq("id", candidate.id)
          .neq("status", "inactive")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (existingErr) throw existingErr;
        existingReactivation = (existing as typeof existingReactivation) ?? null;
      }
      if (existingReactivation) {
        const existing = existingReactivation as {
          id: string;
          employee_code: string;
          full_name: string;
          status: string;
        };
        // The mobile belongs to somebody who works here now: nothing was switched on.
        if (existing.status !== "pending")
          throw new Error(`This mobile number is used by ${existing.full_name} (${existing.employee_code || "no ID yet"}). Change it on that profile first, then switch this person on.`);
        // A pending record already exists — surface it instead of creating a duplicate.
        return { ...existing, reusedExisting: true } as ReactivationResult;
      }

      {
        // Switched off by mistake: the same record comes back on. A person who left and came back goes through the rehire form.
        const patch: Record<string, unknown> = {
          status: newStatus,
          is_enabled: canDirectActivate,
          no_hire: false,
          offboarding_reason_id: null,
          offboarded_at: null,
          rejection_reason: "",
          rejected_at: null,
        };
        const { data: updated, error: updateErr } = await supabase
          .from("candidates" as never)
          .update(patch as never)
          .eq("id", candidate.id)
          .select("id,employee_code,full_name,status")
          .single();
        if (updateErr) throw new Error(getMutationErrorMessage(updateErr, "Reactivation failed"));
        const rec = updated as unknown as ReactivationResult;
        await logActivity({
          module: "Employees",
          action: "reactivate",
          entityType: "candidate",
          entityId: rec.id,
          entityLabel: rec.full_name || rec.employee_code,
          before: { status: "inactive", employee_code: candidate.employee_code },
          after: { status: rec.status, employee_code: rec.employee_code, mode: "reuse" },
        });
        return rec;
      }
    },
    onSuccess: (rec) => {
      const reuseLabel = " (same employee ID)";
      if (rec.reusedExisting) {
        toast.success(
          `Reactivation is already pending HR/Admin approval for ${rec.full_name || rec.employee_code}`,
        );
        setTab("candidate");
      } else if (rec.status === "pending") {
        toast.success(`Reactivation submitted for HR/Admin approval${reuseLabel}`);
        setTab("candidate");
      } else {
        toast.success(`Reactivated as ${rec.employee_code || "new employee"}${reuseLabel}`);
        setTab("employee");
      }
      if (rec.sourceId) {
        qc.setQueryData<CandidateListItem[]>(
          QK_INACTIVE,
          (old) => old?.filter((row) => row.id !== rec.sourceId) ?? old,
        );
      }
      qc.invalidateQueries({ queryKey: QK });
    },
    onError: (e) => toast.error(getMutationErrorMessage(e, "Reactivation failed")),
  });

  const endSessions = useServerFn(endOffboardedSessions);
  const offboardMut = useMutation({
    mutationFn: async ({
      candidate,
      reasonId,
      reasonName,
      details,
      noHire,
    }: {
      candidate: CandidateListItem;
      reasonId: string;
      reasonName: string;
      details: OffboardingDetails;
      noHire: boolean;
    }) => {
      const returns = (details.inventory_returns ?? []).filter((r) => r.qty_returned > 0);
      const pendingFoId =
        returns.length > 0 && returns[0].destination_type === "field_officer"
          ? returns[0].destination_id
          : null;
      const isDeferred = !!pendingFoId;
      const nowIso = new Date().toISOString();

      // Look up FO name for the offboarding_details record (nice-to-have for UI).
      let foName: string | null = null;
      if (pendingFoId) {
        const { data: foRow } = await supabase
          .from("candidates" as never)
          .select("full_name,employee_code")
          .eq("id", pendingFoId)
          .maybeSingle();
        const fo = foRow as { full_name?: string; employee_code?: string } | null;
        foName = fo?.full_name || fo?.employee_code || null;
      }

      const enrichedDetails: OffboardingDetails = {
        ...details,
        pending_collection_fo_id: pendingFoId,
        pending_collection_fo_name: foName,
        collection_status: isDeferred ? "pending" : returns.length > 0 ? "completed" : null,
        collection_requested_at: isDeferred ? nowIso : (details.collection_requested_at ?? null),
        collection_completed_at: isDeferred ? null : returns.length > 0 ? nowIso : null,
      };

      const updatePayload: Record<string, unknown> = {
        offboarding_reason_id: reasonId,
        offboarding_details: enrichedDetails,
        no_hire: noHire,
      };
      if (isDeferred) {
        // Keep the employee active/enabled until the FO confirms collection.
        // Do NOT set offboarded_at here — finalisation happens on FO confirmation.
      } else {
        updatePayload.is_enabled = false;
        updatePayload.status = "inactive";
        updatePayload.offboarded_at = nowIso;
      }

      const { data: updated, error } = await supabase
        .from("candidates" as never)
        .update(updatePayload as unknown as never)
        .eq("id", candidate.id)
        .select("id");
      if (error) throw error;
      if (!updated || (updated as unknown as unknown[]).length === 0) {
        throw new Error(
          "You don't have permission to offboard this employee, or the record could not be updated.",
        );
      }

      if (isDeferred) {
        // Do NOT post inventory movements yet — the FO will confirm and then movements post.
        // Notify the selected Field Officer.
        try {
          const { data: uidRow } = await supabase.rpc(
            "get_user_id_by_candidate_id" as never,
            { _candidate_id: pendingFoId } as never,
          );
          const foUserId = (uidRow as unknown as string | null) ?? null;
          if (foUserId) {
            const itemsSummary = returns
              .map(
                (r) =>
                  `${r.item_name}${r.size_value ? " (" + r.size_value + ")" : ""} × ${r.qty_returned}`,
              )
              .join(", ");
            await createNotification({
              userId: foUserId,
              type: "offboarding_collection_pending",
              title: `Collection pending · ${candidate.full_name || candidate.employee_code}`,
              message: `HR has initiated offboarding. Please recover ${returns.length} item${returns.length === 1 ? "" : "s"}: ${itemsSummary}. Confirm in Uniform Manager → Collections.`,
              link: "/admin/inventory/collections",
              entityType: "candidate",
              entityId: candidate.id,
            });
          }
        } catch (e) {
          console.warn("Failed to notify field officer of pending collection", e);
        }
      } else if (returns.length) {
        // No pending FO handshake — collect directly through the stock RPC (one call per
        // receiving holder; the destination picker normally gives one).
        const byHolder = new Map<string, OffboardingInventoryReturn[]>();
        for (const r of returns) {
          const k = `${r.destination_type}:${r.destination_id}`;
          byHolder.set(k, [...(byHolder.get(k) ?? []), r]);
        }
        try {
          for (const group of byHolder.values()) {
            const holderType = group[0].destination_type;
            if (holderType !== "warehouse" && holderType !== "branch" && holderType !== "field_officer") {
              throw new Error(`Items cannot be returned to ${holderType}`);
            }
            await collectFromPerson({
              request_key: newRequestKey(),
              person_id: candidate.id,
              holder_type: holderType,
              holder_id: group[0].destination_id,
              notes: `Returned on offboarding · ${candidate.full_name || candidate.employee_code}`,
              lines: group.map((r) => ({
                item_id: r.item_id,
                size_value: r.size_value ?? "",
                qty: Math.abs(r.qty_returned),
                condition: /damag|torn|defect/i.test(r.remarks ?? "") ? ("damaged" as const) : ("good" as const),
              })),
            });
          }
        } catch (e) {
          console.error("Inventory return movement failed", e);
          toast.error(
            "Employee offboarded, but inventory return failed to post. Please review Stock Ledger.",
          );
        }
      }

      // Sign the person out everywhere (their sign-in is already blocked by the update above).
      if (!isDeferred) {
        await endSessions({ data: { candidateId: candidate.id } }).catch((e) =>
          console.warn("Could not end the offboarded person's sessions", e),
        );
      }

      // Tell the team: reporting managers (field officers) and HR / leadership approvers.
      try {
        const who = candidate.full_name || candidate.employee_code || "An employee";
        const what = isDeferred
          ? `${who}'s exit has started (${reasonName}). Login stays open until the uniform/asset collection is confirmed.`
          : `${who} has been offboarded (${reasonName}) and can no longer log in to Radiant.${noHire ? " Marked Do not rehire." : ""}`;
        const note = {
          type: isDeferred ? "employee_offboarding_started" : "employee_offboarded",
          title: isDeferred ? `Exit started · ${who}` : `Employee offboarded · ${who}`,
          message: what,
          link: "/admin/employees",
          entityType: "candidate",
          entityId: candidate.id,
        };
        await Promise.all([
          notifyReportingManagers(candidate.id, note),
          notifyOnboardingApprovers(note),
        ]);
      } catch (e) {
        console.warn("Offboarding notifications failed", e);
      }

      await logActivity({
        module: "Employees",
        action: isDeferred ? "offboard_requested" : "offboard",
        entityType: "candidate",
        entityId: candidate.id,
        entityLabel: candidate.full_name || candidate.employee_code,
        before: { is_enabled: candidate.is_enabled, status: candidate.status },
        after: {
          is_enabled: isDeferred ? candidate.is_enabled : false,
          status: isDeferred ? candidate.status : "inactive",
          offboarding_reason: reasonName,
          no_hire: noHire,
          offboarding_details: enrichedDetails,
          inventory_returns_count: returns.length,
          pending_collection_fo_id: pendingFoId,
        },
      });

      return { isDeferred, pendingFoName: foName };
    },
    onSuccess: (res) => {
      if (res?.isDeferred) {
        toast.success(
          `Offboarding submitted — awaiting inventory collection by ${res.pendingFoName ?? "field officer"}.`,
        );
      } else {
        toast.success("Employee offboarded");
      }
      qc.invalidateQueries({ queryKey: QK });
      qc.invalidateQueries({ queryKey: ["inv_stock_balances"] });
      qc.invalidateQueries({ queryKey: ["inv_stock_movements"] });
      void qc.invalidateQueries({ queryKey: DOCUMENT_FOLLOWUP_QK });
      setOffboardTarget(null);
      setOffboardReasonId("");
    },
    onError: (e) => toast.error(errorText(e, "Offboarding failed")),
  });

  const canEndExit = canAction("employees", "cancel_exit", "edit");
  const endExit = async (c: CandidateListItem, action: "cancel" | "close") => {
    const who = c.full_name || c.employee_code || "This employee";
    const ok = await confirmAction(action === "cancel"
      ? { title: "Cancel this exit?", description: `${who} stays an active employee. The officer is told not to collect the uniform.`, confirmText: "Cancel the exit", cancelText: "Go back" }
      : { title: "Close the exit now?", description: `${who} becomes inactive and can no longer log in. Uniform not returned stays on their name, and the officer can still collect it later.`, confirmText: "Close the exit", cancelText: "Go back", tone: "warning" });
    if (!ok) return;
    try {
      const { error } = await supabase.rpc((action === "cancel" ? "exit_cancel" : "exit_close_now") as never, { _candidate: c.id } as never);
      if (error) throw error;
      if (action === "close") {
        await endSessions({ data: { candidateId: c.id } }).catch((e) => console.warn("Could not end the offboarded person's sessions", e));
        const note = { type: "employee_offboarded", title: `Employee offboarded · ${who}`, message: `${who}'s exit is closed. The uniform is not back yet. They can no longer log in to Radiant.`, link: "/admin/employees", entityType: "candidate", entityId: c.id };
        void Promise.all([notifyReportingManagers(c.id, note), notifyOnboardingApprovers(note)]).catch(() => undefined);
      }
      toast.success(action === "cancel" ? "Exit cancelled" : "Exit closed");
      void qc.invalidateQueries({ queryKey: QK });
      void qc.invalidateQueries({ queryKey: DOCUMENT_FOLLOWUP_QK });
    } catch (e) {
      toast.error(errorText(e, "Could not change the exit"));
    }
  };

  const assignManagerMut = useMutation({
    mutationFn: async ({
      candidate,
      managerId,
    }: {
      candidate: CandidateListItem;
      managerId: string | null;
    }) => {
      const { data: saved, error } = await supabase
        .from("candidates" as never)
        .update({ reports_to: managerId } as unknown as never)
        .eq("id", candidate.id)
        .select("id");
      if (error) throw error;
      assertRowSaved(saved);
      await logActivity({
        module: "Employees",
        action: "assign_manager",
        entityType: "candidate",
        entityId: candidate.id,
        entityLabel: candidate.full_name || candidate.employee_code,
        before: { reports_to: candidate.reports_to },
        after: { reports_to: managerId },
      });
    },
    onSuccess: (_d, vars) => {
      showSavedEmployee({ ...vars.candidate, reports_to: vars.managerId });
      toast.success("Reporting manager updated");
      void qc.invalidateQueries({ queryKey: QK, refetchType: "none" });
    },
    onError: (e) => toast.error(errorText(e, "Failed to set manager")),
  });

  const managerOptions = useMemo(
    () =>
      candidates
        .filter((c) => isEmployeeStatus(c.status) && c.role_key !== "guard")
        .map((c) => ({
          id: c.id,
          label: c.full_name || c.employee_code || "—",
          hint: c.employee_code || "",
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [candidates],
  );

  const assignDesignationMut = useMutation({
    mutationFn: async ({
      candidate,
      designationId,
    }: {
      candidate: CandidateListItem;
      designationId: string | null;
    }) => {
      const { data: saved, error } = await supabase
        .from("candidates" as never)
        .update({ designation_id: designationId } as unknown as never)
        .eq("id", candidate.id)
        .select("id");
      if (error) throw error;
      assertRowSaved(saved);
      await logActivity({
        module: "Employees",
        action: "assign_designation",
        entityType: "candidate",
        entityId: candidate.id,
        entityLabel: candidate.full_name || candidate.employee_code,
        before: { designation_id: candidate.designation_id },
        after: { designation_id: designationId },
      });
    },
    onSuccess: (_d, vars) => {
      showSavedEmployee({ ...vars.candidate, designation_id: vars.designationId });
      toast.success("Designation updated");
      void qc.invalidateQueries({ queryKey: QK, refetchType: "none" });
    },
    onError: (e) => toast.error(errorText(e, "Failed to set designation")),
  });

  const assignDepartmentMut = useMutation({
    mutationFn: async ({
      candidate,
      departmentId,
    }: {
      candidate: CandidateListItem;
      departmentId: string | null;
    }) => {
      const { data: saved, error } = await supabase
        .from("candidates" as never)
        .update({ department_id: departmentId } as unknown as never)
        .eq("id", candidate.id)
        .select("id");
      if (error) throw error;
      assertRowSaved(saved);
      await logActivity({
        module: "Employees",
        action: "assign_department",
        entityType: "candidate",
        entityId: candidate.id,
        entityLabel: candidate.full_name || candidate.employee_code,
        before: { department_id: candidate.department_id },
        after: { department_id: departmentId },
      });
    },
    onSuccess: (_d, vars) => {
      showSavedEmployee({ ...vars.candidate, department_id: vars.departmentId });
      toast.success("Department updated");
      void qc.invalidateQueries({ queryKey: QK, refetchType: "none" });
    },
    onError: (e) => toast.error(errorText(e, "Failed to set department")),
  });

  const addScopeMut = useMutation({
    mutationFn: async (input: {
      candidate: CandidateListItem;
      scope_type: ScopeType;
      scope_id: string;
      scope_label: string;
    }) => {
      const { error } = await supabase.from("employee_scope_assignments" as never).insert({
        candidate_id: input.candidate.id,
        scope_type: input.scope_type,
        scope_id: input.scope_id,
        scope_label: input.scope_label,
      } as unknown as never);
      if (error) throw error;
      await logActivity({
        module: "Employees",
        action: "add_scope",
        entityType: "candidate",
        entityId: input.candidate.id,
        entityLabel: input.candidate.full_name || input.candidate.employee_code,
        after: {
          scope_type: input.scope_type,
          scope_id: input.scope_id,
          scope_label: input.scope_label,
        },
      });
    },
    onSuccess: () => {
      toast.success("Scope added");
      qc.invalidateQueries({ queryKey: QK_SCOPE_ASSIGNMENTS });
    },
    onError: (e) => toast.error(errorText(e, "Failed to add scope")),
  });

  const removeScopeMut = useMutation({
    mutationFn: async ({
      scope,
      candidate,
    }: {
      scope: ScopeAssignment;
      candidate: CandidateListItem;
    }) => {
      const { error } = await supabase
        .from("employee_scope_assignments" as never)
        .delete()
        .eq("id", scope.id);
      if (error) throw error;
      await logActivity({
        module: "Employees",
        action: "remove_scope",
        entityType: "candidate",
        entityId: candidate.id,
        entityLabel: candidate.full_name || candidate.employee_code,
        before: {
          scope_type: scope.scope_type,
          scope_id: scope.scope_id,
          scope_label: scope.scope_label,
        },
      });
    },
    onSuccess: () => {
      toast.success("Scope removed");
      qc.invalidateQueries({ queryKey: QK_SCOPE_ASSIGNMENTS });
    },
    onError: (e) => toast.error(errorText(e, "Failed to remove scope")),
  });

  const [scopeTarget, setScopeTarget] = useState<CandidateListItem | null>(null);

  const approveMut = useMutation({
    mutationFn: async (cIn: CandidateListItem) => {
      // Refetch the candidate live — the list snapshot can be stale on
      // assigned_asset_ids / reports_to / unit_id, which silently skipped
      // the issuance handshake and the FO push.
      let c: CandidateListItem = cIn;
      try {
        const { data: fresh } = await supabase
          .from("candidates" as never)
          .select(
            "id,full_name,role_key,unit_id,reports_to,assigned_asset_ids,aadhaar_number,designation_id,created_by",
          )
          .eq("id", cIn.id)
          .maybeSingle();
        if (fresh) {
          const f = fresh as Partial<CandidateListItem>;
          c = {
            ...cIn,
            ...f,
            assigned_asset_ids: normalizeIdArray(f.assigned_asset_ids ?? cIn.assigned_asset_ids),
          };
        }
      } catch {
        /* fall back to snapshot */
      }

      // Onboarding-issuance handshake (mirrors offboarding-collection):
      // If the candidate has assets to be issued and a Field Officer we can
      // resolve, we mark them "approved" with a pending-issuance flag. The FO
      // then uses the standard Issuances flow, and guard OTP acknowledgement
      // flips the row to "active".
      const guardRoles = new Set(["guard", "security_guard"]);
      const assignedAssetIds = normalizeIdArray(c.assigned_asset_ids);
      const hasAssets = assignedAssetIds.length > 0;
      const isGuardRole = guardRoles.has((c.role_key || "").toLowerCase());

      let foCandidateId: string | null = c.reports_to;
      if (!foCandidateId && c.unit_id) {
        try {
          const { data: cu } = await supabase
            .from("candidate_units" as never)
            .select("candidate_id")
            .eq("unit_id", c.unit_id);
          const officer = await firstActiveFieldOfficer(((cu ?? []) as unknown as { candidate_id: string }[]).map((r) => r.candidate_id));
          foCandidateId = officer?.id ?? null;
        } catch {
          /* ignore */
        }
      }

      let foUserId: string | null = null;
      let foName = "";
      if (foCandidateId) {
        try {
          const { data: uid } = await supabase.rpc(
            "get_user_id_by_candidate" as never,
            { _candidate_id: foCandidateId } as never,
          );
          foUserId = uid ? String(uid) : null;
        } catch {
          /* ignore */
        }
        try {
          const { data: foRow } = await supabase
            .from("candidates" as never)
            .select("full_name")
            .eq("id", foCandidateId)
            .maybeSingle();
          foName = String((foRow as { full_name?: string } | null)?.full_name ?? "");
        } catch {
          /* ignore */
        }
      }

      if (!foUserId && isGuardRole && hasAssets) {
        try {
          const { data: resolved } = await supabase.rpc(
            "resolve_candidate_issuance_field_officer" as never,
            { _candidate_id: c.id, _unit_id: c.unit_id, _reports_to: c.reports_to } as never,
          );
          const row = ((resolved as unknown as Array<{
            fo_user_id?: string | null;
            fo_name?: string | null;
          }> | null) ?? [])[0];
          foUserId = row?.fo_user_id ?? null;
          foName = row?.fo_name ?? foName;
        } catch {
          /* trigger still resolves this server-side */
        }
      }

      const deferForIssuance = hasAssets && isGuardRole && !!foUserId;

      const nextStatus = deferForIssuance ? "approved" : "active";
      const nextOnboardingDetails: OnboardingDetails = deferForIssuance
        ? {
            pending_issuance_fo_id: foUserId,
            pending_issuance_fo_name: foName || null,
            issuance_status: "pending",
            issuance_requested_at: new Date().toISOString(),
            issuance_asset_ids: assignedAssetIds,
          }
        : {};

      const { data, error } = await supabase
        .from("candidates" as never)
        .update({
          status: nextStatus,
          // Keep the account enabled while awaiting issuance so the guard can log in
          // and acknowledge the hand-over (OTP) to complete the cycle.
          is_enabled: true,
          rejection_reason: "",
          rejected_at: null,
          offboarding_reason_id: null,
          offboarded_at: null,
          onboarding_details: nextOnboardingDetails,
        } as unknown as never)
        .eq("id", c.id)
        .select("id,employee_code,full_name")
        .single();
      if (error) throw error;
      const empCode = (data as { employee_code?: string })?.employee_code ?? "";
      const label = c.full_name || c.aadhaar_number || "Candidate";
      // Auto-attach Form VII (nomination form) to the newly approved employee.
      void (async () => {
        try {
          const { autoAttachFormVii } = await import("@/lib/company-documents");
          autoAttachFormVii(c.id);
          if (c.unit_id) await autoIssuePostingOrder({ candidateId: c.id, unitId: c.unit_id });
        } catch (e) {
          console.error("Form VII generation failed", e);
        }
      })();
      // Fire-and-forget: activity log + notifications should not block the UI.
      void (async () => {
        try {
          const unit = unitOfCandidate(c);
          const unitName = unit?.name ?? "";
          const clientName = unit?.customer_name ?? "";
          const desig = c.designation_id ? desigMap.get(c.designation_id) : undefined;
          const desigName = desig?.name ?? "";
          const joinDate = new Date().toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "long",
            year: "numeric",
          });
          let empUserId: string | null = null;
          try {
            const { data: uid } = await supabase.rpc(
              "get_user_id_by_candidate" as never,
              { _candidate_id: c.id } as never,
            );
            empUserId = uid ? String(uid) : null;
          } catch {
            /* ignore */
          }

          const firstName = (c.full_name || "").split(" ")[0] || "there";
          const welcomeTitle = `Welcome to Radiant Guard Services${empCode ? ` — ${empCode}` : ""}`;
          const welcomeLines = [
            `Hi ${firstName}, we're thrilled to have you on board!`,
            "",
            "Here are your onboarding details:",
            empCode ? `• Employee ID: ${empCode}` : null,
            desigName ? `• Designation: ${desigName}` : null,
            unitName ? `• Job Location: ${unitName}${clientName ? ` (${clientName})` : ""}` : null,
            `• Date of Joining: ${joinDate}`,
            foName ? `• Field Officer: ${foName}` : null,
            "",
            "Thank you for choosing to grow with us — wishing you a proud, safe, and successful journey ahead. 🎉",
          ]
            .filter(Boolean)
            .join("\n");

          const tasks: Array<Promise<unknown>> = [
            logActivity({
              module: "Employees",
              action: deferForIssuance ? "approve_awaiting_issuance" : "approve",
              entityType: "candidate",
              entityId: c.id,
              entityLabel: c.full_name || c.aadhaar_number,
              after: data as unknown as Record<string, unknown>,
            }),
            notifyOnboardingApprovers({
              type: "candidate_approved",
              title: deferForIssuance
                ? "Candidate approved — awaiting issuance"
                : "Candidate approved",
              message: deferForIssuance
                ? `${label} approved${empCode ? ` (${empCode})` : ""} — waiting for ${foName || "Field Officer"} to issue assets.`
                : `${label} was approved${empCode ? ` (${empCode})` : ""}.`,
              link: "/admin/employees",
              entityType: "candidate",
              entityId: c.id,
            }, [c.created_by]),
            c.created_by
              ? notifyUser(c.created_by, {
                  type: "candidate_approved",
                  title: deferForIssuance
                    ? "Candidate approved — awaiting your issuance"
                    : "Your candidate was approved",
                  message: deferForIssuance
                    ? `${label} approved${empCode ? ` — ${empCode}` : ""}. Issue assets in Uniform Manager → Issuances to activate.`
                    : `${label} was approved${empCode ? ` — Employee Code ${empCode}` : ""}.`,
                  link: deferForIssuance
                    ? `/admin/inventory/issuances?candidate=${c.id}&action=issue`
                    : "/admin/employees",
                  entityType: "candidate",
                  entityId: c.id,
                })
              : Promise.resolve(),
          ];

          // Every field officer of the site is told, not only the first reporting manager.
          tasks.push(
            notifyReportingManagers(
              c.id,
              {
                type: "candidate_approved_for_fo",
                title: "New team member approved",
                message: deferForIssuance
                  ? `${label}${empCode ? ` (${empCode})` : ""} joins your team${unitName ? ` at ${unitName}` : ""}. Uniform and kit to be handed over by ${foName || "the field officer"}.`
                  : `${label}${empCode ? ` (${empCode})` : ""} is now active under you${unitName ? ` at ${unitName}` : ""}.`,
                link: "/admin/field-dashboard",
              },
              [foCandidateId],
            ),
          );

          if (!deferForIssuance) {
            if (empUserId) {
              tasks.push(
                createNotification({
                  userId: empUserId,
                  type: "welcome_onboarded",
                  title: welcomeTitle,
                  message: welcomeLines,
                  link: "/admin/employee-dashboard",
                  entityType: "candidate",
                  entityId: c.id,
                }),
              );
            }
          }

          await Promise.allSettled(tasks);
        } catch (e) {
          console.error("post-approve side effects failed", e);
        }
      })();
      return { ...(data as { employee_code: string }), deferForIssuance, foName };
    },
    onSuccess: (data) => {
      if (data?.deferForIssuance) {
        toast.success(`Approved — awaiting ${data.foName || "Field Officer"} to issue assets`);
      } else {
        toast.success(`Approved — ${data?.employee_code ?? "Employee code assigned"}`);
      }
      qc.invalidateQueries({ queryKey: QK });
    },
    onError: (e) => toast.error(errorText(e, "Approve failed")),
  });

  const rejectMut = useMutation({
    mutationFn: async ({ c, reason }: { c: CandidateListItem; reason: string }) => {
      const st = joinerState(c.id);
      if (st) {
        // The step's approver decides in the database, which also tells the person who sent the joiner.
        const { error } = await supabase.rpc("approval_decide" as never, { _id: st.request_id, _decision: "reject", _note: reason } as never);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from("candidates" as never)
          .update({ status: "rejected", rejection_reason: reason } as unknown as never)
          .eq("id", c.id)
          .select("id");
        if (error) throw error;
        if (!((data ?? []) as unknown[]).length) throw new Error("You cannot send this joiner back");
        if (c.created_by)
          void notifyUser(c.created_by, {
            type: "candidate_rejected",
            title: "Your joiner needs changes",
            message: `${c.full_name || c.aadhaar_number || "Joiner"} was sent back. Reason: ${reason}`,
            link: `/admin/hr/joiners?review=${c.id}`,
            entityType: "candidate",
            entityId: c.id,
          }).catch((e) => console.error("send-back notice failed", e));
      }
      void logActivity({
        module: "Employees",
        action: "reject",
        entityType: "candidate",
        entityId: c.id,
        entityLabel: c.full_name || c.aadhaar_number,
        after: { rejection_reason: reason },
      });
    },
    onSuccess: () => {
      toast.success("Sent back with your reason");
      qc.invalidateQueries({ queryKey: QK });
      void qc.invalidateQueries({ queryKey: ["joiner-approval-states"] });
      setRejectTarget(null);
      setRejectReason("");
      setViewingId(null);
    },
    onError: (e) => toast.error(errorText(e, "Could not send back")),
  });

  const isHrHead = useIsHrHead();
  const canEditInactiveProfile =
    isSuperAdmin || roleKey === "leadership" || roleKey === "super_admin" || isHrHead;

  const openEditor = async (candidateId: string, forRegular = false) => {
    setOpeningCandidateId(candidateId);
    try {
      const { data, error } = await supabase
        .from("candidates" as never)
        .select("*")
        .eq("id", candidateId)
        .single();
      if (error) throw error;
      const record = (data as Candidate) ?? null;
      if (record && record.status === "inactive" && !canEditInactiveProfile) {
        toast.error("Only leadership or super admin can edit an inactive employee's profile.");
        return;
      }
      // Editing must reopen in the same billable/non-billable onboarding flow
      // recorded on the employee, independently of later unit assignments.
      setWizardMode(
        (record as (Candidate & { non_billable?: boolean }) | null)?.non_billable
          ? "employee"
          : "candidate",
      );
      setWizardPrefill(null);
      setMakingRegular(forRegular);
      setEditing(record);
      setOpenWizard(true);
    } catch (e) {
      toast.error(errorText(e, "Could not open candidate"));
    } finally {
      setOpeningCandidateId(null);
    }
  };

  const openedFromSearchRef = useRef<string | null>(null);
  // `?review=` (notifications, approvals, "View") opens the read-only view; only `?edit=` opens the editor.
  useEffect(() => {
    const id = routeSearch.edit ?? routeSearch.review;
    if (!id || openedFromSearchRef.current === id) return;
    openedFromSearchRef.current = id;
    if (routeSearch.edit && canEditHere) void openEditor(id);
    else setViewingId(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSearch.edit, routeSearch.review]);

  // `?exit=` (Hiring desk "Start exit"): a manager asked for this exit, so the recruiter of that side may do it.
  const [exitAsked, setExitAsked] = useState<{ person: CandidateListItem; lastDay: string; note: string } | null>(null);
  const exitOpened = useRef<string | null>(null);
  useEffect(() => {
    const id = routeSearch.exit;
    if (!id || !hasSession || exitOpened.current === id) return;
    exitOpened.current = id;
    void (async () => {
      try {
        const asked = (await fetchTeamExits("hiring")).find((x) => x.candidate_id === id && x.status === "requested");
        if (!asked && !canOffboard) { toast.error("This exit request is not waiting any more."); return; }
        const { data, error } = await supabase.from("candidates" as never).select(CANDIDATE_LIST_COLUMNS).eq("id", id).single();
        if (error) throw error;
        const person = data as unknown as CandidateListItem;
        setExitAsked({ person, lastDay: asked?.last_day ?? "", note: asked?.note ?? "" });
        setOffboardReasonId(asked?.reason_id ?? "");
        setOffboardTargetRaw(person);
      } catch (e) {
        toast.error(errorText(e, "The person did not open. Try again."));
      }
    })();
  }, [routeSearch.exit, hasSession, canOffboard]);

  /** The full form for a new person, with what the first check already knows. */
  const openNewForm = (mode: "candidate" | "employee", prefill: AddPersonPrefill | null) => {
    setMakingRegular(false);
    setWizardPrefill(prefill);
    setEditing(null);
    setWizardMode(mode);
    setOpenWizard(true);
  };

  // ?add=1 (field officer dashboard "Add employee") starts adding a person straight away. The form stays
  // open from the link itself until it is closed: the page can mount twice while access is being checked.
  const addFromLink = pageMode === "joiners" && !!routeSearch.add && canAddEmployee;
  const addingKind = adding ?? (addFromLink ? (hiresField ? "billable" : "nonbillable") : null);
  const closeAdding = () => {
    setAdding(null);
    if (routeSearch.add) void navigate({ to: "/admin/hr/joiners", search: {} as never, replace: true });
  };

  const employeeActions = (c: CandidateListItem) => <EmployeeRowActions
    id={c.id} canEdit={!isHrExecutive && canEditHere}
    onView={() => setViewingId(c.id)}
    editLocked={c.status === "inactive" && !canEditInactiveProfile}
    opening={openingCandidateId === c.id} hasExit={hasEmployeeOffboarding(c)}
    onEdit={() => void openEditor(c.id)}
    primary={(() => {
      const t = temporaryPeople?.get(c.id);
      if (!t || sectionOf(c) === "inactive") return undefined;
      if (t.request_id) return t.can_act ? { label: "Review", onClick: () => void navigate({ to: "/admin/approvals", search: { request: t.request_id } as never }) } : undefined;
      return canAddEmployee && canEditEmployees ? { label: "Make regular", onClick: () => void openEditor(c.id, true) } : undefined;
    })()}
    onSites={siteCountOf(c.id) > 1 ? () => { setSiteMapSearch(""); setSiteMapTarget(c); } : undefined}
    onEnableRehire={rehireByCandidate.get(c.id)?.isFinal && rehireByCandidate.get(c.id)?.canAct ? () => { const request = rehireByCandidate.get(c.id)?.request; if (request) setEnableRehireTarget(request); } : undefined}
    onCancelExit={canEndExit && c.offboarding_details?.collection_status === "pending" ? () => void endExit(c, "cancel") : undefined}
    onCloseExit={canEndExit && c.offboarding_details?.collection_status === "pending" ? () => void endExit(c, "close") : undefined}
    onPostings={() => setPostingsFor(c.id)}
    onSign={docType => setSignTarget({ id: c.id, docType })}
    statusLabel={c.is_enabled && c.status !== "inactive" ? "Start offboarding" : "Reactivate employee"}
    statusActive={c.is_enabled && c.status !== "inactive"}
    statusDisabled={(!c.is_enabled && c.no_hire) || c.offboarding_details?.collection_status === "pending" || offboardMut.isPending || toggleEnabledMut.isPending}
    onStatus={() => {
      void requestEmployeeStatusAction({
        active: c.is_enabled && c.status !== "inactive",
        confirmOffboarding: () => confirmAction({ title: "Are you sure you want to off-board this employee?", description: `${c.full_name || c.employee_code}: continue to fill in the offboarding details. Their status will not change until the offboarding process is completed.`, confirmText: "Yes, continue" }),
        startOffboarding: () => { setOffboardTarget(c); setOffboardReasonId(""); },
        reactivate: () => {
      if (c.no_hire) { toast.error("This employee is flagged Do not re-hire."); return; }
      if (c.offboarding_reason_id || c.offboarded_at) { setReactivateTarget(c); return; }
      void confirmAction({ title: "Activate employee?", description: `${c.full_name || c.employee_code} will be marked active again.`, confirmText: "Activate" }).then(ok => { if (ok) toggleEnabledMut.mutate({ candidate: c, enabled: true }); });
        },
      });
    }}
  />;

  const showNeeded = empStatusTab === "temporary" || empStatusTab === "to_complete";
  const renderRows = (rows: CandidateListItem[], mode: "employee" | "candidate") => {
    const empCols = 3 + Object.values(columnsVisible).filter(Boolean).length + (showNeeded ? 1 : 0);
    const candCols = 7;
    if (isLoading && mode === "employee" && firstRows.length) rows = firstRows;
    else if (isLoading) {
      const cols = mode === "employee" ? empCols : candCols;
      return (
        <>
          {Array.from({ length: 6 }).map((_, r) => (
            <tr key={r}>
              {Array.from({ length: cols }).map((_, c) => (
                <td key={c} className="px-4 py-3">
                  <Skeleton className={c === 0 ? "h-8 w-8 rounded-full" : "h-4 w-full"} />
                </td>
              ))}
            </tr>
          ))}
        </>
      );
    }

    if (candidatesError) {
      return (
        <tr>
          <td
            colSpan={mode === "employee" ? empCols : candCols}
            className="px-4 py-8 sm:px-8 sm:py-12"
          >
            <div className="mx-auto flex max-w-md flex-col items-center text-center">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-destructive/10 text-destructive ring-1 ring-destructive/15">
                <UserPlus className="h-6 w-6" />
              </span>
              <h3 className="mt-4 text-base font-semibold text-foreground">
                Candidates could not be loaded
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                Check your connection, then try again.
              </p>
              <Button
                variant="outline"
                className="mt-5 h-10 rounded-xl px-4"
                onClick={() => void candidatesQuery.refetch()}
              >
                Try Again
              </Button>
            </div>
          </td>
        </tr>
      );
    }
    if (rows.length === 0) {
      return (
        <tr>
          <td
            colSpan={mode === "employee" ? empCols : candCols}
            className="px-4 py-8 sm:px-8 sm:py-12"
          >
            <div className="mx-auto flex max-w-md flex-col items-center text-center">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/15">
                <UserPlus className="h-6 w-6" />
              </span>
              <h3 className="mt-4 text-base font-semibold text-foreground">
                {mode !== "employee" ? "No joiners waiting"
                  : empStatusTab === "temporary" ? "No temporary employees"
                  : empStatusTab === "to_complete" ? "Nothing to complete" : "No employees yet"}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {mode === "employee"
                  ? empStatusTab === "temporary" ? "People added with only the basic details show here until they are made regular."
                    : empStatusTab === "to_complete" ? "Regular people saved with some details missing show here."
                    : "Approved joiners will appear here with their employee ID."
                  : "Press Add to start. We first check if they are already in our records."}
              </p>
              {mode === "candidate" && canAddEmployee && hiresField && (
                <Button
                  className="mt-5 h-11 rounded-xl px-4 text-sm font-semibold"
                  onClick={() => setAdding("billable")}
                >
                  <Plus className="h-4 w-4" />
                  {canAddNonBillable ? "Add guard / field staff" : "Add joiner"}
                </Button>
              )}
              {mode === "candidate" && canAddEmployee && canAddNonBillable && hiresStaff && (
                <Button variant="outline" className="mt-2 h-11 rounded-xl px-4 text-sm font-semibold" onClick={() => setAdding("nonbillable")}>
                  <UserPlus className="h-4 w-4" />
                  Add office employee
                </Button>
              )}
            </div>
          </td>
        </tr>
      );
    }
    return rows.map((c) => {
      const unit = unitOfCandidate(c);
      const desig = c.designation_id ? desigMap.get(c.designation_id) : undefined;
      const deptName = (c.department_id && deptMap.get(c.department_id)) || "";
      const siteCount = siteCountOf(c.id);
      const showSiteMap = siteCount > 1;
      const code = mode === "employee" ? c.employee_code || "—" : c.candidate_code || "—";
      const isDisabled = mode === "employee" && !c.is_enabled;
      const isPendingOffboarding =
        c.offboarding_details?.collection_status === "pending" &&
        !!c.offboarding_details?.pending_collection_fo_id;
      const pendingFoName = c.offboarding_details?.pending_collection_fo_name;
      const isPendingIssuance =
        c.status !== "pending" &&
        c.onboarding_details?.issuance_status === "pending" &&
        !!c.onboarding_details?.pending_issuance_fo_id;
      const pendingIssuanceFoName = c.onboarding_details?.pending_issuance_fo_name;
      const rehire = rehireByCandidate.get(c.id);
      const temporary = mode === "employee" && showNeeded ? temporaryPeople?.get(c.id) : undefined;
      return (
        <tr
          key={c.id}
          className={cn(
            "group transition-colors hover:bg-secondary/70",
            isDisabled && "opacity-60",
            (isPendingOffboarding || isPendingIssuance) &&
              "bg-amber-500/[0.04] hover:bg-amber-500/[0.07]",
            mode === "employee" && empStatusTab === "to_complete" && "bg-orange-500/[0.08] hover:bg-orange-500/[0.12]",
          )}
        >
          <td data-label={mode === "employee" ? "Employee" : "Candidate"} className="px-5 py-3 align-middle">
            <HoverCard openDelay={250} closeDelay={100}>
              <HoverCardTrigger asChild>
                <div className="min-w-0 cursor-default">
                  <RegisterNameCell
                    name={c.full_name || code}
                    avatarText={c.full_name || code}
                    avatar={c.photo_url || c.photo_thumb_url ? <EmployeeAvatar id={c.id} photoUrl={c.photo_url} thumbUrl={c.photo_thumb_url} className="h-9 w-9 shrink-0" /> : undefined}
                    secondary={
                      <>
                        <CopyableId value={code} label={mode === "employee" ? "Employee ID" : "Candidate code"} className="text-[12px] tabular-nums" />
                        {/* Computers show the designation in its own column. */}
                        <span className={mode === "candidate" || columnsVisible.designation ? "md:hidden" : undefined}>{` · ${desig?.name || "No designation"}`}</span>
                      </>
                    }
                  />
                </div>
              </HoverCardTrigger>
              <HoverCardContent align="start" className="w-80 rounded-xl p-0 shadow-xl">
                <div className="border-b border-border/60 px-4 py-3">
                  <div className="font-semibold text-foreground">{c.full_name || "—"}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">{code}</div>
                </div>
                <dl className="grid grid-cols-[92px_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-3 text-xs">
                  <dt className="text-muted-foreground">Mobile</dt>
                  <dd className="truncate font-medium">{c.mobile || "—"}</dd>
                  <dt className="text-muted-foreground">Email</dt>
                  <dd className="truncate font-medium" title={c.email ?? ""}>
                    {c.email || "—"}
                  </dd>
                  <dt className="text-muted-foreground">Client sites</dt>
                  <dd className="font-medium">{siteCount || "—"}</dd>
                  <dt className="text-muted-foreground">Designation</dt>
                  <dd className="truncate font-medium">{desig?.name || "—"}</dd>
                  <dt className="text-muted-foreground">Department</dt>
                  <dd className="truncate font-medium">{deptName || "—"}</dd>
                  <dt className="text-muted-foreground">Reports to</dt>
                  <dd className="truncate font-medium">{managerName(c.reports_to) || "—"}</dd>
                  <dt className="text-muted-foreground">Role</dt>
                  <dd className="truncate font-medium">{roleNameOf(c.role_key) || "—"}</dd>
                </dl>
              </HoverCardContent>
            </HoverCard>
          </td>
          {(mode === "candidate" || columnsVisible.mobile) && (
            <td data-label="Mobile" className="px-4 py-3 text-sm text-muted-foreground tabular-nums">
              {c.mobile || "—"}
              {!c.mobile && mode === "employee" && c.is_enabled && c.status !== "inactive" ? <WhyHint why={whyNoMobile} /> : null}
            </td>
          )}
          {mode === "employee" && columnsVisible.email && (
            <td data-label="Email" className="max-w-[180px] px-4 py-3 text-sm text-muted-foreground">
              <ScrollingText text={c.email} />
            </td>
          )}
          {(mode === "candidate" || columnsVisible.unit) && (
            <td data-label="Client ID" className="px-4 py-3">
              {unit ? (
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="inline-flex min-w-0 whitespace-nowrap rounded-md bg-secondary px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-foreground"
                    title={`${unit.name}${unit.customer_name ? ` · ${unit.customer_name}` : ""}`}
                  >
                    {unit.code || "—"}
                  </span>
                  {showSiteMap && (
                    <button
                      type="button"
                      onClick={() => {
                        setSiteMapSearch("");
                        setSiteMapTarget(c);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/5 px-1.5 py-0.5 text-[10px] font-semibold text-primary transition-colors hover:bg-primary/10"
                      title={`View all ${siteCount} client sites`}
                    >
                      <MapPin className="h-3 w-3" />
                      {siteCount}
                    </button>
                  )}
                </div>
              ) : (
                "—"
              )}
            </td>
          )}
          {(mode === "candidate" || columnsVisible.designation) && (
            <td data-label="Designation" className="px-4 py-3">
              <ScrollingText text={desig?.name || "No designation"} className="text-sm text-muted-foreground" />
            </td>
          )}
          {(mode === "candidate" || columnsVisible.department) && (
            <td data-label="Department" className="px-4 py-3">
              {mode === "employee" ? (
                <InlinePicker
                  value={c.department_id}
                  placeholder="No department"
                  searchPlaceholder="Search department…"
                  options={departmentsList.map((d) => ({ id: d.id, label: d.name }))}
                  onChange={(id) => assignDepartmentMut.mutate({ candidate: c, departmentId: id })}
                />
              ) : (
                <ScrollingText text={deptName} className="max-w-[130px] text-sm text-muted-foreground" />
              )}
            </td>
          )}
          {mode === "employee" && columnsVisible.reportsTo && (
            <td data-label="Reporting manager" className="px-4 py-3">
              <InlinePicker
                value={c.reports_to}
                placeholder="No manager"
                searchPlaceholder="Search manager…"
                options={managerOptions}
                onChange={(id) => assignManagerMut.mutate({ candidate: c, managerId: id })}
              />
            </td>
          )}
          {mode === "employee" && columnsVisible.dob && (
            <td data-label="Date of birth" className="whitespace-nowrap px-4 py-3 text-sm text-muted-foreground">
              <SensitiveValue field="date_of_birth" value={c.date_of_birth ? fmtDate(c.date_of_birth) : null} context="employee list"
                subject={{ kind: "employee", id: c.id, name: c.full_name }} />
            </td>
          )}
          {mode === "employee" && columnsVisible.doj && (
            <td data-label="Date of joining" className="whitespace-nowrap px-4 py-3 text-sm text-muted-foreground">
              {fmtDate(c.approved_at ?? c.preferred_joining_date)}
            </td>
          )}
          {mode === "employee" && columnsVisible.role && (
            <td data-label="Role" className="px-4 py-3">
              {c.role_key ? (
                <Select
                  value={c.role_key}
                  onValueChange={async (v) => {
                    if (v === c.role_key) return;
                    const ok = await confirmAction({
                      title: "Change role?",
                      description: `Change role for ${c.full_name || c.employee_code} to ${rolesList.find((r) => r.key === v)?.name ?? v}?`,
                      confirmText: "Change role",
                    });
                    if (!ok) return;
                    assignRoleMut.mutate({ candidate: c, roleKey: v });
                  }}
                >
                  <SelectTrigger className="h-8 w-[108px] rounded-lg border-border/60 bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {grantableRoles(rolesList, roleKey, canAddNonBillable, c.role_key).map((r) => (
                      <SelectItem key={r.key} value={r.key} className="text-xs">
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="flex items-center gap-2">
                  <Badge
                    variant="outline"
                    className="border-amber-300/70 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300"
                  >
                    No role assigned
                  </Badge>
                  <Select
                    value=""
                    onValueChange={async (v) => {
                      const ok = await confirmAction({
                        title: "Assign role?",
                        description: `Assign role ${rolesList.find((r) => r.key === v)?.name ?? v} to ${c.full_name || c.employee_code}?`,
                        confirmText: "Assign",
                      });
                      if (!ok) return;
                      assignRoleMut.mutate({ candidate: c, roleKey: v });
                    }}
                  >
                    <SelectTrigger className="h-7 w-[120px] rounded-lg border-dashed border-border/60 bg-transparent text-xs text-muted-foreground">
                      <SelectValue placeholder="Map role" />
                    </SelectTrigger>
                    <SelectContent>
                      {grantableRoles(rolesList, roleKey, canAddNonBillable).map((r) => (
                        <SelectItem key={r.key} value={r.key} className="text-xs">
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </td>
          )}
          {mode === "employee" && columnsVisible.active && (
            <td data-label="Active" className="px-4 py-3 align-middle">
              <Switch
                checked={c.is_enabled && c.status !== "inactive"}
                onCheckedChange={async (v) => {
                  if (!v) {
                    // Disabling → start offboarding workflow
                    setOffboardTarget(c);
                    setOffboardReasonId("");
                    return;
                  }
                  if (c.no_hire) {
                    toast.error(
                      "This employee is flagged Do not re-hire and cannot be reactivated.",
                    );
                    return;
                  }
                  // If previously offboarded, ask whether to reuse the same record or create a new one
                  const wasOffboarded = !!c.offboarding_reason_id || !!c.offboarded_at;
                  if (wasOffboarded) {
                    setReactivateTarget(c);
                    return;
                  }

                  const ok = await confirmAction({
                    title: "Activate employee?",
                    description: `${c.full_name || c.employee_code} will be marked active again.`,
                    confirmText: "Activate",
                  });
                  if (!ok) return;
                  toggleEnabledMut.mutate({ candidate: c, enabled: true });
                }}
                disabled={!c.is_enabled && c.no_hire}
              />
            </td>
          )}
          {mode === "employee" && showNeeded && (
            <td data-label="Still needed" data-wrap="true" className="min-w-56 px-4 py-3 align-middle text-xs leading-relaxed">
              {temporary ? (
                <span className={temporary.request_id ? "text-sky-700 dark:text-sky-300" : temporary.missing.length || temporary.sent_back_note ? "font-medium text-orange-700 dark:text-orange-300" : "text-emerald-700 dark:text-emerald-300"}>
                  {temporaryStateText(temporary)}
                </span>
              ) : "—"}
            </td>
          )}
          <td
            data-label="Status"
            className="whitespace-nowrap px-4 py-3 align-middle"
            data-col="status"
          >
            <div
              className="flex flex-wrap items-center gap-1.5"
              title={
                c.status === "rejected"
                  ? (c.rejection_reason ?? "Rejected")
                  : c.status === "inactive" && c.offboarding_reason_id
                    ? `${offboardReasons.find((x) => x.id === c.offboarding_reason_id)?.name || "Offboarded"}${c.offboarded_at ? ` · ${new Date(c.offboarded_at).toLocaleDateString()}` : ""}`
                    : isPendingOffboarding
                      ? `Offboarding in progress${pendingFoName ? ` · ${pendingFoName}` : ""}`
                      : isPendingIssuance
                        ? `Awaiting issuance${pendingIssuanceFoName ? ` · ${pendingIssuanceFoName}` : ""}`
                        : undefined
              }
            >
              <StatusBadge status={c.status} />
              {rehire && (
                <span
                  className="inline-flex shrink-0 cursor-help items-center gap-1 rounded-full border border-violet-300/70 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-300"
                  title={
                    rehire.isFinal
                      ? "Rehire approved — awaiting enablement. Enable to issue a new employee ID."
                      : `Rehire in progress · ${rehire.stepName}`
                  }
                >
                  <Clock className="h-3 w-3" />
                  <span className="hidden sm:inline">
                    {rehire.isFinal ? "Awaiting enablement" : "Rehire in progress"}
                  </span>
                </span>
              )}
              {isPendingOffboarding && (
                <span
                  className="inline-flex shrink-0 cursor-help items-center gap-1 rounded-full border border-amber-300/70 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300"
                  title={`Offboarding in progress — awaiting inventory collection${pendingFoName ? ` by ${pendingFoName}` : ""}. Employee stays active until the Field Officer confirms recovery.`}
                >
                  <Clock className="h-3 w-3" />
                  <span className="hidden sm:inline">Awaiting collection</span>
                </span>
              )}
              {isPendingIssuance && (
                <span
                  className="inline-flex shrink-0 cursor-help items-center gap-1 rounded-full border border-sky-300/70 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-300"
                  title={`Approved — awaiting Field Officer${pendingIssuanceFoName ? ` (${pendingIssuanceFoName})` : ""} to issue assets. Activates once issuance is confirmed.`}
                >
                  <Clock className="h-3 w-3" />
                  <span className="hidden sm:inline">Awaiting issuance</span>
                </span>
              )}
              {temporaryDaysChip(c)}
              {joinerWaitingChip(c)}
            </div>
          </td>

          <td
            data-label="Actions"
            className="whitespace-nowrap px-5 py-3 text-right align-middle"
            data-col="employee-actions"
          >
            {mode === "employee" ? employeeActions(c) : (() => {
              const editLocked = c.status === "inactive" && !canEditInactiveProfile;
              const lockedTitle = "Inactive profile — only leadership or super admin can edit.";
              const canDecide = c.status === "pending" && canDecideJoiner(c.id);
              return (
                <div className="inline-flex flex-nowrap items-center justify-end gap-1">
                  {rehire?.canAct ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setRehireReviewTarget(rehire.request)}
                      className="h-8 rounded-full px-3 text-[12px]"
                      title={rehire.isFinal ? "Enable this rehire" : "Review this rehire approval"}
                    >
                      {rehire.isFinal ? "Enable" : "Review"}
                    </Button>
                  ) : canDecide ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setViewingId(c.id)}
                      disabled={approveMut.isPending}
                      className="h-8 rounded-full px-3 text-[12px]"
                      title="Review & approve"
                    >
                      <Check className="mr-1 h-3.5 w-3.5" /> Approve
                    </Button>
                  ) : c.status === "rejected" && !isHrExecutive && canEditEmployees && !editLocked ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void openEditor(c.id)}
                      disabled={openingCandidateId === c.id}
                      className="h-8 rounded-full px-3 text-[12px]"
                      title={c.rejection_reason ? `Sent back: ${c.rejection_reason}` : "Sent back — fix and resubmit"}
                    >
                      <Undo2 className="mr-1 h-3.5 w-3.5" /> Fix &amp; resubmit
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 shrink-0 rounded-full p-0 text-muted-foreground hover:text-accent"
                    onClick={() => setViewingId(c.id)}
                    aria-label="View"
                    title="View"
                    data-no-confirm="true"
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  {openingCandidateId === c.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Opening editor" />}
                  <RowActionsMenu
                    actions={[
                      {
                        label: "Full profile",
                        icon: FileText,
                        onClick: () =>
                          void navigate({
                            to: "/admin/candidates/$id/details",
                            params: { id: c.id },
                            search: hasEmployeeOffboarding(c) ? { section: "offboarding" } : undefined,
                          }),
                      },
                      {
                        label: editLocked ? lockedTitle : "Quick edit",
                        icon: Edit2,
                        onClick: () => void openEditor(c.id),
                        hidden: isHrExecutive || !canEditHere,
                        disabled: openingCandidateId === c.id || editLocked,
                      },
                      {
                        label: "Review & approve",
                        icon: Check,
                        hidden: !(canDecide && rehire?.canAct),
                        disabled: approveMut.isPending,
                        onClick: () => setViewingId(c.id),
                      },
                      {
                        label: `Client sites (${siteCount})`,
                        icon: MapPin,
                        hidden: !showSiteMap,
                        onClick: () => {
                          setSiteMapSearch("");
                          setSiteMapTarget(c);
                        },
                      },
                      {
                        label: "Reject",
                        icon: X,
                        hidden: !canDecide,
                        destructive: true,
                        onClick: () => {
                          setRejectTarget(c);
                          setRejectReason("");
                        },
                      },
                      { label: "Delete", icon: Trash2, destructive: true, onClick: () => setConfirmDelete(c) },
                    ]}
                  />
                </div>
              );
            })()}
          </td>
        </tr>
      );
    });
  };

  const renderTable = (
    mode: "employee" | "candidate",
    pg: ReturnType<typeof usePagination<CandidateListItem>>,
  ) => (
    <>
      <div className="overflow-x-auto">
        <table data-stable-directory className="ios-table w-full text-sm">
          <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
            <tr>
              <th className="px-5 py-3.5 font-medium">{mode === "employee" ? "Employee" : "Candidate"}</th>
              {(mode === "candidate" || columnsVisible.mobile) && (
                <th className="px-4 py-3.5 font-medium">Mobile</th>
              )}
              {mode === "employee" && columnsVisible.email && (
                <th className="px-4 py-3.5 font-medium">Email</th>
              )}
              {(mode === "candidate" || columnsVisible.unit) && (
                <th className="px-4 py-3.5 font-medium">Client ID</th>
              )}
              {(mode === "candidate" || columnsVisible.designation) && (
                <th className="px-4 py-3.5 font-medium">Designation</th>
              )}
              {(mode === "candidate" || columnsVisible.department) && (
                <th className="px-4 py-3.5 font-medium">Department</th>
              )}
              {mode === "employee" && columnsVisible.reportsTo && (
                <th className="px-4 py-3.5 font-medium">Reporting manager</th>
              )}
              {mode === "employee" && columnsVisible.dob && (
                <th className="px-4 py-3.5 font-medium">Date of birth</th>
              )}
              {mode === "employee" && columnsVisible.doj && (
                <th className="px-4 py-3.5 font-medium">Date of joining</th>
              )}
              {mode === "employee" && columnsVisible.role && (
                <th className="px-4 py-3.5 font-medium">Role</th>
              )}
              {mode === "employee" && columnsVisible.active && (
                <th className="px-4 py-3.5 font-medium">Active</th>
              )}
              {mode === "employee" && showNeeded && <th className="px-4 py-3.5 font-medium">Still needed</th>}
              <th className="px-4 py-3.5 font-medium" data-col="status">Status</th>
              <th className="px-5 py-3.5 text-right font-medium" data-col="employee-actions">Actions</th>
            </tr>
          </thead>
          <tbody inert={isLoading} className="divide-y divide-border">{renderRows(pg.pageRows, mode)}</tbody>
        </table>
      </div>
      <DataPagination {...pg} />
    </>
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader
        eyebrow={pageMode === "joiners" ? "Hiring" : undefined}
        title={pageMode === "joiners" ? "New joiners" : "Employees"}
        description={
          pageMode === "joiners"
            ? isFieldOfficer
              ? "Add guards joining your sites and follow their approval."
              : "Everyone joining or coming back — add, approve step by step, and track who it is waiting on."
            : "Everyone who works with Radiant. Switch between active and inactive, and filter."
        }
        actions={pageMode === "joiners" ? <OldRecordsButton label="Old candidates" kinds={["candidate"]} /> : <OldRecordsButton label="Old exits" kinds={["exit", "employee", "document", "bank_check", "field_officer", "office_user", "letter_template"]} />}
        kpis={
          <>
            {(tab === "employee"
              ? [
                  { label: "Total employees", value: stats.empTotal },
                  { label: "Working now", value: stats.empActive },
                  { label: "Billable", value: stats.empBillable },
                  { label: "Non-billable", value: stats.empNonBillable },
                ]
              : [
                  { label: "Joiners", value: stats.candTotal },
                  { label: "Pending", value: stats.candPending },
                  { label: "Drafts", value: stats.candDrafts },
                  { label: "Rejected", value: stats.candRejected },
                ]
            ).map((item) => (
              <PageStat key={item.label} label={item.label} value={candidatesQuery.isLoading ? "…" : item.value.toLocaleString("en-IN")} />
            ))}
          </>
        }
      />

      <RehireEnableDialog
        request={enableRehireTarget}
        onClose={() => setEnableRehireTarget(null)}
        onDone={() => {
          qc.invalidateQueries({ queryKey: QK });
          qc.invalidateQueries({ queryKey: ["rehire-pipeline"] });
        }}
      />

      <RehireReviewDialog
        request={rehireReviewTarget}
        steps={rehireStepsQ.data ?? []}
        isSuperAdmin={isSuperAdmin}
        onClose={() => setRehireReviewTarget(null)}
        onDone={() => {
          qc.invalidateQueries({ queryKey: QK });
          qc.invalidateQueries({ queryKey: ["rehire-pipeline"] });
          qc.invalidateQueries({ queryKey: ["workflows", "rehire"] });
        }}
      />

      {tab === "candidate" && (
        <RehireApprovalsCard onReview={(request) => setRehireReviewTarget(request)} />
      )}

      <RegisterCard
        title={tab === "employee" ? "Employee register" : "New joiners"}
        subtitle={
          candidatesQuery.isLoading
            ? "Loading…"
            : tab === "employee"
            ? `${stats.empActive.toLocaleString("en-IN")} active · ${stats.empInactive.toLocaleString("en-IN")} inactive · ${stats.empBillable.toLocaleString("en-IN")} billable`
            : `${stats.candPending.toLocaleString("en-IN")} pending · ${stats.candDrafts.toLocaleString("en-IN")} drafts · ${stats.candRejected.toLocaleString("en-IN")} rejected`
        }
        actions={
          <>
            {isFieldOfficer ? (
              tab === "candidate" && canAddEmployee ? (
                <Button
                  className="h-10 whitespace-nowrap rounded-full px-4 font-medium"
                  onClick={() => {
                    setEditing(null);
                    setWizardMode("candidate");
                    setOpenWizard(true);
                  }}
                >
                  <Plus className="h-4 w-4" />
                  <span className="hidden min-[360px]:inline">Add joiner</span>
                  <span className="min-[360px]:hidden">Add</span>
                </Button>
              ) : null
            ) : (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      disabled={
                        exporting ||
                        (tab === "employee" ? employees.length === 0 : candidateRows.length === 0)
                      }
                      className="h-10 whitespace-nowrap rounded-full px-4 font-medium"
                    >
                      {exporting ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="mr-1.5 h-4 w-4" />
                      )}
                      <span className="hidden sm:inline">Export</span>
                      <ChevronDown className="ml-1.5 h-4 w-4 opacity-60" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuLabel className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                      Export {tab === "employee" ? "employees" : "candidates"}
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => handleExport("summary-csv")} className="gap-2">
                      <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                      <div className="flex flex-col">
                        <span className="text-sm font-medium">Summary</span>
                        <span className="text-[11px] text-muted-foreground">
                          Visible list columns
                        </span>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleExport("full-csv")} className="gap-2">
                      <FileSpreadsheet className="h-4 w-4 text-amber-600" />
                      <div className="flex flex-col">
                        <span className="text-sm font-medium">All details</span>
                        <span className="text-[11px] text-muted-foreground">
                          Every field, flattened
                        </span>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleExport("full-json")} className="gap-2">
                      <FileJson className="h-4 w-4 text-sky-600" />
                      <div className="flex flex-col">
                        <span className="text-sm font-medium">All details (JSON)</span>
                        <span className="text-[11px] text-muted-foreground">
                          Full record incl. nested
                        </span>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setDocsExportOpen(true)} className="gap-2">
                      <FileText className="h-4 w-4 text-violet-600" />
                      <div className="flex flex-col">
                        <span className="text-sm font-medium">Documents</span>
                        <span className="text-[11px] text-muted-foreground">
                          Aadhaar, PAN & all files as one PDF
                        </span>
                      </div>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {tab === "candidate" && canAddEmployee && hiresField !== (canAddNonBillable && hiresStaff) && (
                  <Button className="h-10 whitespace-nowrap rounded-full px-4 font-medium" onClick={() => setAdding(hiresField ? "billable" : "nonbillable")}>
                    <Plus className="mr-1.5 h-4 w-4" />
                    <span className="hidden sm:inline">{hiresField ? (canAddNonBillable || mySides.length === 1 ? "Add guard" : "Add joiner") : "Add office employee"}</span>
                  </Button>
                )}
                {tab === "candidate" && canAddEmployee && hiresField && canAddNonBillable && hiresStaff && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button className="h-10 whitespace-nowrap rounded-full px-4 font-medium">
                        <Plus className="mr-1.5 h-4 w-4" />
                        <span className="hidden sm:inline">Add joiner</span>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-64">
                      <DropdownMenuLabel className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                        Choose type
                      </DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => setAdding("billable")}
                        className="gap-2"
                      >
                        <Plus className="h-4 w-4" />
                        <div className="flex flex-col">
                          <span className="text-sm font-medium">Billable</span>
                          <span className="text-[11px] text-muted-foreground">
                            Client-facing guards / field staff
                          </span>
                        </div>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setAdding("nonbillable")}
                        className="gap-2"
                      >
                        <UserPlus className="h-4 w-4" />
                        <div className="flex flex-col">
                          <span className="text-sm font-medium">Non-billable</span>
                          <span className="text-[11px] text-muted-foreground">
                            Internal Radiant employee
                          </span>
                        </div>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            )}
          </>
        }
        tabs={
          tab === "employee" ? (
            <RegisterTabs
              label="Employee status"
              value={empStatusTab}
              onChange={(v) => setEmpStatusTab(v as EmployeeSection)}
              items={[
                { value: "active", label: "Active", count: candidatesQuery.isLoading ? undefined : stats.empActive - stats.empTemporary - stats.empToComplete },
                ...(temporaryPeople ? [
                  { value: "temporary", label: "Temporary", count: candidatesQuery.isLoading ? undefined : stats.empTemporary },
                  { value: "to_complete", label: "To complete", count: candidatesQuery.isLoading ? undefined : stats.empToComplete },
                ] : []),
                { value: "inactive", label: "Inactive", count: candidatesQuery.isLoading ? undefined : stats.empInactive },
              ]}
            />
          ) : undefined
        }
        filters={
          tab === "employee" ? (
            <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
            {filtersVisible.role && (
              <Select value={filterRole} onValueChange={setFilterRole}>
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[150px]">
                  <SelectValue placeholder="Role" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All roles
                  </SelectItem>
                  {rolesList.map((r) => (
                    <SelectItem key={r.key} value={r.key} className="text-xs">
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {filtersVisible.designation && (
              <Select value={filterDesignation} onValueChange={setFilterDesignation}>
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[170px]">
                  <SelectValue placeholder="Designation" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All designations
                  </SelectItem>
                  {designations.map((d) => (
                    <SelectItem key={d.id} value={d.id} className="text-xs">
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {filtersVisible.department && (
              <Select value={filterDepartment} onValueChange={setFilterDepartment}>
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[180px]">
                  <SelectValue placeholder="Department" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All departments
                  </SelectItem>
                  <SelectItem value="none" className="text-xs">
                    No department
                  </SelectItem>
                  {departmentsList.map((d) => (
                    <SelectItem key={d.id} value={d.id} className="text-xs">
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {filtersVisible.customer && (
              <Select value={filterCustomer} onValueChange={setFilterCustomer}>
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[180px]">
                  <SelectValue placeholder="Organization" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All organizations
                  </SelectItem>
                  {customers.map((c) => (
                    <SelectItem key={c.id} value={c.id} className="text-xs">
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {filtersVisible.unit && (
              <Select value={filterUnit} onValueChange={setFilterUnit}>
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[180px]">
                  <SelectValue placeholder="Client" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All units
                  </SelectItem>
                  {units.map((u) => (
                    <SelectItem key={u.id} value={u.id} className="text-xs">
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {filtersVisible.manager && (
              <Select value={filterManager} onValueChange={setFilterManager}>
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[180px]">
                  <SelectValue placeholder="Reports to" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    Any manager
                  </SelectItem>
                  {fieldOfficers.map((m) => (
                    <SelectItem key={m.id} value={m.id} className="text-xs">
                      {m.full_name} ({m.employee_code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {filtersVisible.enabled && (
              <Select
                value={filterEnabled}
                onValueChange={(v) => setFilterEnabled(v as "all" | "enabled" | "disabled")}
              >
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[140px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All employees
                  </SelectItem>
                  <SelectItem value="enabled" className="text-xs">
                    Active only
                  </SelectItem>
                  <SelectItem value="disabled" className="text-xs">
                    Inactive only
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
            {filtersVisible.billable && (
              <Select
                value={filterBillable}
                onValueChange={(v) => setFilterBillable(v as "all" | "billable" | "nonbillable")}
              >
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[150px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All billing
                  </SelectItem>
                  <SelectItem value="billable" className="text-xs">
                    Billable only
                  </SelectItem>
                  <SelectItem value="nonbillable" className="text-xs">
                    Non-billable only
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
            {filtersVisible.offboardReason && (
              <Select value={filterOffboardReason} onValueChange={setFilterOffboardReason}>
                <SelectTrigger className="h-10 w-full rounded-full text-xs sm:w-[170px]">
                  <SelectValue placeholder="Offboarding" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    Any offboarding
                  </SelectItem>
                  <SelectItem value="none" className="text-xs">
                    No offboarding
                  </SelectItem>
                  {offboardReasons.map((r) => (
                    <SelectItem key={r.id} value={r.id} className="text-xs">
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setFilterRole("all");
                setFilterDesignation("all");
                setFilterCustomer("all");
                setFilterUnit("all");
                setFilterManager("all");
                setFilterEnabled("all");
                setFilterBillable("all");
                setFilterOffboardReason("all");
                setFilterDepartment("all");
              }}
              className="h-10 rounded-full px-3 text-xs text-muted-foreground"
            >
              Reset
            </Button>
            <div className="col-span-2 ml-auto flex items-center gap-1.5 sm:col-span-1">
              <div className="flex rounded-full bg-secondary p-1">
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={cn(
                    "inline-flex h-8 items-center gap-1 rounded-full px-3 py-1 text-[12px]",
                    viewMode === "list"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground",
                  )}
                >
                  <LayoutList className="h-3.5 w-3.5" /> List
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("tree")}
                  className={cn(
                    "inline-flex h-8 items-center gap-1 rounded-full px-3 py-1 text-[12px]",
                    viewMode === "tree"
                      ? "bg-card shadow-sm text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <Network className="h-3.5 w-3.5" /> Tree
                </button>
              </div>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    data-no-pill
                    className="h-10 w-10 rounded-full"
                    title="Configure filters & columns"
                    aria-label="Configure filters & columns"
                  >
                    <Settings2 className="h-4 w-4" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-64 max-h-[min(70vh,var(--radix-popover-content-available-height))] overflow-y-auto">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Show filters
                    </div>
                    {(
                      [
                        ["role", "Role"],
                        ["designation", "Designation"],
                        ["department", "Department"],
                        ["customer", "Organization"],
                        ["unit", "Client"],
                        ["manager", "Reports to"],
                        ["enabled", "Active / Inactive"],
                        ["billable", "Billable"],
                        ["offboardReason", "Offboarding reason"],
                      ] as const
                    ).map(([k, label]) => (
                      <label
                        key={k}
                        className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-secondary"
                      >
                        <span>{label}</span>
                        <Switch
                          checked={filtersVisible[k]}
                          onCheckedChange={(v) => setFiltersVisible((s) => ({ ...s, [k]: v }))}
                        />
                      </label>
                    ))}
                    <div className="pt-2 mt-2 border-t border-border/60 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Show columns
                    </div>
                    {(
                      [
                        ["mobile", "Mobile"],
                        ["email", "Email"],
                        ["unit", "Client"],
                        ["designation", "Designation"],
                        ["department", "Department"],
                        ["reportsTo", "Reporting manager"],
                        ["dob", "Date of Birth"],
                        ["doj", "Date of Joining"],
                        ["role", "Role"],
                        ["active", "Active toggle"],
                      ] as const
                    ).map(([k, label]) => (
                      <label
                        key={`col-${k}`}
                        className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-secondary"
                      >
                        <span>{label}</span>
                        <Switch
                          checked={columnsVisible[k]}
                          onCheckedChange={(v) => setColumnsVisible((s) => ({ ...s, [k]: v }))}
                        />
                      </label>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
          ) : undefined
        }
        search={<EmployeeSearchInput value={search} onChange={setSearch} />}
        count={
          candidatesQuery.isLoading
            ? undefined
            : tab === "employee"
            ? viewMode === "tree"
              ? undefined
              : `${employees.length.toLocaleString("en-IN")} ${employees.length === 1 ? "employee" : "employees"}`
            : `${candidateRows.length.toLocaleString("en-IN")} ${candidateRows.length === 1 ? "joiner" : "joiners"}`
        }
      >
        {tab === "employee" ? (
          viewMode === "tree" ? (
            <ManagerTree
              employees={employees}
              fieldOfficers={fieldOfficers}
              scopeByCandidate={scopeByCandidate}
              unitMap={unitMap}
            />
          ) : (
            renderTable("employee", pgEmployees)
          )
        ) : (
          renderTable("candidate", pgCandidates)
        )}
      </RegisterCard>

      <AddPersonDialog
        open={!!addingKind}
        onOpenChange={(o) => !o && closeAdding()}
        /* Asked unless the database has no temporary hiring at all. While the list is still loading (slow phone) or did
           not load, the question must still come: skipping it opened the full form without asking. */
        temporaryReady={addingKind === "billable" && !(temporaryQ.isSuccess && temporaryQ.data === null)}
        units={scopedUnitsForWizard}
        onRegular={(prefill) => openNewForm(addingKind === "nonbillable" ? "employee" : "candidate", prefill)}
        onOpenRecord={(person, how) => { if (how === "continue" && canEditEmployees && person.status !== "pending") void openEditor(person.id); else setViewingId(person.id); }}
        onCreated={() => {
          void qc.invalidateQueries({ queryKey: QK });
          void qc.invalidateQueries({ queryKey: TEMPORARY_QK });
          void qc.invalidateQueries({ queryKey: QK_CANDIDATE_UNITS });
        }}
      />

      <CandidateWizard
        prefill={wizardPrefill}
        makeRegular={makingRegular}
        open={openWizard}
        onOpenChange={(v) => {
          setOpenWizard(v);
          if (!v) setEditing(null);
        }}
        editing={editing}
        mode={wizardMode}
        units={scopedUnitsForWizard}
        unitsLoading={isFieldOfficer ? scopeStillLoading : unitsQuery.isLoading}
        unitsError={
          // A field officer only needs their own clients, so a failure of the
          // full client master is irrelevant once their own list has arrived.
          isFieldOfficer
            ? scopedUnitsForWizard.length > 0 || scopeStillLoading
              ? null
              : myUnitsQuery.error instanceof Error
                ? myUnitsQuery.error.message
                : unitsQuery.error instanceof Error
                  ? unitsQuery.error.message
                  : "You have no clients assigned. Ask your admin to assign a branch or client before onboarding."
            : unitsQuery.error instanceof Error
              ? unitsQuery.error.message
              : null
        }
        designations={designations}
        designationsLoading={designationsQuery.isLoading}
        designationsError={
          designationsQuery.error instanceof Error ? designationsQuery.error.message : null
        }
        exServices={exServices}
        languagesList={languagesList}
        esicBranches={esicBranches}
        offboardReasons={offboardReasons}
        assets={assets}
        canReview={!!editing && editing.status === "pending" && canDecideJoiner(editing.id)}
        isApproving={approveMut.isPending}
        onApprove={async () => {
          if (!editing) return;
          if (await advanceJoinerStep(editing)) { setOpenWizard(false); setEditing(null); return; }
          approveMut.mutate(editing as unknown as CandidateListItem, {
            onSuccess: () => {
              setOpenWizard(false);
              setEditing(null);
            },
          });
        }}
        onReject={() => {
          if (!editing) return;
          setRejectTarget(editing as unknown as CandidateListItem);
          setRejectReason("");
          setOpenWizard(false);
        }}
        onRequestOffboard={() => {
          if (!editing) return;
          setOffboardTarget(editing as unknown as CandidateListItem);
          setOffboardReasonId("");
          setOpenWizard(false);
        }}
      />

      <EmployeePostingsDialog candidateId={postingsFor} open={!!postingsFor} onOpenChange={(o) => !o && setPostingsFor(null)} />
      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete candidate?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove {confirmDelete?.full_name || "this candidate"} from the
              system.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDelete) deleteMut.mutate(confirmDelete);
                setConfirmDelete(null);
              }}
              className="bg-rose-500 hover:bg-rose-600"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Offboarding workflow */}
      <OffboardingDialog
        target={offboardTarget}
        reasons={offboardReasons}
        reasonsLoading={offboardReasonsQuery.isLoading}
        assets={assets}
        initialReasonId={offboardReasonId}
        initialLastDay={exitAsked && exitAsked.person.id === offboardTarget?.id ? exitAsked.lastDay : ""}
        initialNote={exitAsked && exitAsked.person.id === offboardTarget?.id ? exitAsked.note : ""}
        isSubmitting={offboardMut.isPending}
        currentUserCandidateId={currentCandidateId}
        isFieldOfficer={isFieldOfficer}
        onClose={() => {
          setOffboardTarget(null);
          setOffboardReasonId("");
        }}
        onSubmit={({ reasonId, details, noHire }) => {
          if (!offboardTarget) return;
          const reason = offboardReasons.find((r) => r.id === reasonId);
          offboardMut.mutate({
            candidate: offboardTarget,
            reasonId,
            reasonName: reason?.name ?? "",
            details,
            noHire,
          });
        }}
      />

      <RehireRequestDialog confirmed open={!!comebackMatch} match={comebackMatch} onOpenChange={(o) => !o && setComebackMatch(null)}
        onSubmitted={() => { qc.invalidateQueries({ queryKey: ["rehire-pipeline"] }); qc.invalidateQueries({ queryKey: QK }); }} />

      {/* Left and came back = rehire (new ID); switched off by mistake = the same record again */}
      <Dialog open={!!reactivateTarget} onOpenChange={(o) => !o && setReactivateTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Reactivate {reactivateTarget?.full_name || reactivateTarget?.employee_code}?
            </DialogTitle>
            <DialogDescription>
              This employee was previously offboarded ({reactivateTarget?.employee_code}). Choose
              how to bring them back.
              {!(
                isSuperAdmin || ["admin", "super_admin", "hr", "leadership"].includes(roleKey ?? "")
              ) && (
                <span className="mt-2 block text-xs">
                  Your request will be sent to HR / Admin for approval before the employee becomes
                  active.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <button
              type="button"
              data-force-enabled="true"
              disabled={reactivateMut.isPending}
              style={{
                pointerEvents: reactivateMut.isPending ? "none" : "auto",
                opacity: reactivateMut.isPending ? 0.5 : 1,
              }}
              className="rounded-lg border-2 border-border bg-background p-3 text-left transition hover:border-primary hover:bg-accent/40 focus:outline-none focus:ring-2 focus:ring-primary disabled:cursor-not-allowed"
              onClick={() => {
                if (!reactivateTarget) return;
                const target = reactivateTarget;
                setReactivateTarget(null);
                void fetchRehireMatch(target.id).then(setComebackMatch).catch((e) => toast.error(errorText(e, "Could not open the rehire form")));
              }}
            >
              <div className="font-semibold text-foreground">1. They left and came back (rehire)</div>
              <div className="mt-1 text-xs text-muted-foreground">
                New employee ID, new joining date, client and field officer. Details and documents are copied; the old
                record ({reactivateTarget?.employee_code || "—"}) stays as it is.
              </div>
            </button>
            <button
              type="button"
              data-force-enabled="true"
              disabled={reactivateMut.isPending}
              style={{
                pointerEvents: reactivateMut.isPending ? "none" : "auto",
                opacity: reactivateMut.isPending ? 0.5 : 1,
              }}
              className="rounded-lg border-2 border-border bg-background p-3 text-left transition hover:border-primary hover:bg-accent/40 focus:outline-none focus:ring-2 focus:ring-primary disabled:cursor-not-allowed"
              onClick={() => {
                if (!reactivateTarget) return;
                const target = reactivateTarget;
                setReactivateTarget(null);
                reactivateMut.mutate({ candidate: target });
              }}
            >
              <div className="font-semibold text-foreground">2. Switched off by mistake</div>
              <div className="mt-1 text-xs text-muted-foreground">
                They never left. The same record is switched on again with ID{" "}
                <span className="font-mono">{reactivateTarget?.employee_code || "—"}</span>.
              </div>
            </button>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setReactivateTarget(null)}
              disabled={reactivateMut.isPending}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View means view: every View / eye / approval link opens this read-only record.
          Edit appears only with Employees → Edit; the joiner's current approver gets Approve / Send back. */}
      <EmployeeRecordView
        candidateId={viewingId}
        onClose={() => setViewingId(null)}
        onEdit={canEditHere ? (r) => {
          if (r.status === "inactive" && !canEditInactiveProfile) {
            toast.error("Only leadership or super admin can edit an inactive employee's profile.");
            return;
          }
          void openEditor(r.id);
        } : undefined}
        review={{
          canDecide: (r) => canDecideJoiner(r.id),
          busy: approveMut.isPending || rejectMut.isPending,
          approveLabel: (r) => {
            const st = joinerState(r.id);
            return st && !st.is_last ? `Approve "${st.step_name}" · send to next step` : "Approve";
          },
          onApprove: async (r) => {
            const c = r as unknown as CandidateListItem;
            if (await advanceJoinerStep(c)) { setViewingId(null); return; }
            approveMut.mutate(c, { onSuccess: () => setViewingId(null) });
          },
          onSendBack: (r, reason) => rejectMut.mutate({ c: r as unknown as CandidateListItem, reason }),
        }}
      />

      <Dialog
        open={!!rejectTarget}
        onOpenChange={(o) => {
          if (!o) {
            setRejectTarget(null);
            setRejectReason("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject candidate</DialogTitle>
            <DialogDescription>
              Provide a reason for rejecting {rejectTarget?.full_name || "this candidate"}. They
              will see this note.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reject-reason">Rejection reason</Label>
            <Textarea
              id="reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Aadhaar details could not be verified…"
              rows={4}
            />
            <p className="text-xs text-muted-foreground">
              Explain what needs to be corrected so the field officer can fix it (min 5 characters).
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setRejectTarget(null);
                setRejectReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!rejectTarget) return;
                if (rejectReason.trim().length < 5) {
                  toast.error("Please enter a rejection reason (min 5 characters)");
                  return;
                }
                rejectMut.mutate({ c: rejectTarget, reason: rejectReason.trim() });
              }}
              disabled={rejectMut.isPending || rejectReason.trim().length < 5}
              className="bg-rose-600 text-white hover:bg-rose-700"
            >
              {rejectMut.isPending ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <X className="mr-1 h-4 w-4" />
              )}
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SignDocumentDialog
        open={!!signTarget}
        onOpenChange={(o) => !o && setSignTarget(null)}
        candidateId={signTarget?.id ?? null}
        docType={signTarget?.docType ?? "nda"}
      />

      <Dialog
        open={!!siteMapTarget}
        onOpenChange={(o) => {
          if (!o) {
            setSiteMapTarget(null);
            setSiteMapSearch("");
          }
        }}
      >
        <DialogContent className="max-w-2xl sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Site map — {siteMapTarget?.full_name || siteMapTarget?.employee_code}
            </DialogTitle>
            <DialogDescription>
              {siteCountOf(siteMapTarget?.id ?? "")} client sites covered. Base unit:{" "}
              {siteMapTarget ? unitOfCandidate(siteMapTarget)?.name || "—" : "—"}
            </DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={siteMapSearch}
              onChange={(e) => setSiteMapSearch(e.target.value)}
              placeholder="Search client, site or site code"
              className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30"
            />
          </div>
          <div className="max-h-[55vh] overflow-y-auto rounded-xl border">
            {siteMapRows.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                No sites match this search.
              </div>
            ) : (
              <ul className="divide-y">
                {siteMapRows.map((u) => (
                  <li key={u.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground">{u.name}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {u.customer_name || "—"}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-md bg-secondary px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      {u.code}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Built only while open: its lists walk every employee, which froze typing in search (21-Dec). */}
      {docsExportOpen && (
      <EmployeeDocumentsExportDialog
        open={docsExportOpen}
        onOpenChange={setDocsExportOpen}
        people={candidates
          .filter((c) =>
            tab === "employee"
              ? isEmployeeStatus(c.status) && !supersededEmployeeIds.has(c.id)
              : !isEmployeeStatus(c.status),
          )
          .filter((c) => (isFieldOfficer ? !!c.unit_id && scopedUnitIdSet.has(c.unit_id) : true))
          .map((c) => ({
            id: c.id,
            full_name: c.full_name,
            employee_code: c.employee_code,
            candidate_code: c.candidate_code,
            mobile: c.mobile,
            role_key: c.role_key,
            designation_id: c.designation_id,
            unit_id: c.unit_id,
            reports_to: c.reports_to,
            status: c.status,
            is_enabled: c.is_enabled,
          }))}
        roles={rolesList.map((r) => ({ value: r.key, label: r.name }))}
        designations={designations.map((d) => ({ value: d.id, label: d.name }))}
        organizations={customers.map((c) => ({ value: c.id, label: c.name }))}
        units={units.map((u) => ({
          value: u.id,
          label: `${u.code} — ${u.name}`,
          customerId: u.customer_id,
        }))}
        managers={(() => {
          const heads = new Set(candidates.map((x) => x.reports_to).filter(Boolean));
          return candidates.filter((c) => heads.has(c.id));
        })()
          .map((c) => ({
            value: c.id,
            label: `${c.full_name ?? "—"}${c.employee_code ? ` · ${c.employee_code}` : ""}`,
          }))}
        organizationOfUnit={(unitId) => (unitId ? (unitMap.get(unitId)?.customer_id ?? "") : "")}
        labelFor={(p) => ({
          role: roleNameOf(p.role_key),
          designation: desigName(p.designation_id),
          organization: customerNameOfUnit(p.unit_id),
          unit: unitLabel(p.unit_id),
          manager: managerName(p.reports_to),
        })}
        onExported={(count) => {
          void logActivity({
            module: "Employees",
            action: "export",
            entityType: "candidate",
            entityLabel: `${count} employee document pack (PDF)`,
          });
        }}
      />
      )}

      <ScopeAddDialog
        target={scopeTarget}
        onClose={() => setScopeTarget(null)}
        customers={customers}
        branches={branches}
        states={states}
        units={units}
        existing={scopeTarget ? (scopeByCandidate.get(scopeTarget.id) ?? []) : []}
        onAdd={(payload) => {
          if (!scopeTarget) return;
          addScopeMut.mutate({ candidate: scopeTarget, ...payload });
        }}
      />
    </div>
  );
}

function ManagerTree({
  employees,
  fieldOfficers,
  scopeByCandidate,
  unitMap,
}: {
  employees: CandidateListItem[];
  fieldOfficers: CandidateListItem[];
  scopeByCandidate: Map<string, ScopeAssignment[]>;
  unitMap: Map<string, UnitLite>;
}) {
  const guards = employees.filter((e) => e.role_key === "guard");
  const others = employees.filter((e) => e.role_key !== "guard" && e.role_key !== "field_officer");
  const guardsByMgr = new Map<string, CandidateListItem[]>();
  const unassigned: CandidateListItem[] = [];
  for (const g of guards) {
    if (g.reports_to) {
      if (!guardsByMgr.has(g.reports_to)) guardsByMgr.set(g.reports_to, []);
      guardsByMgr.get(g.reports_to)!.push(g);
    } else unassigned.push(g);
  }
  return (
    <div className="space-y-4">
      {fieldOfficers.length === 0 && (
        <div className="rounded-2xl border border-border/60 bg-card p-6 text-center text-sm text-muted-foreground">
          No field officers yet. Assign the Field Officer role to an employee to build the tree.
        </div>
      )}
      {fieldOfficers.map((fm) => {
        const team = guardsByMgr.get(fm.id) ?? [];
        const scopes = scopeByCandidate.get(fm.id) ?? [];
        return (
          <div key={fm.id} className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <Network className="h-4 w-4 text-sky-600" />
              <div className="flex-1">
                <div className="font-semibold">
                  {fm.full_name}{" "}
                  <span className="ml-1 text-xs font-mono text-muted-foreground">
                    {fm.employee_code}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {scopes.length === 0 && (
                    <span className="text-xs text-muted-foreground">No scope assigned</span>
                  )}
                  {scopes.map((s) => (
                    <Badge key={s.id} variant="outline" className="text-[10px]">
                      {SCOPE_TYPE_LABEL[s.scope_type]}: {(s.scope_type === "unit" && unitMap.get(s.scope_id)?.name) || s.scope_label}
                    </Badge>
                  ))}
                </div>
              </div>
              <Badge variant="secondary" className="text-xs">
                {team.length} guard{team.length === 1 ? "" : "s"}
              </Badge>
            </div>
            {team.length > 0 && (
              <div className="mt-3 space-y-1.5 border-l-2 border-sky-200 pl-4">
                {team.map((g) => {
                  const u = g.unit_id ? unitMap.get(g.unit_id) : undefined;
                  return (
                    <div key={g.id} className="flex items-center gap-2 text-sm">
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {g.employee_code}
                      </span>
                      <span className="font-medium">{g.full_name}</span>
                      {u && <span className="text-xs text-muted-foreground">· {u.name}</span>}
                      {!g.is_enabled && (
                        <Badge variant="outline" className="ml-1 text-[10px]">
                          Disabled
                        </Badge>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {unassigned.length > 0 && (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/60 p-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Unassigned guards ({unassigned.length})
          </div>
          {unassigned.map((g) => (
            <div key={g.id} className="flex items-center gap-2 text-sm">
              <span className="font-mono text-[10px] text-muted-foreground">{g.employee_code}</span>
              <span>{g.full_name}</span>
            </div>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className="text-xs text-muted-foreground">
          {others.length} other employee{others.length === 1 ? "" : "s"} not shown in the manager
          tree.
        </div>
      )}
    </div>
  );
}

function ScopeAddDialog({
  target,
  onClose,
  customers,
  branches,
  states,
  units,
  existing,
  onAdd,
}: {
  target: CandidateListItem | null;
  onClose: () => void;
  customers: Array<{ id: string; name: string }>;
  branches: Array<{ id: string; code: string }>;
  states: Array<{ id: string; name: string }>;
  units: UnitLite[];
  existing: ScopeAssignment[];
  onAdd: (payload: { scope_type: ScopeType; scope_id: string; scope_label: string }) => void;
}) {
  const [scopeType, setScopeType] = useState<ScopeType>("unit");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (target) {
      setScopeType("unit");
      setSelectedIds(new Set());
      setSearch("");
    }
  }, [target]);
  useEffect(() => {
    setSelectedIds(new Set());
    setSearch("");
  }, [scopeType]);
  const managersQ = useQuery({
    queryKey: ["scope-team-managers"],
    enabled: !!target && scopeType === "team",
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("candidates")
        .select("id,full_name,employee_code,role_key")
        .in("status", ["active", "approved"])
        .not("role_key", "in", "(guard,security_guard)")
        .order("full_name")
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; full_name: string | null; employee_code: string | null }>;
    },
  });
  const allOptions: Array<{ id: string; label: string }> = useMemo(() => {
    if (scopeType === "team")
      return (managersQ.data ?? []).map((m) => ({
        id: m.id,
        label: `${m.full_name ?? "—"}${m.employee_code ? " · " + m.employee_code : ""} team`,
      }));
    if (scopeType === "unit")
      return units.map((u) => ({
        id: u.id,
        label: `${u.name}${u.customer_name ? " · " + u.customer_name : ""}`,
      }));
    if (scopeType === "customer") return customers.map((c) => ({ id: c.id, label: c.name }));
    if (scopeType === "branch") return branches.map((b) => ({ id: b.id, label: b.code }));
    return states.map((s) => ({ id: s.name, label: s.name }));
  }, [scopeType, units, customers, branches, states, managersQ.data]);
  const existingIds = useMemo(
    () => new Set(existing.filter((e) => e.scope_type === scopeType).map((e) => e.scope_id)),
    [existing, scopeType],
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allOptions;
    return rankBySearch(allOptions, q, (o) => [o.label]);
  }, [allOptions, search]);
  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const selectableFiltered = filtered.filter((o) => !existingIds.has(o.id));
  const allFilteredSelected =
    selectableFiltered.length > 0 && selectableFiltered.every((o) => selectedIds.has(o.id));
  const toggleAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) selectableFiltered.forEach((o) => next.delete(o.id));
      else selectableFiltered.forEach((o) => next.add(o.id));
      return next;
    });
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Map scope · {target?.full_name}</DialogTitle>
          <DialogDescription>
            Pick a scope type, then select one or more entries. Guards in the chosen scope get
            linked automatically.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1 sm:grid-cols-5">
            {(["state", "customer", "branch", "unit", "team"] as ScopeType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setScopeType(t)}
                className={cn(
                  "min-h-9 rounded-lg px-2 py-1.5 text-xs font-medium transition",
                  scopeType === t
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {SCOPE_TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${SCOPE_TYPE_LABEL[scopeType].toLowerCase()}…`}
              className="h-9 pl-8"
            />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              {selectedIds.size} selected · {selectableFiltered.length} available
            </span>
            <button
              type="button"
              onClick={toggleAll}
              disabled={selectableFiltered.length === 0}
              className="text-primary hover:underline disabled:opacity-40"
            >
              {allFilteredSelected ? "Clear all" : "Select all"}
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto rounded-lg border border-border/60 divide-y divide-border/40">
            {filtered.length === 0 && (
              <div className="p-4 text-center text-xs text-muted-foreground">
                No {SCOPE_TYPE_LABEL[scopeType].toLowerCase()} found.
              </div>
            )}
            {filtered.map((o) => {
              const already = existingIds.has(o.id);
              const checked = selectedIds.has(o.id);
              return (
                <label
                  key={o.id}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2 text-sm transition",
                    already
                      ? "bg-muted/40 cursor-not-allowed opacity-60"
                      : "cursor-pointer hover:bg-muted/40",
                  )}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-border accent-primary"
                    disabled={already}
                    checked={already || checked}
                    onChange={() => !already && toggleId(o.id)}
                  />
                  <span className="flex-1 truncate">{o.label}</span>
                  {already && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      Mapped
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={selectedIds.size === 0}
            onClick={async () => {
              const picks = Array.from(selectedIds)
                .map((id) => allOptions.find((o) => o.id === id))
                .filter((o): o is { id: string; label: string } => !!o);
              if (picks.length === 0) return;
              const ok = await confirmAction({
                title: `Map ${picks.length} ${SCOPE_TYPE_LABEL[scopeType].toLowerCase()}${picks.length === 1 ? "" : "s"}?`,
                description: `Assign ${picks.map((p) => `"${p.label}"`).join(", ")} to ${target?.full_name}.`,
                confirmText: "Map",
              });
              if (!ok) return;
              for (const p of picks) {
                onAdd({ scope_type: scopeType, scope_id: p.id, scope_label: p.label });
              }
              onClose();
            }}
          >
            Map {selectedIds.size > 0 ? `(${selectedIds.size})` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    draft: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
    approved: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
    active: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
    inactive: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
    pending: "bg-amber-500/15 text-amber-600 dark:text-amber-300",
    rejected: "bg-rose-500/15 text-rose-600 dark:text-rose-300",
  };
  const dot: Record<string, string> = {
    draft: "bg-slate-500",
    approved: "bg-emerald-500",
    active: "bg-emerald-500",
    inactive: "bg-slate-500",
    pending: "bg-amber-500",
    rejected: "bg-rose-500",
  };
  const label = status === "approved" ? "active" : status;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider",
        map[status] ?? "bg-secondary text-foreground",
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", dot[status] ?? "bg-muted-foreground")} />
      {label}
    </span>
  );
}

// ---------------- Wizard ---------------- //
type WizardStep = "aadhaar" | "otp" | "form";

type CandidateForm = Omit<Candidate, "id"> & {
  /** Application role (role key from public.roles). Mandatory for non-billable employees. */
  role_key?: string | null;
  /** All units assigned to this candidate. First entry is the primary unit (mirrored to candidates.unit_id). */
  unit_ids: string[];
  /** Contracted designation the person fills at each unit (unit_id -> designation_id). */
  unit_designations?: Record<string, string | null>;
  /** Primary reporting manager (mirrored to candidates.reports_to). */
  reports_to?: string | null;
};

function emptyForm(): CandidateForm {
  return {
    candidate_code: "",
    employee_code: "",
    rejection_reason: "",
    aadhaar_number: "",
    full_name: "",
    photo_url: "",
    aadhaar_image_url: "",
    aadhaar_back_image_url: "",
    signature_url: "",
    date_of_birth: null,
    gender: "",
    religion: "",
    caste_category: "",
    marital_status: "",
    birthplace: "",
    mobile: "",
    alt_mobile: "",
    personal_mobile: "",
    email: "",
    permanent_address1: "",
    permanent_address2: "",
    permanent_landmark: "",
    permanent_pincode: "",
    permanent_city: "",
    permanent_district: "",
    permanent_state: "",
    permanent_country: "India",
    permanent_police_station: "",
    present_address1: "",
    present_address2: "",
    present_landmark: "",
    present_pincode: "",
    present_city: "",
    present_district: "",
    present_state: "",
    present_country: "India",
    present_police_station: "",
    same_as_permanent: true,
    pan_number: "",
    pan_image_url: "",
    bank_account_holder: "",
    bank_account_number: "",
    bank_ifsc: "",
    bank_name: "",
    bank_branch: "",
    bank_account_type: "",
    emergency_contact_name: "",
    emergency_contact_relation: "",
    emergency_contact_mobile: "",
    contacts: [],
    references: [],
    is_ex_service: false,
    ex_service_id: null,
    languages: [],
    experiences: [],
    educations: [],
    application_date: todayIST(),
    preferred_joining_date: null,
    unit_id: null,
    unit_ids: [],
    unit_designations: {},

    designation_id: null,
    department_id: null,
    status: "pending",
    physical_health: {},
    compliance: {},
    identification_proofs: [],
    criminal_history: { has_history: false, incidents: [] },
    extra_curricular: [],
    other_info: {},
    documents: [],
    nominations: [],
    kyc_completed: false,
    assigned_asset_ids: [],
    no_hire: false,
    offboarding_details: {},
    role_key: "",
  };
}

const RADIANT_PUNE_HOME_UNIT_CODE = "UN1";
/** Non-billable staff are currently posted to Radiant's Pune head office. */
const isRadiantHomeUnit = (u: UnitLite) =>
  (u.code ?? "").trim().toUpperCase() === RADIANT_PUNE_HOME_UNIT_CODE;

const pickDefaultHomeUnit = (options: UnitLite[]) =>
  options.find((u) => (u.code ?? "").trim().toUpperCase() === RADIANT_PUNE_HOME_UNIT_CODE)?.id ??
  options[0]?.id ??
  "";

function CandidateWizard({
  open,
  onOpenChange,
  editing,
  prefill = null,
  makeRegular = false,
  mode = "candidate",
  units,
  unitsLoading,
  unitsError,
  designations,
  designationsLoading,
  designationsError,
  exServices,
  languagesList,
  esicBranches,
  offboardReasons = [],
  assets = [],
  canReview = false,
  isApproving = false,
  onApprove,
  onReject,
  onRequestOffboard,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editing: Candidate | null;
  /** What the "already in our records?" check knows about a new person. */
  prefill?: AddPersonPrefill | null;
  /** A temporary employee whose full form is being filled: checked like a new joiner, then sent for approval. */
  makeRegular?: boolean;
  mode?: "candidate" | "employee";
  units: UnitLite[];
  unitsLoading: boolean;
  unitsError: string | null;
  designations: DesignationLite[];
  designationsLoading: boolean;
  designationsError: string | null;
  exServices: ExServiceLite[];
  languagesList: LanguageLite[];
  esicBranches: EsicBranchLite[];
  offboardReasons?: { id: string; name: string }[];
  assets?: { id: string; name: string; category: string; available_qty?: number }[];
  canReview?: boolean;
  isApproving?: boolean;
  onApprove?: () => void;
  onReject?: () => void;
  onRequestOffboard?: () => void;
}) {
  const isEmployeeMode = mode === "employee";
  const qc = useQueryClient();
  // Employee ID is changed through change_employee_code (Access Control employees::employee_id).
  const [codeOverride, setCodeOverride] = useState<string | null>(null);
  useEffect(() => setCodeOverride(null), [editing?.id]);
  const rolesQuery = useRolesLite();
  const rolesList = rolesQuery.data ?? [];
  const { branches } = useBranches();
  const [form, setForm] = useState<CandidateForm>(emptyForm());
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [saveError, setSaveError] = useState<{ title: string; detail?: string } | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const [digilockerVerified, setDigilockerVerified] = useState(false);
  // Platform switch — when OFF, Aadhaar/PAN/bank are captured manually and nothing is verified.
  const { enabled: verificationEnabled } = useEmployeeVerificationEnabled();
  const [panVerified, setPanVerified] = useState(false);
  const [bankVerified, setBankVerified] = useState(false);
  const checkSavedDigilockerVerification = useServerFn(hasCompletedDigilockerVerification);
  const [uploading, setUploading] = useState<string | null>(null);
  // Aadhaar is the unique person key — a hit here means this person already
  // exists and must go through the configurable rehire approval chain.
  const [aadhaarChecking, setAadhaarChecking] = useState(false);
  const [rehireOpen, setRehireOpen] = useState(false);
  const [rehireMatch, setRehireMatch] = useState<ExistingCandidateMatch | null>(null);
  const lastAadhaarLookupRef = useRef("");
  const checkAadhaarForRehire = async (value: string) => {
    const clean = (value ?? "").replace(/\D/g, "");
    if (clean.length !== 12) return;
    if (editing && (editing as any).aadhaar_number === clean) return;
    if (lastAadhaarLookupRef.current === clean) return;
    lastAadhaarLookupRef.current = clean;
    setAadhaarChecking(true);
    try {
      const found = await findCandidateByAadhaar(clean);
      if (!found || (editing && found.id === editing.id)) {
        setRehireMatch(null);
        return;
      }
      setRehireMatch(found as ExistingCandidateMatch);
      setRehireOpen(true);
    } catch (e) {
      console.error("aadhaar duplicate check failed", e);
      lastAadhaarLookupRef.current = "";
      toast.error("Could not check Aadhaar against existing records. Please retry.");
    } finally {
      setAadhaarChecking(false);
    }
  };

  const [initialUnitIds, setInitialUnitIds] = useState<string[]>([]);
  // A temporary person's postings carry the duty length from the sheet; unchanged ones are left alone.
  const savedPostingsRef = useRef("");
  /** Posts as loaded, and whether postings / work mapping have really been read: saving before that would remove them. */
  const loadedPostsRef = useRef<Record<string, string | null>>({});
  const postingsReadRef = useRef(false);
  const mappingsReadRef = useRef<OperationalMapping[] | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const createdIdRef = useRef<string | null>(null);
  const postingsKey = (ids: string[], desig: Record<string, string | null>) => ids.map((id) => `${id}:${desig[id] ?? ""}`).join("|");
  // Non-billable employees: payroll home unit is the Radiant office (auto-set);
  // operational mappings (any client unit / organization) are stored separately.
  const [homeUnitId, setHomeUnitId] = useState<string>("");
  const [operationalMappings, setOperationalMappings] = useState<OperationalMapping[]>([]);
  const { customers: wizardCustomersRaw } = useCustomers();
  const wizardCustomers = useMemo(
    () => wizardCustomersRaw.filter((c) => c.status === "active").map((c) => ({ id: c.id, name: c.name })),
    [wizardCustomersRaw],
  );
  // Fast, dedicated query for non-billable home units — independent of the
  // heavy all-units list so this dropdown always works.
  const homeUnitsQuery = useHomeUnits();
  const nonBillableUnits = useMemo(() => {
    const rows = homeUnitsQuery.data ?? [];
    return rows
      .filter((u) => isRadiantHomeUnit(u) || u.is_billable === false)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [homeUnitsQuery.data]);
  const homeUnitsLoading = homeUnitsQuery.isLoading;
  const homeUnitsError =
    homeUnitsQuery.error instanceof Error ? homeUnitsQuery.error.message : null;
  // Keep the selection valid as units load / change.
  useEffect(() => {
    if (!isEmployeeMode) return;
    if (nonBillableUnits.length === 0) return;
    // A saved person keeps the site they have, also when it is not one of our offices.
    if (editing?.unit_id) return;
    if (!nonBillableUnits.some((u) => u.id === homeUnitId)) {
      setHomeUnitId(pickDefaultHomeUnit(nonBillableUnits));
    }
  }, [isEmployeeMode, nonBillableUnits, homeUnitId, editing?.unit_id]);

  // Home Unit is the actual unit assignment for an internal employee. Keep
  // the shared assignment model in sync so validation, candidate_units,
  // wages, and the employee list all persist/read the same unit.
  useEffect(() => {
    if (!isEmployeeMode || !homeUnitId) return;
    setForm((current) => {
      // Client postings of a saved office person stay on the form, so saving never removes them.
      if (editing && current.unit_ids.includes(homeUnitId)) return current;
      if (
        current.unit_ids.length === 1 &&
        current.unit_ids[0] === homeUnitId &&
        current.unit_id === homeUnitId
      ) {
        return current;
      }
      return { ...current, unit_id: homeUnitId, unit_ids: [homeUnitId] };
    });
  }, [isEmployeeMode, homeUnitId, editing]);
  const isEditingEmployeeProfile =
    !!editing &&
    (editing.status === "approved" || editing.status === "active" || editing.status === "inactive");

  useEffect(() => {
    if (!open) return;
    setSaveError(null);
    savedPostingsRef.current = "";
    loadedPostsRef.current = {};
    postingsReadRef.current = false;
    createdIdRef.current = null;
    lastAadhaarLookupRef.current = "";
    setRehireMatch(null);
    setRehireOpen(false);
    if (editing) {
      const { id: _id, ...rest } = editing;
      void _id;
      const restAny = rest as unknown as Partial<CandidateForm> & { contacts?: CandidateContact[] };
      const existing = Array.isArray(restAny.contacts) ? restAny.contacts : [];
      let contacts = existing;
      if (contacts.length === 0 && (rest.emergency_contact_name || rest.emergency_contact_mobile)) {
        contacts = [
          {
            name: rest.emergency_contact_name || "",
            relation: rest.emergency_contact_relation || "",
            mobile: rest.emergency_contact_mobile || "",
            is_emergency: true,
          },
        ];
      }
      // Optimistically seed with the single mirrored unit_id so the picker isn't empty during fetch.
      const initialUnitIds = rest.unit_id ? [rest.unit_id] : [];
      const normalizedStatus = rest.status === "approved" ? "active" : rest.status;
      const savedVerification = (rest.other_info ?? {}) as Record<string, unknown>;
      const savedVerifiedAadhaar = String(
        savedVerification.digilocker_verified_aadhaar ?? "",
      ).replace(/\D/g, "");
      const savedVerifiedPan = String(savedVerification.pan_verified_number ?? "")
        .trim()
        .toUpperCase();
      setPanVerified(
        savedVerification.pan_verified === true &&
          savedVerifiedPan.length === 10 &&
          savedVerifiedPan ===
            String(rest.pan_number ?? "")
              .trim()
              .toUpperCase(),
      );
      setDigilockerVerified(
        savedVerification.digilocker_verified === true &&
          savedVerifiedAadhaar.length === 12 &&
          savedVerifiedAadhaar === String(rest.aadhaar_number ?? "").replace(/\D/g, ""),
      );
      const currentAadhaar = String(rest.aadhaar_number ?? "").replace(/\D/g, "");
      if (currentAadhaar.length === 12 && savedVerification.digilocker_verified !== true) {
        void checkSavedDigilockerVerification({ data: { aadhaar: currentAadhaar } })
          .then((verified) => {
            if (!verified) return;
            setDigilockerVerified(true);
            setForm((current) => ({
              ...current,
              other_info: {
                ...(current.other_info ?? {}),
                digilocker_verified: true,
                digilocker_verified_aadhaar: currentAadhaar,
              },
            }));
          })
          .catch((error: unknown) =>
            console.error("DigiLocker verification restore failed", error),
          );
      }
      if (isEmployeeMode && rest.unit_id) setHomeUnitId(rest.unit_id);
      setInitialUnitIds(initialUnitIds);
      setForm({
        ...(rest as CandidateForm),
        status: normalizedStatus,
        contacts,
        unit_ids: initialUnitIds,
        unit_designations:
          rest.unit_id && rest.designation_id ? { [rest.unit_id]: rest.designation_id } : {},
      });
      // openEditor already fetches the latest production row before opening.
      // Do not start a second late fetch here: it can arrive after the user has
      // changed a field and silently overwrite that unsaved selection.
      // Load full multi-unit assignment from junction table.
      const readingFor = editing.id;
      editingIdRef.current = readingFor;
      (async () => {
        const read = () => supabase
          .from("candidate_units" as never)
          .select("unit_id,is_primary,sort_order,designation_id")
          .eq("candidate_id", readingFor)
          .order("is_primary", { ascending: false })
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id", { ascending: true });
        let { data, error } = await read();
        if (error) ({ data, error } = await read());
        if (editingIdRef.current !== readingFor) return;
        if (error) {
          toast.error("This person's sites did not load. Close the form and open it again before saving.");
          return;
        }
        postingsReadRef.current = true;
        const rows = (data ?? []) as {
          unit_id: string;
          is_primary: boolean;
          sort_order: number;
          designation_id: string | null;
        }[];
        if (rows.length === 0) return;
        // One entry per site; a second line at the same site stays as it is in the database.
        const ids = [...new Set(rows.map((r) => r.unit_id))];
        const desig: Record<string, string | null> = {};
        for (const r of rows) if (!(r.unit_id in desig)) desig[r.unit_id] = r.designation_id ?? null;
        loadedPostsRef.current = desig;
        setInitialUnitIds(ids);
        savedPostingsRef.current = postingsKey(ids, desig);
        if (isEmployeeMode && ids[0]) setHomeUnitId(ids[0]);
        setForm((f) => ({
          ...f,
          unit_ids: ids,
          unit_id: ids[0] ?? null,
          unit_designations: { ...(f.unit_designations ?? {}), ...desig },
        }));
      })();
    } else {
      editingIdRef.current = null;
      setInitialUnitIds([]);
      setForm({
        ...emptyForm(),
        ...(prefill?.aadhaar ? { aadhaar_number: prefill.aadhaar } : {}),
        ...(prefill?.mobile ? { mobile: prefill.mobile } : {}),
        ...(prefill?.fullName ? { full_name: prefill.fullName } : {}),
      });
      setDigilockerVerified(false);
      setOperationalMappings([]);
      setHomeUnitId(pickDefaultHomeUnit(nonBillableUnits));
    }
  }, [open, editing, isEmployeeMode]);

  // Load existing operational mappings (employee_scope_assignments · unit/customer)
  // for edit mode. The payroll home unit itself (candidates.unit_id) is excluded —
  // it is a posting, not an operational mapping.
  useEffect(() => {
    mappingsReadRef.current = null;
    if (!open || !editing || !isEmployeeMode) return;
    setOperationalMappings([]);
    let stale = false;
    (async () => {
      const { data, error } = await supabase
        .from("employee_scope_assignments" as never)
        .select("scope_type,scope_id,scope_label")
        .eq("candidate_id", editing.id)
        .in("scope_type", ["unit", "customer"]);
      if (stale) return;
      if (error || !data) {
        toast.error("This person's work mapping did not load. Close the form and open it again before saving.");
        return;
      }
      const homeId = editing.unit_id;
      const mapped: OperationalMapping[] =
        (data as Array<{ scope_type: string; scope_id: string; scope_label: string | null }>)
          .filter((r) => r.scope_id && r.scope_id !== homeId)
          .map((r) => ({
            scope_type: r.scope_type === "customer" ? "customer" : "unit",
            scope_id: r.scope_id,
            scope_label: r.scope_label ?? "",
          }));
      mappingsReadRef.current = mapped;
      setOperationalMappings(mapped);
    })();
    return () => { stale = true; };
  }, [open, editing, isEmployeeMode]);

  // Tracks whether the person actually edited something in this session, so the
  // close prompt only appears when there is real unsaved work.
  const dirtyRef = useRef(false);
  /** The row after the last save from this form, so a second save compares with that and not with the first opening. */
  const savedRowRef = useRef<{ from: unknown; row: Record<string, unknown> } | null>(null);
  const markDirty = () => {
    dirtyRef.current = true;
  };
  const set = <K extends keyof CandidateForm>(k: K, v: CandidateForm[K]) => {
    markDirty();
    setForm((f) => ({ ...f, [k]: v }));
  };
  const setAny = (k: string, v: any) => {
    markDirty();
    setForm((f) => ({ ...f, [k]: v }) as CandidateForm);
  };
  const setSection = (k: string, v: any) => {
    markDirty();
    setForm((f) => ({ ...f, [k]: { ...((f as any)[k] ?? {}), ...v } }) as CandidateForm);
  };

  const primaryUnitId = form.unit_ids[0] ?? null;
  const unit = primaryUnitId ? units.find((u) => u.id === primaryUnitId) : undefined;

  // Contract designations remain identified for guidance, but every enabled
  // designation is selectable so urgent deployment never waits for billing.
  const desigLookupUnitIds = useMemo(() => {
    const ids = new Set(form.unit_ids);
    if (isEmployeeMode && homeUnitId) ids.add(homeUnitId);
    return Array.from(ids);
  }, [form.unit_ids, isEmployeeMode, homeUnitId]);
  const selectedUnitIdsKey = desigLookupUnitIds.slice().sort().join(",");
  const contractDesigQuery = useQuery({
    queryKey: ["wizard-contract-designations", selectedUnitIdsKey],
    enabled: desigLookupUnitIds.length > 0,
    staleTime: 30_000,
    queryFn: async (): Promise<string[]> => {
      // Expired / inactive contracts still define the valid designations for a
      // unit: deployment may continue while a fresh contract is being drawn up.
      const { fetchContractSiteRoles } = await import("@/lib/contract-structure");
      const res = await fetchContractSiteRoles(desigLookupUnitIds);
      const ids = Array.from(
        new Set(
          ((res ?? []) as { designation_id: string | null }[])
            .map((r) => r.designation_id)
            .filter((x): x is string => !!x),
        ),
      );
      return ids;
    },
  });
  const allowedDesignationIds = contractDesigQuery.data ?? [];
  const filteredDesignations = useMemo(() => {
    let base = designations;
    // Non-billable employees are NOT deployed against a client contract, so
    // their designation comes straight from the Designation master.
    if (isEmployeeMode) {
      // The designation master owns billable/non-billable classification.
      // Internal onboarding must never offer a client-billable designation.
      return base.filter((designation) => !designation.billable);
    }
    if (desigLookupUnitIds.length === 0 || contractDesigQuery.isLoading) return base;
    const allow = new Set(allowedDesignationIds);
    return [...base].sort(
      (a, b) => Number(allow.has(b.id)) - Number(allow.has(a.id)) || a.name.localeCompare(b.name),
    );
  }, [
    designations,
    desigLookupUnitIds.length,
    contractDesigQuery.isLoading,
    allowedDesignationIds,
    isEmployeeMode,
  ]);

  // ----- Non-billable: departments + per-employee wage sheet ----- //
  const departmentsQuery = useQuery({
    queryKey: ["wizard-departments"],
    enabled: isEmployeeMode,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("departments" as never)
        .select("id,name,enabled")
        .eq("enabled", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as unknown as Array<{ id: string; name: string }>;
    },
  });
  const departments = departmentsQuery.data ?? [];

  /**
   * Wage sheets, keyed by unit id (non-billable employees use their home unit).
   * A person mapped to several units gets one wage sheet per unit.
   */
  const [wagesLoaded, setWagesLoaded] = useState(false);
  const [wagesFailed, setWagesFailed] = useState(false);
  const [wagesTry, setWagesTry] = useState(0);
  const loadedWages = useRef<Record<string, ContractResource | null>>({});
  const [wagesByUnit, setWagesByUnit] = useState<Record<string, ContractResource | null>>({});
  const [activeWageUnit, setActiveWageUnit] = useState<string>("");

  /** Units the Wages section renders a sheet for. */
  const wageUnitIds = useMemo(() => {
    if (isEmployeeMode && homeUnitId) return [homeUnitId];
    return form.unit_ids.filter(Boolean);
  }, [form.unit_ids, isEmployeeMode, homeUnitId]);

  useEffect(() => {
    if (wageUnitIds.length === 0) {
      setActiveWageUnit("");
      return;
    }
    setActiveWageUnit((u) => (u && wageUnitIds.includes(u) ? u : wageUnitIds[0]));
  }, [wageUnitIds]);

  useEffect(() => {
    let cancelled = false;
    const cid = editing?.id;
    setWagesLoaded(!cid);
    setWagesFailed(false);
    loadedWages.current = {};
    if (!cid) {
      setWagesByUnit({});
      return;
    }
    void (async () => {
      const { data, error } = await supabase
        .from("employee_wages" as never)
        .select(
          "id,unit_id,shift_hours,payroll_day_base_id,components,benefits,deductions,employer_contributions",
        )
        .eq("candidate_id", cid);
      // Not read: the saved sheet stays as it is (syncEmployeeWages does nothing).
      if (cancelled) return;
      if (error) return setWagesFailed(true);
      const next: Record<string, ContractResource | null> = {};
      for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
        // Older wage rows could have a null unit_id. Attach those to the
        // employee's persisted unit so the saved sheet remains visible.
        const key = (row.unit_id as string | null) ?? editing.unit_id ?? homeUnitId;
        if (!key) continue;
        next[key] = {
          designationId: "",
          roleKey: null,
          serviceTypeId: "",
          quantity: 1,
          shiftHours: normShift(Number(Number(row.shift_hours))),
          payrollDayBaseId: (row.payroll_day_base_id as string) ?? null,
          components: (row.components as ContractResource["components"]) ?? [],
          benefits: (row.benefits as ContractResource["benefits"]) ?? [],
          deductions: (row.deductions as ContractResource["deductions"]) ?? [],
          employerContributions:
            (row.employer_contributions as ContractResource["employerContributions"]) ?? [],
        } as ContractResource;
      }
      loadedWages.current = next;
      setWagesByUnit(next);
      setWagesLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [editing?.id, editing?.unit_id, homeUnitId, wagesTry]);

  const activeWage = activeWageUnit ? (wagesByUnit[activeWageUnit] ?? null) : null;
  const setActiveWage = (next: ContractResource | null) =>
    setWagesByUnit((m) => ({ ...m, [activeWageUnit]: next }));

  /** Save the salary sheet: one per person (the database allows one), kept on the person's own office. */
  const syncEmployeeWages = async (candidateId: string) => {
    if (!wagesLoaded) return;
    const rows = wageUnitIds
      .map((unitId) => {
        const w = wagesByUnit[unitId];
        if (!w) return null;
        return {
          candidate_id: candidateId,
          unit_id: unitId,
          designation_id: (form.unit_designations ?? {})[unitId] ?? form.designation_id,
          department_id: form.department_id,
          shift_hours: w.shiftHours,
          payroll_day_base_id: w.payrollDayBaseId ?? null,
          components: w.components ?? [],
          benefits: w.benefits ?? [],
          deductions: w.deductions ?? [],
          employer_contributions: w.employerContributions ?? [],
          gross: (w.components ?? []).reduce((sum, c) => sum + (Number(c.amount) || 0), 0),
        };
      })
      .filter((row) => row !== null)
      // The office that already has the sheet first; the database keeps one sheet per person.
      .sort((a, b) => Number(!!loadedWages.current[b.unit_id]) - Number(!!loadedWages.current[a.unit_id]))
      .slice(0, 1);
    // Do not rely on PostgREST's ON CONFLICT schema cache. Some deployed
    // databases were still serving the earlier constraint metadata, causing
    // a valid wage sheet to abort the whole employee save. Resolve each row
    // explicitly and update/insert by its primary key instead.
    const { data: savedRows, error: savedRowsError } = await supabase
      .from("employee_wages" as never)
      .select("id,unit_id,designation_id,department_id")
      .eq("candidate_id", candidateId);
    if (savedRowsError) throw new Error(`Wage sheet save failed: ${savedRowsError.message}`);
    const existingRows = (savedRows ?? []) as Array<{ id: string; unit_id: string | null; designation_id: string | null; department_id: string | null }>;
    for (const row of rows) {
      const existing = existingRows.find((saved) => saved.unit_id === row.unit_id) ?? existingRows[0];
      // Nothing changed in the sheet: leave it, so someone who may not change salaries can still save the rest of the form.
      if (existing && existing.unit_id === row.unit_id && (existing.designation_id ?? null) === (row.designation_id || null) && (existing.department_id ?? null) === (row.department_id || null)
        && JSON.stringify(wagesByUnit[row.unit_id]) === JSON.stringify(loadedWages.current[row.unit_id])) continue;
      if (existing) {
        const { error } = await supabase
          .from("employee_wages" as never)
          .update(row as never)
          .eq("id", existing.id);
        if (error) throw new Error(`Wage sheet save failed: ${error.message}`);
      } else {
        const { error } = await supabase.from("employee_wages" as never).insert(row as never);
        if (error) throw new Error(`Wage sheet save failed: ${error.message}`);
      }
    }

    if (rows.length > 0) return;
    const office = wageUnitIds[0];
    // Only a sheet crossed out on this form goes; after a move to another office the same sheet moves along.
    const crossedOut = (row: { unit_id: string | null }) => { const key = row.unit_id ?? editing?.unit_id ?? homeUnitId; return !!key && key in wagesByUnit && !wagesByUnit[key]; };
    const staleIds = existingRows.filter(crossedOut).map((row) => row.id);
    const moved = office && staleIds.length === 0 ? existingRows.find((row) => row.unit_id !== office) : undefined;
    if (moved) {
      const { error } = await supabase.from("employee_wages" as never).update({ unit_id: office } as never).eq("id", moved.id);
      if (error) throw new Error(`Wage sheet save failed: ${error.message}`);
    }
    if (staleIds.length > 0) {
      const { error: cleanupError } = await supabase
        .from("employee_wages" as never)
        .delete()
        .in("id", staleIds);
      if (cleanupError) throw new Error(`Wage sheet cleanup failed: ${cleanupError.message}`);
    }
  };

  // ----- File upload helper ----- //
  const uploadFile = async (
    file: File,
    slot: "photo" | "signature" | "aadhaar" | "aadhaar_back" | "pan",
  ): Promise<string> => {
    const { blob, ext, contentType } = await prepareUpload(file);
    const path = `${slot}/${form.aadhaar_number || "NEW"}-${Date.now()}.${ext}`;
    await withUploadRetry(async () => {
      const { error } = await supabase.storage
        .from("candidate-files")
        .upload(path, blob, { upsert: true, contentType });
      if (error) throw error;
    });
    // Bucket is private — generate a long-lived signed URL (≈10 years)
    const { data: signed, error: signErr } = await withUploadRetry(() =>
      supabase.storage.from("candidate-files").createSignedUrl(path, 60 * 60 * 24 * 365 * 10),
    );
    if (signErr) throw signErr;
    return signed.signedUrl;
  };

  const handleFile = async (file: File | null, slot: "photo" | "signature" | "aadhaar" | "aadhaar_back" | "pan") => {
    if (!file) return;
    const isImage = file.type.startsWith("image/");
    const isPdf = file.type === "application/pdf";
    if (slot === "photo" && !isImage) {
      toast.error("Photograph must be an image");
      return;
    }
    if ((slot === "aadhaar" || slot === "aadhaar_back" || slot === "signature" || slot === "pan") && !isImage && !isPdf) {
      toast.error("Only image or PDF files are allowed");
      return;
    }
    setUploading(slot);
    try {
      const url = await uploadFile(file, slot);
      if (slot === "photo") set("photo_url", url);
      else if (slot === "signature") set("signature_url", url);
      else if (slot === "pan") set("pan_image_url", url);
      else if (slot === "aadhaar_back") set("aadhaar_back_image_url", url);
      else set("aadhaar_image_url", url);
      toast.success(`${slot[0].toUpperCase() + slot.slice(1)} uploaded`);
    } catch (e) {
      toast.error(errorText(e, "Upload failed"));
    } finally {
      setUploading(null);
    }
  };

  const getEmergencyContactIssue = (): string | null => {
    const contact = form.contacts.find((item) => item.is_emergency);
    if (!contact) return null;
    if (!contact?.name.trim()) return "Enter the contact's name";
    if (!contact.relation.trim()) return "Select the relationship";
    if (!/^\d{10}$/.test(contact.mobile.trim())) return "Enter a valid 10-digit mobile number";
    if (!contact.dob) return "Select the contact's date of birth";
    const birthDate = new Date(contact.dob);
    if (!Number.isFinite(birthDate.getTime()) || birthDate > new Date())
      return "Select a valid date of birth";
    if (!(contact.address ?? "").trim()) return "Enter the contact's address";
    const age = Math.floor((Date.now() - birthDate.getTime()) / 31557600000);
    if (age < 18) {
      if (!(contact.guardian_name ?? "").trim()) return "Enter the guardian's name";
      if (!/^\d{10}$/.test((contact.guardian_mobile ?? "").trim()))
        return "Enter the guardian's valid mobile number";
      if (!(contact.guardian_address ?? "").trim()) return "Enter the guardian's address";
    }
    return null;
  };

  const getNomineeIssue = (): string | null => {
    const nominees = Array.isArray(
      (form.compliance as Record<string, unknown> | undefined)?.nominees,
    )
      ? ((form.compliance as Record<string, unknown>).nominees as Array<{
          contact?: string;
          percent?: number;
        }>)
      : [];
    if (nominees.length === 0) return "Add at least one nominee";
    if (nominees.some((entry) => !String(entry.contact ?? "").trim()))
      return "Select a contact for every nominee";
    const contactsByKey = new Map(
      form.contacts.map((contact, index) => {
        const name = contact.name.trim();
        const mobile = contact.mobile.trim();
        return [`${name}|${mobile}` || `idx:${index}`, contact] as const;
      }),
    );
    for (const nominee of nominees) {
      const contact = contactsByKey.get(String(nominee.contact ?? ""));
      if (
        !contact?.name.trim() ||
        !contact.relation.trim() ||
        !/^\d{10}$/.test(contact.mobile.trim())
      )
        return "Complete the nominee's name, relationship and 10-digit mobile number";
    }
    const total = nominees.reduce((sum, entry) => sum + (Number(entry.percent) || 0), 0);
    if (total !== 100) return "Nominee shares must total 100%";
    return null;
  };

  // ----- Profile completion meter ----- //
  const completionChecks: Array<{ key: string; ok: boolean }> = [
    { key: "Photograph", ok: !!form.photo_url },
    { key: "Aadhaar verified / uploaded", ok: digilockerVerified || (!!form.aadhaar_image_url && !!form.aadhaar_back_image_url) },
    { key: "PAN upload", ok: !!form.pan_image_url },
    { key: "Signature", ok: !!form.signature_url },
    { key: "Full name", ok: !!form.full_name.trim() },
    { key: "Mobile", ok: /^\d{10}$/.test(form.mobile.trim()) },
    { key: "Aadhaar number", ok: digilockerVerified || /^\d{12}$/.test(form.aadhaar_number) },
    { key: "Date of birth", ok: !!form.date_of_birth },
    { key: "Gender", ok: !!form.gender },
    {
      key: "Blood group",
      ok: !!String(
        ((form.physical_health ?? {}) as Record<string, unknown>).blood_group ?? "",
      ).trim(),
    },

    { key: "Permanent address", ok: !!form.permanent_address1.trim() && !!form.permanent_pincode },
    {
      key: "District",
      ok:
        !!form.permanent_district.trim() &&
        (form.same_as_permanent || !!form.present_district.trim()),
    },
    {
      key: "UAN declaration",
      ok:
        ((form.compliance ?? {}) as Record<string, unknown>).has_uan === false ||
        /^1\d{11}$/.test(
          String(((form.compliance ?? {}) as Record<string, unknown>).uan ?? "").trim(),
        ),
    },
    {
      key: "Nominee",
      ok: getNomineeIssue() === null,
    },

    { key: "Bank account", ok: !!form.bank_account_number.trim() && !!form.bank_ifsc.trim() },
    {
      key: "PAN number",
      ok: /^[A-Z]{5}[0-9]{4}[A-Z]$/.test((form.pan_number || "").trim().toUpperCase()),
    },
    {
      key: "PAN verified",
      ok:
        panVerified ||
        (!verificationEnabled &&
          /^[A-Z]{5}[0-9]{4}[A-Z]$/.test((form.pan_number || "").trim().toUpperCase())),
    },
    { key: "Client assignment", ok: form.unit_ids.length > 0 },
    { key: "Designation", ok: !!(form.designation_id ?? editing?.designation_id) },
  ];
  const completionDone = completionChecks.filter((c) => c.ok).length;
  const completionTotal = completionChecks.length;
  const completionPct = Math.round((completionDone / completionTotal) * 100);
  const profileComplete = completionDone === completionTotal;

  const uploadsComplete =
    !!form.photo_url && !!form.aadhaar_image_url && !!form.aadhaar_back_image_url && !!form.signature_url && !!form.pan_image_url;

  // ----- Build payload helper ----- //
  const buildPayload = (status: string) => {
    const emergencyContact = form.contacts.find((c) => c.is_emergency) ?? null;
    // Strip form-only assignment fields. Per-unit designations are persisted in
    // candidate_units, never on candidates (there is no unit_designations column).
    const {
      unit_ids,
      unit_designations: _unitDesignations,
      candidate_code: _candidateCode,
      ...rest
    } = form;
    void _unitDesignations;
    void _candidateCode;
    const mirroredPrimary = unit_ids[0] ?? null;
    // Non-billable employees are billed against their home unit, not a client unit.
    const sitesUntouched = !!editing?.unit_id && (!!savedPostingsRef.current && savedPostingsRef.current === postingsKey(form.unit_ids, form.unit_designations ?? {}));
    const billingUnitId = sitesUntouched ? editing.unit_id : isEmployeeMode && homeUnitId ? homeUnitId : mirroredPrimary;
    const basePayload = form.same_as_permanent
      ? {
          ...rest,
          compliance: {
            ...(form.compliance ?? {}),
            ...(((form.compliance ?? {}) as Record<string, unknown>).has_uan === false
              ? {
                  uan: "",
                  uan_missing_since:
                    ((form.compliance ?? {}) as Record<string, unknown>).uan_missing_since ||
                    form.preferred_joining_date ||
                    form.application_date,
                }
              : { uan_missing_since: null }),
          },
          unit_id: billingUnitId,
          present_address1: form.permanent_address1,
          present_address2: form.permanent_address2,
          present_landmark: form.permanent_landmark,
          present_pincode: form.permanent_pincode,
          present_city: form.permanent_city,
          present_district: form.permanent_district,
          present_state: form.permanent_state,
          present_country: form.permanent_country,
          present_police_station: form.permanent_police_station,
        }
      : {
          ...rest,
          compliance: {
            ...(form.compliance ?? {}),
            ...(((form.compliance ?? {}) as Record<string, unknown>).has_uan === false
              ? {
                  uan: "",
                  uan_missing_since:
                    ((form.compliance ?? {}) as Record<string, unknown>).uan_missing_since ||
                    form.preferred_joining_date ||
                    form.application_date,
                }
              : { uan_missing_since: null }),
          },
          unit_id: billingUnitId,
        };
    return {
      ...basePayload,
      status,
      designation_id: form.designation_id ?? editing?.designation_id ?? null,
      // Persist the onboarding classification independently of unit mappings.
      // A non-billable employee may still receive operational unit scope later.
      non_billable: isEmployeeMode,
      // Never write a null role_key (NOT NULL in DB) — omit it when unset so the
      // insert can fall back and updates keep the existing role.
      ...((form.role_key ?? "").trim() ? { role_key: (form.role_key ?? "").trim() } : {}),
      emergency_contact_name: emergencyContact?.name ?? "",
      emergency_contact_relation: emergencyContact?.relation ?? "",
      emergency_contact_mobile: emergencyContact?.mobile ?? "",
    };
  };

  /** Replace the candidate's entries in candidate_units with the current form selection. */
  const syncCandidateUnits = async (candidateId: string) => {
    // Sites and posts untouched: leave the saved lines (duty hours, reliever marks) alone.
    if (savedPostingsRef.current && savedPostingsRef.current === postingsKey(form.unit_ids, form.unit_designations ?? {})) return;
    const removed = initialUnitIds.filter((id) => !form.unit_ids.includes(id));
    if (form.unit_ids.length === 0 && removed.length === 0) return;
    // First unit = primary (work orders go here). New others are reliever
    // postings: extra duty (ED) only, never a regular muster line.
    const lines = [...new Set(form.unit_ids)].map((unit_id, idx) => {
      // The contracted designation this person fills at that unit drives
      // attendance caps and salary — never the master designation.
      const designation_id = (form.unit_designations ?? {})[unit_id] ?? (idx === 0 ? (form.designation_id ?? null) : null);
      return { unit_id, designation_id, changed: designation_id !== (loadedPostsRef.current[unit_id] ?? null) };
    });
    // Only what changed is written, all together or not at all.
    const { error } = await supabase.rpc("save_employee_postings" as never, { _candidate: candidateId, _lines: lines, _removed: removed } as never);
    if (error) throw new Error(`The sites were not saved: ${error.message}`);
    loadedPostsRef.current = Object.fromEntries(lines.map((l) => [l.unit_id, l.designation_id]));
    savedPostingsRef.current = postingsKey(form.unit_ids, form.unit_designations ?? {});
    if (form.unit_ids.length === 0) return;

    // Auto-dispatch a posting order for the PRIMARY unit only (guards only).
    // Fires when the primary unit is newly assigned OR switched to another
    // unit — a change of primary posting always needs a fresh posting order.
    // Reliever units never trigger a work order.
    const primaryUnitId = form.unit_ids[0];
    const previousPrimaryUnitId = initialUnitIds[0] ?? null;
    if (primaryUnitId && primaryUnitId !== previousPrimaryUnitId) {
      void autoIssuePostingOrder({ candidateId, unitId: primaryUnitId }).then((r) => {
        if (r.sent) toast.success(`Posting order emailed to ${r.to}`);
        else if (!r.waiting && !/only issued to security guards/.test(r.reason))
          toast.warning(`Posting order not sent — ${r.reason}`);
      });
    }
  };

  const persist = async (status: string, successMsg: string, opts?: { fast?: boolean }) => {
    if (editing && ["approved", "active", "inactive"].includes(String(editing.status)) &&
        !wizardCanAction("employees", "edit", "edit")) {
      throw new Error("You do not have permission to edit employee details");
    }
    if (editing && (!postingsReadRef.current || (isEmployeeMode && !mappingsReadRef.current))) {
      throw new Error("This person's sites are still loading. Wait a moment and save again; if it stays like this, close the form and open it again.");
    }
    const nextEmployeeCode = String(form.employee_code ?? "").trim().toUpperCase();
    const savedEmployeeCode = String(codeOverride ?? editing?.employee_code ?? "").trim().toUpperCase();
    if (isEditingEmployeeProfile && editing && nextEmployeeCode !== savedEmployeeCode) {
      if (!nextEmployeeCode) throw new Error("Employee ID cannot be empty");
      const { error: codeError } = await supabase.rpc(
        "change_employee_code" as never,
        { _candidate_id: editing.id, _new_code: nextEmployeeCode } as never,
      );
      if (codeError) throw new Error(codeError.message);
      setCodeOverride(nextEmployeeCode);
    }
    const payload = buildPayload(status);
    if (isEditingEmployeeProfile && editing) {
      // The row update re-writes employee_code; keep it to the saved (validated) value.
      (payload as { employee_code?: string }).employee_code = nextEmployeeCode || savedEmployeeCode;
    }
    const normalizedAadhaar = String(
      (payload as { aadhaar_number?: unknown }).aadhaar_number ?? "",
    ).replace(/\D/g, "");
    if (editing && isTempCode(editing.employee_code) && wizardCanAction("employees", "create", "edit") && normalizedAadhaar.length === 12 && normalizedAadhaar !== String(editing.aadhaar_number ?? "").replace(/\D/g, "")) {
      // The full form often brings the first Aadhaar of a temporary person: they may have worked here before.
      const known = await checkPerson({ aadhaar: normalizedAadhaar, exclude: editing.id });
      if (known.verdict !== "new") {
        throw new Error(`${personCheckText(known).detail} Use that employee, and move this person's attendance with Change employee on the sheet.`);
      }
    }
    if (!editing && !createdIdRef.current && normalizedAadhaar.length === 12) {
      const existingCandidate = await findCandidateByAadhaar(normalizedAadhaar);
      if (existingCandidate) {
        setRehireMatch(existingCandidate as ExistingCandidateMatch);
        setRehireOpen(true);
        throw new Error(
          "This Aadhaar already exists. Please continue through the rehire approval process.",
        );
      }
    }
    const normalizedMobile = String((payload as { mobile?: unknown }).mobile ?? "").replace(
      /\D/g,
      "",
    );
    if (normalizedMobile) {
      const duplicateQuery = supabase
        .from("candidates" as never)
        .select("id,full_name,status,candidate_code,employee_code")
        .eq("mobile", normalizedMobile)
        .neq("status", "inactive")
        .limit(1);
      const ownId = editing?.id ?? createdIdRef.current;
      if (ownId) duplicateQuery.neq("id", ownId);
      const { data: duplicateMobileRows, error: duplicateMobileError } = await duplicateQuery;
      if (duplicateMobileError) throw duplicateMobileError;
      const duplicate = (
        duplicateMobileRows as unknown as Array<{
          id: string;
          full_name: string | null;
          status: string | null;
          candidate_code: string | null;
          employee_code: string | null;
        }> | null
      )?.[0];
      if (duplicate) {
        const recordCode = duplicate.employee_code || duplicate.candidate_code || "existing record";
        throw new Error(
          `Mobile ${normalizedMobile} is already linked to ${duplicate.full_name || recordCode} (${recordCode}, ${duplicate.status || "active"}). Open that profile or use a different mobile number.`,
        );
      }
    }
    let createdCandidateId: string | null = null;
    if (editing) {
      const wasRejected = editing.status === "rejected";
      const isResubmit = wasRejected && status === "pending";
      const patched = isResubmit
        ? { ...(payload as Record<string, unknown>), rejection_reason: "", rejected_at: null }
        : (payload as Record<string, unknown>);
      const { data: before, error: beforeError } = await supabase
        .from("candidates" as never)
        .select("*")
        .eq("id", editing.id)
        .single();
      if (beforeError) throw beforeError;
      // Only what was changed in this form is written: an exit, a document or a nightly update made meanwhile stays.
      const { patch, clashes } = changedFields((savedRowRef.current?.from === editing ? savedRowRef.current.row : editing) as unknown as Record<string, unknown>, patched, before as unknown as Record<string, unknown>);
      if (clashes.length) throw new Error(clashMessage(clashes));
      const { data: saved, error } = Object.keys(patch).length
        ? await supabase
            .from("candidates" as never)
            .update(patch as never)
            .eq("id", editing.id)
            .select("id,role_key")
            .single()
        : { data: before, error: null };
      if (error) throw error;
      savedRowRef.current = { from: editing, row: { ...(before as unknown as Record<string, unknown>), ...patch } };
      const requestedRole = (patch as { role_key?: unknown }).role_key;
      const savedRole = (saved as unknown as { role_key?: string } | null)?.role_key;
      if (typeof requestedRole === "string" && savedRole !== requestedRole) {
        throw new Error(`Role was not saved. Expected ${requestedRole}, but found ${savedRole ?? "none"}.`);
      }
      // Always sync: unit IDs may be unchanged while a per-unit designation changed.
      await syncCandidateUnits(editing.id);
      setInitialUnitIds([...form.unit_ids]);
      void logActivity({
        module: "Employees",
        action: isResubmit ? "resubmit" : "update",
        entityType: "candidate",
        entityId: editing.id,
        entityLabel: payload.full_name,
        before: (before as unknown as Record<string, unknown>) ?? null,
        after: { ...patch, unit_ids: form.unit_ids },
      });
      if (["active", "approved", "inactive"].includes(status)) {
        const { ensureFormViiForCandidate, ensureIdCardForCandidate } =
          await import("@/lib/company-documents");
        await Promise.all([
          ensureFormViiForCandidate(editing.id, { force: true }),
          ensureIdCardForCandidate(editing.id, { force: true }),
        ]).catch((e) => {
          console.error("Company documents not refreshed", e);
          toast.warning("Saved, but the ID card and Form VII could not be refreshed");
        });
      }
      // Approvers of the current step are notified by the database (New joiner approval chain).
    } else {
      const { data: authData } = await supabase.auth.getUser();
      const creatorId = authData.user?.id ?? null;
      // Auto-derive role_key from the contract_resource mapped to this designation
      // (used primarily by the non-billable "Add Employee" flow).
      let derivedRoleKey = (payload as { role_key?: string | null }).role_key ?? "";
      if (!derivedRoleKey && (payload as { designation_id?: string | null }).designation_id) {
        const { fetchDesignationRoleKey } = await import("@/lib/contract-structure");
        const roleFromContract = await fetchDesignationRoleKey((payload as { designation_id: string }).designation_id).catch(() => "");
        if (roleFromContract) derivedRoleKey = roleFromContract;
      }
      // role_key is NOT NULL in the database. Drafts are saved before the role is
      // picked, so fall back to "guard" — the user can still change it afterwards.
      const insertPayload = {
        ...(payload as Record<string, unknown>),
        created_by: creatorId,
        role_key: derivedRoleKey || "guard",
      };
      // A retry after a later step failed goes on with the person already saved.
      const { created_by: _creator, ...retryPayload } = insertPayload;
      void _creator;
      const table = supabase.from("candidates" as never);
      const { data, error } = await (createdIdRef.current
        ? table.update(retryPayload as never).eq("id", createdIdRef.current)
        : table.insert(insertPayload as never)
      ).select("id").single();
      if (error) throw error;

      const newId = (data as { id: string }).id;
      createdIdRef.current = newId;
      createdCandidateId = newId;
      await syncCandidateUnits(newId);
      setInitialUnitIds([...form.unit_ids]);
      void logActivity({
        module: "Employees",
        action: "create",
        entityType: "candidate",
        entityId: newId,
        entityLabel: payload.full_name,
        after: { ...(payload as unknown as Record<string, unknown>), unit_ids: form.unit_ids },
      });
      // Approvers of the first step are notified by the database (New joiner approval chain).
    }

    // Sync operational mappings → employee_scope_assignments (non-billable
    // employees only). Payroll home unit lives on candidates.unit_id and is
    // never written here — scope rows are operational access only.
    const cidForBranch = editing?.id ?? createdCandidateId;
    // Wage sheets belong to non-billable employees only; billable guards are
    // paid via contract resources, so never touch employee_wages for them.
    if (cidForBranch && mode === "employee") await syncEmployeeWages(cidForBranch);
    let mappingNote = "";
    if (isEmployeeMode && cidForBranch) {
      // Write only what changed: access nobody touched is never removed.
      const keyOf = (m: OperationalMapping) => `${m.scope_type}:${m.scope_id}`;
      const before = mappingsReadRef.current ?? [];
      const wanted = operationalMappings.filter((m) => m.scope_id && m.scope_id !== homeUnitId);
      const beforeKeys = new Set(before.map(keyOf));
      const wantedKeys = new Set(wanted.map(keyOf));
      const added = [...new Map(wanted.filter((m) => !beforeKeys.has(keyOf(m))).map((m) => [keyOf(m), m])).values()];
      if (added.length > 0) {
        const { error: esaErr } = await supabase.from("employee_scope_assignments" as never).insert(
          added.map((m) => ({
              candidate_id: cidForBranch,
              scope_type: m.scope_type,
              scope_id: m.scope_id,
              scope_label: m.scope_label,
            })) as never,
        );
        // Who may give this access is decided in the database; the person's own details are saved already.
        if (esaErr) mappingNote = /row-level security|permission/i.test(esaErr.message) ? "only an admin can change which clients this person works on" : esaErr.code === "23505" ? "this person already has one of these clients" : esaErr.message;
        else mappingsReadRef.current = [...before, ...added];
      }
      for (const type of ["unit", "customer"] as const) {
        const gone = before.filter((m) => m.scope_type === type && !wantedKeys.has(keyOf(m))).map((m) => m.scope_id);
        if (!gone.length) continue;
        const { data: cut, error: goneErr } = await supabase
          .from("employee_scope_assignments" as never)
          .delete()
          .eq("candidate_id", cidForBranch)
          .eq("scope_type", type)
          .in("scope_id", gone)
          .select("id");
        if (goneErr) mappingNote = goneErr.message;
        else if (!(cut as unknown[] | null)?.length) mappingNote = "only an admin can change which clients this person works on";
      }
      if (!mappingNote) mappingsReadRef.current = wanted;
    }

    toast.success(successMsg);
    if (mappingNote) toast.warning(`The work mapping was not saved: ${mappingNote}.`, { duration: 12_000 });
    const idForCache = editing?.id ?? createdCandidateId;
    if (idForCache) {
      const patch = { ...(payload as unknown as Record<string, unknown>), id: idForCache };
      for (const [key, inactive] of [[QK_WORKING, false], [QK_INACTIVE, true]] as const) {
        qc.setQueryData<CandidateListItem[]>(key, (old) => {
          const existing = old?.find((row) => row.id === idForCache);
          // Never insert an incomplete new profile; the background read supplies it.
          if (!existing) return old;
          // A new photo makes the old thumbnail stale (the database clears it too); drop it so
          // the list avatar is rebuilt from the new photo instead of showing the previous one.
          const photoChanged = "photo_url" in patch && patch.photo_url !== existing.photo_url;
          return patchEmployeeSlice(
            old,
            { ...existing, ...patch, ...(photoChanged ? { photo_thumb_url: null } : {}) } as CandidateListItem,
            inactive,
          );
        });
      }
    }
    // The save has succeeded; refresh both sources together without holding the form open.
    void qc.invalidateQueries({ queryKey: QK, refetchType: "active" });
    void qc.invalidateQueries({ queryKey: QK_CANDIDATE_UNITS, refetchType: "active" });
  };

  const saveDraft = async () => {
    setSavingDraft(true);
    setSaveError(null);
    try {
      // Drafts have no strict validation — let user save partial work.
      await persist(editing && editing.status !== "draft" ? form.status : "draft", "Draft saved", {
        fast: true,
      });
      if (draftStorageKey) {
        try {
          window.localStorage.removeItem(draftStorageKey);
        } catch {
          /* noop */
        }
      }
      dirtyRef.current = false;
      onOpenChange(false);
      void notifySaved({
        title: "Draft saved",
        description: "You can reopen this profile any time and continue where you left off.",
      });
    } catch (e) {
      const msg = getMutationErrorMessage(e, "Could not save draft");
      setSaveError({ title: "Draft not saved", detail: msg });
      toast.error(msg);
    } finally {
      setSavingDraft(false);
    }
  };

  /** Close guard shared with the header X and the Cancel button. */
  const requestClose = async () => {
    if (!dirtyRef.current) {
      onOpenChange(false);
      return;
    }
    const choice = await confirmDiscardChanges({ what: "profile", canSaveDraft: true });
    if (choice === "stay") return;
    if (choice === "draft") {
      await saveDraft();
      return;
    }
    dirtyRef.current = false;
    onOpenChange(false);
  };

  useEffect(() => {
    if (invalidField) setInvalidField(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const failValidation = (message: string, anchor?: string) => {
    setSaveError({ title: "Missing required information", detail: message });
    toast.error(message);
    setInvalidField(anchor ?? null);
    if (anchor) {
      window.setTimeout(() => {
        const el = document.getElementById(`fld-${anchor}`);
        if (!el) return;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        const focusable = el.querySelector<HTMLElement>("input, select, textarea, button");
        focusable?.focus({ preventScroll: true });
      }, 60);
    }
  };

  const submit = async () => {
    setSaveError(null);
    if (!isEditingEmployeeProfile || makeRegular) {
      if (!form.photo_url) return failValidation("Photograph is required");
      if (!digilockerVerified && (!form.aadhaar_image_url || !form.aadhaar_back_image_url))
        return failValidation(
          verificationEnabled
            ? "Verify the Aadhaar via DigiLocker, or upload an Aadhaar copy"
            : "Upload an Aadhaar copy",
        );
      if (aadhaarUnanswered) return failValidation("Verify the Aadhaar, or choose why it is not verified now", "aadhaar_number");
      if (!form.signature_url) return failValidation("Signature is required");
      if (!form.pan_image_url) return failValidation("PAN card upload is required");
      if (!form.full_name.trim())
        return failValidation("Full name is required (Basic Information)", "full_name");
      if (isEmployeeMode && !String(form.role_key ?? "").trim())
        return failValidation(
          "Role is required for non-billable employees — pick a role (e.g. Operations) in the Employment section",
          "role_key",
        );
      if (!/^\d{10}$/.test(form.mobile.trim()))
        return failValidation(
          "A valid 10-digit mobile number is required (Basic Information) — it is also the login ID",
          "mobile",
        );
      // Email is optional, but when supplied it must be well formed so posting
      // orders and company documents actually deliver.
      const emailValue = (form.email ?? "").trim();
      if (emailValue && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailValue))
        return failValidation(
          "Enter a valid email address, or leave it blank (Basic Information)",
          "email",
        );

      if (
        !String(((form.physical_health ?? {}) as Record<string, unknown>).blood_group ?? "").trim()
      )
        return failValidation(
          "Blood group is required (Physical & Health section) — it is printed on the employee ID card",
          "blood_group",
        );

      if (form.unit_ids.length === 0)
        return failValidation(
          isEmployeeMode
            ? "Pick a Radiant Guard Services unit at the top of this form (e.g. Corporate Office (Pune - HO))"
            : "At least one unit must be mapped before saving (Deployment section)",
        );
      if (!form.permanent_district.trim())
        return failValidation(
          "District is required in the permanent address",
          "permanent_district",
        );
      if (!form.same_as_permanent && !form.present_district.trim())
        return failValidation("District is required in the present address", "present_district");
      const complianceRecord = (form.compliance ?? {}) as Record<string, unknown>;
      const hasUan =
        complianceRecord.has_uan ?? (String(complianceRecord.uan ?? "").trim() ? true : undefined);
      const uanValue = String(complianceRecord.uan ?? "").trim();
      if (typeof hasUan !== "boolean")
        return failValidation("Select whether the candidate has a UAN (Compliance section)");
      if (hasUan && !/^1\d{11}$/.test(uanValue))
        return failValidation("UAN must be 12 digits and must start with 1");
      const nomineeIssue = getNomineeIssue();
      if (nomineeIssue) return failValidation(`Nominee: ${nomineeIssue}`);
      const emergencyContactIssue = getEmergencyContactIssue();
      if (emergencyContactIssue)
        return failValidation(`Emergency contact: ${emergencyContactIssue}`);
      const compliance = (form.compliance ?? {}) as Record<string, unknown>;
      const esicEnabled = compliance.esic_enabled !== false; // default true
      if (esicEnabled && !compliance.esic_branch_id) {
        return failValidation(
          "ESIC Branch is missing. Please map a branch from ESIC Branch Manager (Compliance section).",
        );
      }
      if (form.pan_number && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(form.pan_number.trim().toUpperCase()))
        return failValidation("PAN number format is invalid (e.g. ABCDE1234F)", "pan_number");
      if (form.bank_ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(form.bank_ifsc.trim().toUpperCase()))
        return failValidation("IFSC code format is invalid (e.g. SBIN0001234)", "bank_ifsc");
      if (form.bank_account_number && !/^\d{6,18}$/.test(form.bank_account_number.trim()))
        return failValidation("Bank account number must be 6–18 digits", "bank_account_number");
    }
    setSubmitting(true);
    const savingSince = new Date(Date.now() - 60_000).toISOString();
    try {
      // Creating / re-submitting moves to "pending" so the admin can approve.
      // For employees, preserve the chosen status (active/inactive). New/candidate edits go to pending.
      const nextStatus = isEditingEmployeeProfile
        ? form.status === "inactive"
          ? "inactive"
          : "active"
        : "pending";
      const successMsg = editing
        ? isEditingEmployeeProfile
          ? "Employee updated"
          : "Candidate updated"
        : "Candidate submitted for approval";
      await persist(nextStatus, successMsg);
      if (makeRegular && editing) {
        await requestMakeRegular(editing.id);
        toast.success(`${form.full_name || "This person"} sent for approval. Their attendance stays as it is.`);
      }
      if (editing && isTempCode(editing.employee_code)) void qc.invalidateQueries({ queryKey: TEMPORARY_QK });
      if (draftStorageKey) {
        try {
          window.localStorage.removeItem(draftStorageKey);
        } catch {
          /* noop */
        }
      }
      dirtyRef.current = false;
      onOpenChange(false);
      // Bank, name, mobile and similar changes wait for approval: say so instead of "saved".
      const { data: waiting } = isEditingEmployeeProfile && editing
        ? await supabase.from("approval_requests" as never).select("id").eq("entity_id", editing.id)
            .eq("workflow_key", "employee_sensitive_change").eq("status", "pending").gte("updated_at", savingSince).limit(1)
        : { data: null };
      const needsApproval = ((waiting ?? []) as unknown[]).length > 0;
      void notifySaved({
        title: needsApproval ? "Saved — part of it waits for approval" : editing ? "Changes saved" : "Sent for approval",
        description: needsApproval
          ? `Bank, identity or contact changes of ${form.full_name || "this person"} apply only after approval. Until then the old details stay.`
          : editing
          ? `${form.full_name || "This profile"} has been updated.`
          : `${form.full_name || "The profile"} is now waiting for approval.`,
      });
    } catch (e) {
      const msg = getMutationErrorMessage(e, "Save failed");
      setSaveError({ title: "Could not save candidate", detail: msg });
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const wizardScrollRef = useRef<HTMLDivElement>(null);
  const wizardBodyRef = useRef<HTMLDivElement>(null);

  // ---------- Stepped, mobile-first wizard ----------
  const { isFieldOfficer: wizardIsFieldOfficer } = useCurrentUserRole();
  // Super Admin may jump freely between steps, even with earlier steps incomplete.
  const { isSuperAdmin: wizardIsSuperAdmin, roleKey: wizardRoleKey, canAction: wizardCanAction } = useCurrentPermissions();
  const wizardCanWages = wizardCanAction("employees", "wages", "view");
  const wizardIsHrHead = useIsHrHead();
  const canSkipSteps = wizardIsSuperAdmin || wizardRoleKey === "super_admin" || wizardIsHrHead;
  const steps = useMemo(
    () => [
      { key: "aadhaar", label: "Aadhaar", caption: "Identity" },
      { key: "pan", label: "PAN", caption: "Identity" },
      { key: "basic", label: "Personal", caption: "Details" },
      { key: "address", label: "Address", caption: "Addresses" },
      { key: "bank", label: "Bank", caption: "Account" },
      { key: "contacts", label: "Contacts", caption: "Family" },
      { key: "assignment", label: "Posting", caption: "Work" },
      { key: "records", label: "Records", caption: "Checks" },
      // Wage sheets exist only for non-billable staff. Billable guards are
      // paid from the client contract's resources, so this step stays hidden
      // for them — exactly like the older form.
      ...(mode === "employee" && !wizardIsFieldOfficer && wizardCanWages
        ? [{ key: "wages", label: "Wages", caption: "Pay" }]
        : []),
      { key: "uploads", label: "Documents", caption: "Files" },
      { key: "review", label: "Review", caption: "Submit" },
    ],
    [mode, wizardIsFieldOfficer, wizardCanWages],
  );
  const [stepKey, setStepKey] = useState("aadhaar");
  const stepIndex = Math.max(
    0,
    steps.findIndex((s) => s.key === stepKey),
  );
  const currentStep = steps[stepIndex] ?? steps[0];
  const at = (key: string) => stepKey === key;
  const isLastStep = stepIndex === steps.length - 1;

  const resumedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      resumedForRef.current = null;
      return;
    }
    if (!editing) {
      if (resumedForRef.current !== "new") {
        resumedForRef.current = "new";
        setStepKey("aadhaar");
      }
      return;
    }
    // Resume an existing record where the person stopped: the first step whose
    // own required fields are still missing. Waits until the record's data has
    // actually loaded into the form, so the jump reflects saved values.
    if (resumedForRef.current === editing.id) return;
    const loaded = (form as { id?: string }).id === editing.id;
    if (!loaded) return;
    resumedForRef.current = editing.id;
    const resume = steps.find((s) => validatedSteps.has(s.key) && validateStep(s.key) !== null);
    setStepKey(resume?.key ?? "aadhaar");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id, form]);

  const goToStep = (key: string) => {
    setStepKey(key);
    window.setTimeout(() => {
      wizardScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      wizardBodyRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }, 10);
  };
  // Verification is on but not done: the reason goes to the pending documents (`employee_recheck_aadhaar`).
  const aadhaarUnanswered = verificationEnabled && !digilockerVerified && !editing?.employee_code
    && !String((form.other_info?.aadhaar_unverified as { reason?: string } | undefined)?.reason ?? "").trim();
  const validateStep = (key: string): string | null => {
    if (key === "aadhaar" && (form.aadhaar_number ?? "").replace(/\D/g, "").length !== 12)
      return "Enter the 12-digit Aadhaar number to continue";
    if (key === "aadhaar" && aadhaarUnanswered) return "Verify the Aadhaar, or choose why it is not verified now";
    if (key === "pan") {
      const pan = (form.pan_number ?? "").trim().toUpperCase();
      if (!pan) return "Enter the PAN number to continue";
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return "PAN must look like ABCDE1234F";
    }
    if (key === "basic") {
      if (!form.full_name.trim()) return "Full name is required";
      if (!/^\d{10}$/.test((form.mobile ?? "").trim()))
        return "A valid 10-digit mobile number is required";
    }
    if (key === "address" && !form.permanent_district.trim())
      return "District is required in the permanent address";
    if (key === "bank") {
      const acc = (form.bank_account_number ?? "").trim();
      const ifsc = (form.bank_ifsc ?? "").trim().toUpperCase();
      if (!acc) return "Bank account number is required";
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) return "A valid IFSC code is required";
    }
    if (key === "contacts") return getNomineeIssue() ?? getEmergencyContactIssue();
    if (key === "assignment" && form.unit_ids.length === 0 && !form.unit_id)
      return "Select the posting unit to continue";
    if (key === "records") {
      const c = (form.compliance ?? {}) as Record<string, unknown>;
      const hasUan = c.has_uan ?? (String(c.uan ?? "").trim() ? true : undefined);
      const uan = String(c.uan ?? "").trim();
      if (typeof hasUan !== "boolean") return "Select whether the candidate has a UAN";
      if (hasUan && !/^1\d{11}$/.test(uan)) return "Enter a valid 12-digit UAN starting with 1";
      const blood = String(
        ((form.physical_health ?? {}) as Record<string, unknown>).blood_group ?? "",
      ).trim();
      if (!blood) return "Select the blood group";
      const esicOn = (c.esic_enabled ?? true) as boolean;
      if (esicOn) {
        if (!String(c.esic_branch_id ?? "").trim()) return "Select the ESIC branch";
        const family = Array.isArray(c.esic_family)
          ? (c.esic_family as Array<Record<string, unknown>>)
          : [];
        if (family.some((m) => !m?.aadhaar_front_url || !m?.aadhaar_back_url))
          return "Upload both Aadhaar sides for every ESIC family member";
      }
      return null;
    }
    if (key === "wages") {
      if (wageUnitIds.length === 0) return "Assign a unit before setting wages";
      const pending = wageUnitIds.find((uid) => !wagesByUnit[uid]?.components?.length);
      if (pending) return "Add the wage sheet for every mapped unit";
      return null;
    }
    if (key === "uploads") {
      if (!form.photo_url) return "Upload the photograph";
      if (!form.aadhaar_image_url) return "Upload the Aadhaar card (front)";
      if (!form.aadhaar_back_image_url) return "Upload the Aadhaar card (back)";
      if (!form.pan_image_url) return "Upload the PAN card";
      if (!form.signature_url) return "Upload the signature";
      return null;
    }
    return null;
  };
  // A step counts as done only when its own required fields actually pass.
  const validatedSteps = new Set([
    "aadhaar",
    "pan",
    "basic",
    "address",
    "bank",
    "contacts",
    "assignment",
    "records",
    "wages",
    "uploads",
  ]);
  const isStepComplete = (key: string) => validatedSteps.has(key) && validateStep(key) === null;
  const firstBlockingStep = (
    targetIndex: number,
  ): { key: string; label: string; problem: string } | null => {
    for (let i = 0; i < targetIndex; i += 1) {
      const s = steps[i];
      if (!s) continue;
      const problem = validateStep(s.key);
      if (problem) return { key: s.key, label: s.label, problem };
    }
    return null;
  };
  // Everyone moves freely between steps; an incomplete step only shows a notice.
  // Required fields are still checked when the form is finally saved.
  const warnIfIncomplete = (key: string) => {
    const s = steps.find((x) => x.key === key);
    const problem = validateStep(key);
    if (s && problem) toast.warning(`${s.label} — still to fill: ${problem}`);
  };
  const goNext = () => {
    warnIfIncomplete(stepKey);
    const next = steps[stepIndex + 1];
    if (next) goToStep(next.key);
  };
  const goBack = () => {
    const prev = steps[stepIndex - 1];
    if (prev) goToStep(prev.key);
  };
  const requestStep = (key: string) => {
    const targetIndex = steps.findIndex((s) => s.key === key);
    if (targetIndex > stepIndex) {
      const blocking = firstBlockingStep(targetIndex);
      if (blocking) toast.warning(`${blocking.label} — still to fill: ${blocking.problem}`);
    }
    goToStep(key);
  };

  // Keeps typed work safe between steps / accidental closes (new entries only).
  const draftStorageKey = !editing ? `rg-wizard-draft-${mode}` : null;
  const [pendingDraft, setPendingDraft] = useState<CandidateForm | null>(null);
  useEffect(() => {
    if (!open || !draftStorageKey) {
      setPendingDraft(null);
      return;
    }
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { savedAt?: number; form?: CandidateForm };
      if (!parsed?.form) return;
      if (parsed.savedAt && Date.now() - parsed.savedAt > 86_400_000) {
        window.localStorage.removeItem(draftStorageKey);
        return;
      }
      if (!parsed.form.full_name && !parsed.form.aadhaar_number && !parsed.form.mobile) return;
      // The person was just checked: another person's half-filled form must not come back over them.
      if (prefill?.aadhaar && parsed.form.aadhaar_number?.replace(/\D/g, "") !== prefill.aadhaar) return;
      if (prefill?.mobile && !prefill.aadhaar && parsed.form.mobile !== prefill.mobile) return;
      setPendingDraft(parsed.form);
    } catch {
      /* noop */
    }
  }, [open, draftStorageKey]);
  useEffect(() => {
    if (!open || !draftStorageKey) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(draftStorageKey, JSON.stringify({ savedAt: Date.now(), form }));
      } catch {
        /* noop */
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [open, draftStorageKey, form]);
  useEffect(() => {
    if (!open) return;
    const scrollToTop = () => {
      wizardScrollRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
      wizardBodyRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
      try {
        window.scrollTo({ top: 0, behavior: "auto" });
      } catch {
        /* noop */
      }
    };
    scrollToTop();
    const t1 = window.setTimeout(scrollToTop, 50);
    const t2 = window.setTimeout(scrollToTop, 200);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [open]);

  return (
    <InvalidFieldContext.Provider value={invalidField}>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (o) onOpenChange(true);
          else void requestClose();
        }}
      >
        <DialogContent
          ref={wizardScrollRef}
          className="candidate-wizard-page z-[100] flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-card p-0 sm:h-[86dvh] sm:max-h-[900px] sm:w-[94vw] sm:max-w-6xl sm:rounded-xl sm:border sm:border-border/60 sm:shadow-xl"
        >
          <DialogHeader className="shrink-0 border-b border-border/60 bg-card px-3 pb-2 pt-[max(0.625rem,var(--safe-top))] pr-14 sm:px-6 sm:py-4 sm:pr-16 lg:hidden">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent sm:h-10 sm:w-10 sm:rounded-xl">
                  <UserPlus className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="truncate text-base font-semibold sm:text-lg">
                    {editing ? "Edit Candidate" : "Add Candidate"}
                  </DialogTitle>
                  <DialogDescription className="sr-only">
                    {currentStep.label} · {currentStep.caption}
                  </DialogDescription>
                </div>
              </div>
            </div>
            {isEmployeeMode && (
              <div className="mt-3 hidden space-y-2 sm:block">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="border-0 bg-amber-500/15 text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    Non-billable
                  </Badge>
                  <Badge
                    variant="outline"
                    className="border-border/70 bg-card text-[11px] font-medium"
                  >
                    Payroll home unit ·{" "}
                    {nonBillableUnits.find((u) => u.id === homeUnitId)?.name ??
                      "Corporate Office (Pune - HO)"}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">Pay unit: Radiant Pune</p>
              </div>
            )}

            {editing &&
              (editing.status === "approved" ||
                editing.status === "active" ||
                editing.status === "inactive") && (
                <div className="mt-3 hidden flex-wrap items-center gap-2 sm:flex">
                  <StatusBadge status={form.status || editing.status} />
                  {(codeOverride ?? (editing as { employee_code?: string }).employee_code) && (
                    <Badge className="border-0 bg-primary/10 font-mono text-[11px] font-semibold text-primary">
                      {codeOverride ?? (editing as { employee_code?: string }).employee_code}
                    </Badge>
                  )}
                  {(() => {
                    const unitId = form.unit_id || editing.unit_id;
                    const unit = unitId ? units.find((u) => u.id === unitId) : null;
                    return unit ? (
                      <Badge
                        variant="outline"
                        className="border-border/70 bg-card text-[11px] font-medium"
                      >
                        Unit · {unit.name}
                      </Badge>
                    ) : null;
                  })()}
                  {(() => {
                    const desigId = form.designation_id || editing.designation_id;
                    const desig = desigId ? designations.find((d) => d.id === desigId) : null;
                    const bUnitId = form.unit_id || editing.unit_id;
                    const bUnit = bUnitId ? units.find((u) => u.id === bUnitId) : null;
                    const billable = !!bUnit && bUnit.is_billable !== false;
                    return desig ? (
                      <Badge
                        variant="outline"
                        className="border-border/70 bg-card text-[11px] font-medium"
                      >
                        {desig.name}
                        <span
                          className={cn(
                            "ml-2 rounded-sm px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide",
                            billable
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-slate-500/15 text-slate-600 dark:text-slate-300",
                          )}
                        >
                          {billable ? "Billable" : "Non-billable"}
                        </span>
                      </Badge>
                    ) : null;
                  })()}
                  {form.mobile && (
                    <Badge
                      variant="outline"
                      className="border-border/70 bg-card text-[11px] font-medium"
                    >
                      {form.mobile}
                    </Badge>
                  )}
                  {(() => {
                    const eAny = editing as unknown as {
                      offboarding_reason_id?: string | null;
                      offboarded_at?: string | null;
                      no_hire?: boolean;
                    };
                    if (eAny.no_hire) {
                      return (
                        <Badge
                          variant="outline"
                          className="border-rose-300/60 bg-rose-500/10 text-[11px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300"
                        >
                          Do not re-hire
                        </Badge>
                      );
                    }
                    return null;
                  })()}
                  {(() => {
                    const eAny = editing as unknown as {
                      offboarding_reason_id?: string | null;
                      offboarded_at?: string | null;
                    };
                    if (!eAny.offboarding_reason_id) return null;
                    const r = offboardReasons.find((x) => x.id === eAny.offboarding_reason_id);
                    const date = eAny.offboarded_at
                      ? new Date(eAny.offboarded_at).toLocaleDateString()
                      : null;
                    return (
                      <Badge
                        variant="outline"
                        className="border-rose-300/60 bg-rose-500/10 text-[11px] font-medium text-rose-700 dark:text-rose-300"
                      >
                        Offboarded · {r?.name || "Reason"}
                        {date ? ` · ${date}` : ""}
                      </Badge>
                    );
                  })()}
                </div>
              )}
          </DialogHeader>

          {/* Compact mobile progress */}
          <div className="mobile-glass-bar shrink-0 border-b border-border/60 bg-card/85 px-3 py-2 sm:px-6 sm:py-3 lg:hidden">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-medium text-accent">
                  Step {stepIndex + 1} of {steps.length}
                </p>
                <p className="truncate text-sm font-medium">{currentStep.label}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {(codeOverride || editing?.employee_code || editing?.candidate_code) && (
                  <Badge className="border-0 bg-primary/10 font-mono text-[11px] font-semibold text-primary">
                    {codeOverride || editing?.employee_code || editing?.candidate_code}
                  </Badge>
                )}
              </div>
            </div>
            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${completionPct}%` }}
              />
            </div>
            <div className="-mx-1 mt-2 flex snap-x gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {steps.map((s, i) => {
                const done = isStepComplete(s.key);
                return (
                  <Button
                    key={s.key}
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => requestStep(s.key)}
                    className={cn(
                      "h-8 shrink-0 snap-start gap-1 rounded-full border px-2.5 text-[11px] font-medium shadow-none transition-colors",
                      i === stepIndex
                        ? "border-accent bg-accent text-accent-foreground hover:bg-accent/90 hover:text-accent-foreground"
                        : done
                          ? "border-accent/35 bg-accent/10 text-accent hover:bg-accent/15 hover:text-accent"
                          : i < stepIndex
                            ? "border-destructive/40 bg-destructive/10 text-destructive"
                            : "border-border/70 bg-background text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-semibold",
                        i === stepIndex
                          ? "bg-accent-foreground/20"
                          : done
                            ? "bg-accent/15"
                            : "bg-secondary",
                      )}
                    >
                      {done ? <Check className="h-3 w-3" /> : i + 1}
                    </span>
                    {s.label}
                  </Button>
                );
              })}
            </div>
            {pendingDraft && (
              <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2">
                <span className="truncate text-xs text-muted-foreground">Draft available</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 text-[11px]"
                  onClick={() => {
                    setForm(pendingDraft);
                    setPendingDraft(null);
                    toast.success("Unsaved entry restored");
                  }}
                >
                  Restore
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-[11px]"
                  onClick={() => {
                    if (draftStorageKey) {
                      try {
                        window.localStorage.removeItem(draftStorageKey);
                      } catch {
                        /* noop */
                      }
                    }
                    setPendingDraft(null);
                  }}
                >
                  Discard
                </Button>
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]">
            <aside className="hidden min-h-0 flex-col overflow-hidden border-r border-border/60 bg-card px-4 py-4 lg:flex">
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="mb-6 shrink-0">
                  <p className="text-xs font-semibold text-muted-foreground">Candidate</p>
                  <h2 className="mt-1 text-xl font-semibold text-foreground">
                    {editing ? "Edit profile" : "New profile"}
                  </h2>
                  {(codeOverride || editing?.employee_code || editing?.candidate_code) && (
                    <div className="mt-2 flex items-center gap-2">
                      <p className="font-mono text-xs text-muted-foreground">
                        {codeOverride || editing?.employee_code || editing?.candidate_code}
                      </p>
                    </div>
                  )}
                </div>
                <nav
                  aria-label="Candidate form steps"
                  className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pb-2 pr-1"
                >
                  {steps.map((s, i) => {
                    const done = isStepComplete(s.key);
                    const active = i === stepIndex;
                    return (
                      <Button
                        key={s.key}
                        type="button"
                        variant="ghost"
                        onClick={() => requestStep(s.key)}
                        aria-current={active ? "step" : undefined}
                        className={cn(
                          "h-10 w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left shadow-none",
                          active &&
                            "bg-accent/10 text-accent ring-1 ring-accent/20 hover:bg-accent/10 hover:text-accent",
                          !active &&
                            done &&
                            "bg-accent/5 text-accent hover:bg-accent/10 hover:text-accent",
                          !active &&
                            !done &&
                            i < stepIndex &&
                            "text-destructive hover:bg-destructive/5 hover:text-destructive",
                          !active &&
                            !done &&
                            i >= stepIndex &&
                            "text-muted-foreground hover:bg-background/70 hover:text-foreground",
                        )}
                      >
                        <span
                          className={cn(
                            "grid h-8 w-8 shrink-0 place-items-center rounded-full border text-xs font-semibold",
                            active &&
                              "border-accent bg-accent text-accent-foreground ring-4 ring-accent/10",
                            !active && done && "border-accent/40 bg-accent/15 text-accent",
                            !active && !done && "border-border bg-card",
                          )}
                        >
                          {done ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            String(i + 1).padStart(2, "0")
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{s.label}</span>
                          {active && (
                            <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">
                              {s.caption}
                            </span>
                          )}
                        </span>
                      </Button>
                    );
                  })}
                </nav>
              </div>
              <div className="relative z-10 mt-6 shrink-0 rounded-xl border border-accent/20 bg-card p-4 shadow-sm">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-muted-foreground">Completion</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {completionPct}%
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-500"
                    style={{ width: `${completionPct}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {completionDone} of {completionTotal} required fields
                </p>
              </div>
            </aside>

            <div
              ref={wizardBodyRef}
              data-candidate-form-scroll
              className="h-full min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-card px-3 py-3 sm:px-6 sm:py-5"
            >
              <div className="mx-auto mb-4 hidden max-w-4xl lg:block">
                <p className="text-xs font-medium text-accent">
                  Step {stepIndex + 1} of {steps.length}
                </p>
                <h3 className="mt-1 text-2xl font-semibold text-foreground">{currentStep.label}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{currentStep.caption}</p>
              </div>
              {editing?.status === "rejected" && (
                <div
                  role="alert"
                  className="mx-auto mb-4 flex max-w-4xl items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-semibold">Sent back for changes</p>
                    <p className="whitespace-pre-wrap break-words">
                      {editing.rejection_reason?.trim() || "No reason was recorded."}
                    </p>
                    <p className="mt-1 text-xs text-destructive/80">
                      Fix the details, then press “Submit again for approval” on the last step (it goes back to the approvers).
                    </p>
                  </div>
                </div>
              )}
              {/* ----- Full form (single page) ----- */}
              {true && (
                <div className="mx-auto max-w-4xl space-y-4 sm:space-y-6">
                  {/* Identity first — Aadhaar & PAN drive the rest of the profile */}
                  {(at("aadhaar") || at("pan")) && (
                    <Section title={at("aadhaar") ? "Aadhaar" : "PAN"}>
                      <p className="mb-3 text-[11px] text-muted-foreground">
                        {at("aadhaar")
                          ? "Enter 12 digits. Verified details fill automatically."
                          : "Enter the PAN number."}
                      </p>
                      <div className="grid grid-cols-1 gap-4">
                        {at("aadhaar") && (
                          <Field label="Aadhaar Number" required>
                            {/* A saved Aadhaar stays masked until "Change" (eye reveals, logged). */}
                            <SensitiveInput
                              field="aadhaar_number"
                              subject={editing?.id ? { kind: "employee", id: editing.id, name: editing.full_name } : undefined}
                              inputProps={{ format: "aadhaar", onBlur: () => void checkAadhaarForRehire(form.aadhaar_number) }}
                              value={form.aadhaar_number}
                              onChange={(raw) => {
                                const clean = raw.replace(/\D/g, "").slice(0, 12);
                                const savedVerifiedAadhaar = String(
                                  form.other_info?.digilocker_verified_aadhaar ?? "",
                                ).replace(/\D/g, "");
                                set("aadhaar_number", clean);
                                if (digilockerVerified && clean !== savedVerifiedAadhaar) {
                                  setDigilockerVerified(false);
                                  set("other_info", {
                                    ...(form.other_info ?? {}),
                                    digilocker_verified: false,
                                    digilocker_verified_aadhaar: "",
                                  });
                                }
                                if (clean.length < 12) {
                                  lastAadhaarLookupRef.current = "";
                                  setRehireMatch(null);
                                  setRehireOpen(false);
                                } else {
                                  void checkAadhaarForRehire(clean);
                                }
                              }}
                            />
                            {aadhaarChecking && (
                              <div className="mt-1 text-[11px] text-muted-foreground">
                                Checking existing records…
                              </div>
                            )}
                            {verificationEnabled && (
                              <DigilockerVerify
                                aadhaar={form.aadhaar_number}
                                mobile={form.mobile}
                                verified={digilockerVerified}
                                onVerified={(profile) => {
                                  const keep = (next: string, current: string) =>
                                    next ? next : current;
                                  setForm((f) => ({
                                    ...f,
                                    full_name: keep(profile.full_name, f.full_name),
                                    date_of_birth: profile.date_of_birth || f.date_of_birth,
                                    gender: keep(profile.gender, f.gender),
                                    aadhaar_number: /^\d{12}$/.test(profile.aadhaar_number ?? "")
                                      ? profile.aadhaar_number
                                      : f.aadhaar_number,
                                    permanent_address1: keep(
                                      profile.address_line1,
                                      f.permanent_address1,
                                    ),
                                    permanent_address2: keep(
                                      profile.address_line2,
                                      f.permanent_address2,
                                    ),
                                    permanent_landmark: keep(
                                      profile.landmark,
                                      f.permanent_landmark,
                                    ),
                                    permanent_city: keep(profile.city, f.permanent_city),
                                    permanent_district: keep(
                                      profile.district,
                                      f.permanent_district,
                                    ),
                                    permanent_state: keep(profile.state, f.permanent_state),
                                    permanent_pincode: keep(profile.pincode, f.permanent_pincode),
                                    permanent_country: keep(profile.country, f.permanent_country),
                                    other_info: {
                                      ...(f.other_info ?? {}),
                                      aadhaar_unverified: undefined,
                                      digilocker_verified: true,
                                      digilocker_verified_aadhaar: /^\d{12}$/.test(
                                        profile.aadhaar_number ?? "",
                                      )
                                        ? profile.aadhaar_number
                                        : f.aadhaar_number,
                                      digilocker_verified_at: new Date().toISOString(),
                                    },
                                  }));
                                  setDigilockerVerified(true);
                                }}
                              />
                            )}
                            {verificationEnabled && !digilockerVerified && form.aadhaar_number.replace(/\D/g, "").length === 12 && (
                              <div className="mt-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3">
                                <ReasonChoice label="Cannot verify now? Choose why and continue" choices={AADHAAR_SKIP_REASONS}
                                  value={String((form.other_info?.aadhaar_unverified as { reason?: string } | undefined)?.reason ?? "")}
                                  onChange={(reason) => set("other_info", { ...(form.other_info ?? {}), aadhaar_unverified: reason ? { reason } : undefined })} />
                                <p className="mt-2 text-xs text-muted-foreground">It stays in pending documents until the Aadhaar is verified.</p>
                              </div>
                            )}

                            <RehireRequestDialog
                              open={rehireOpen}
                              match={rehireMatch}
                              onOpenChange={(nextOpen) => {
                                if (!nextOpen) lastAadhaarLookupRef.current = "";
                                setRehireOpen(nextOpen);
                              }}
                              onSubmitted={() => onOpenChange(false)}
                            />
                          </Field>
                        )}
                        {at("pan") && (
                          <Field label="PAN Number" required anchor="pan_number">
                            <SensitiveInput
                              field="pan_number"
                              subject={editing?.id ? { kind: "employee", id: editing.id, name: editing.full_name } : undefined}
                              inputProps={{ format: "pan" }}
                              value={form.pan_number}
                              onChange={(raw) => {
                                const next = raw.toUpperCase();
                                set("pan_number", next);
                                const savedPan = String(
                                  form.other_info?.pan_verified_number ?? "",
                                ).toUpperCase();
                                if (panVerified && next.replace(/[^A-Z0-9]/g, "") !== savedPan) {
                                  setPanVerified(false);
                                  set("other_info", {
                                    ...(form.other_info ?? {}),
                                    pan_verified: false,
                                    pan_verified_number: "",
                                  });
                                }
                              }}
                            />
                            {verificationEnabled && (
                              <PanVerify
                                pan={form.pan_number}
                                aadhaar={form.aadhaar_number}
                                name={form.full_name}
                                verified={panVerified}
                                onVerified={(result) => {
                                  const keep = (next: string, current: string) =>
                                    next ? next : current;
                                  setForm((f) => ({
                                    ...f,
                                    pan_number: result.pan_number || f.pan_number,
                                    full_name: keep(f.full_name, result.full_name),
                                    date_of_birth: f.date_of_birth || result.date_of_birth,
                                    gender: keep(f.gender, result.gender),
                                    email: keep(f.email, result.email),
                                    other_info: {
                                      ...(f.other_info ?? {}),
                                      pan_verified: true,
                                      pan_verified_number: result.pan_number,
                                      pan_verified_at: new Date().toISOString(),
                                      pan_status: result.pan_status,
                                      pan_type: result.pan_type,
                                      pan_name: result.full_name,
                                      pan_first_name: result.first_name,
                                      pan_middle_name: result.middle_name,
                                      pan_last_name: result.last_name,
                                      father_name:
                                        result.father_name ||
                                        (f.other_info ?? {}).father_name ||
                                        "",
                                      pan_email: result.email,
                                      pan_mobile: result.mobile,
                                      pan_aadhaar_linked: result.aadhaar_linked,
                                      pan_masked_aadhaar: result.masked_aadhaar,
                                      pan_address: {
                                        address_line1: result.address_line1,
                                        address_line2: result.address_line2,
                                        city: result.city,
                                        district: result.district,
                                        state: result.state,
                                        pincode: result.pincode,
                                        country: result.country,
                                      },
                                    },
                                  }));
                                  setPanVerified(true);
                                }}
                              />
                            )}
                          </Field>
                        )}
                      </div>
                    </Section>
                  )}

                  {(unitsLoading || unitsError || designationsLoading || designationsError) && (
                    <div className="rounded-lg border border-border bg-secondary/30 px-4 py-3 text-sm text-muted-foreground">
                      {unitsLoading || designationsLoading
                        ? "Loading units and designations…"
                        : unitsError ||
                          designationsError ||
                          "Reference data is unavailable right now."}
                    </div>
                  )}

                  {at("basic") && (
                    <Section title="Personal details">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {isEditingEmployeeProfile && (
                          <Field label="Employee ID" anchor="employee_code">
                            <Input
                              value={form.employee_code ?? ""}
                              maxLength={20}
                              className="font-mono uppercase"
                              readOnly={!wizardCanAction("employees", "employee_id", "edit")}
                              title={
                                wizardCanAction("employees", "employee_id", "edit")
                                  ? "Must be unique; saved with the form"
                                  : "You do not have permission to change Employee IDs"
                              }
                              onChange={(e) =>
                                set("employee_code", e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""))
                              }
                            />
                          </Field>
                        )}
                        <Field label="Full Name" required anchor="full_name">
                          <Input
                            value={form.full_name}
                            onChange={(e) => set("full_name", e.target.value)}
                          />
                        </Field>
                        <Field label="Mobile" required anchor="mobile">
                          <Input
                            value={form.mobile}
                            inputMode="numeric"
                            placeholder="10-digit mobile"
                            className="font-mono"
                            onChange={(e) =>
                              set("mobile", e.target.value.replace(/\D/g, "").slice(0, 10))
                            }
                          />
                        </Field>
                        <Field label="Alternate Mobile">
                          <Input
                            value={form.alt_mobile}
                            inputMode="numeric"
                            placeholder="Optional"
                            className="font-mono"
                            onChange={(e) =>
                              set("alt_mobile", e.target.value.replace(/\D/g, "").slice(0, 10))
                            }
                          />
                        </Field>
                        <Field label="Personal Phone Number">
                          <Input
                            value={form.personal_mobile ?? ""}
                            inputMode="numeric"
                            placeholder="Optional"
                            className="font-mono"
                            onChange={(e) =>
                              set("personal_mobile", e.target.value.replace(/\D/g, "").slice(0, 10))
                            }
                          />
                        </Field>
                        <Field label="Email" anchor="email">
                          <Input
                            type="email"
                            value={form.email}
                            inputMode="email"
                            placeholder="Optional"
                            onChange={(e) => set("email", e.target.value.trim())}
                          />
                        </Field>

                        <Field label="Date of Birth" required>
                          <Popover>
                            <PopoverTrigger asChild>
                              <Button
                                type="button"
                                variant="outline"
                                className={cn(
                                  "w-full justify-start text-left font-normal",
                                  !form.date_of_birth && "text-muted-foreground",
                                )}
                              >
                                <CalendarIcon className="mr-2 h-4 w-4" />
                                {form.date_of_birth
                                  ? formatDateFns(parseISO(form.date_of_birth), "dd MMM yyyy")
                                  : "Pick a date"}
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-0 z-[210]" align="start">
                              <Calendar
                                mode="single"
                                captionLayout="dropdown"
                                selected={
                                  form.date_of_birth ? parseISO(form.date_of_birth) : undefined
                                }
                                defaultMonth={
                                  form.date_of_birth
                                    ? parseISO(form.date_of_birth)
                                    : new Date(2000, 0, 1)
                                }
                                startMonth={new Date(1940, 0)}
                                endMonth={new Date()}
                                disabled={(d) => d > new Date()}
                                onSelect={(d) =>
                                  set("date_of_birth", d ? formatDateFns(d, "yyyy-MM-dd") : null)
                                }
                                className="p-3 pointer-events-auto"
                              />
                            </PopoverContent>
                          </Popover>
                        </Field>
                        <Field label="Gender" required>
                          <Select
                            value={form.gender || undefined}
                            onValueChange={(v) => set("gender", v)}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select" />
                            </SelectTrigger>
                            <SelectContent>
                              {GENDERS.map((g) => (
                                <SelectItem key={g} value={g}>
                                  {g}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="Religion">
                          <Select
                            value={form.religion || undefined}
                            onValueChange={(v) => set("religion", v)}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select" />
                            </SelectTrigger>
                            <SelectContent>
                              {RELIGIONS.map((r) => (
                                <SelectItem key={r} value={r}>
                                  {r}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="Caste Category">
                          <Select
                            value={form.caste_category || undefined}
                            onValueChange={(v) => set("caste_category", v)}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select" />
                            </SelectTrigger>
                            <SelectContent>
                              {CASTE_CATEGORIES.map((c) => (
                                <SelectItem key={c} value={c}>
                                  {c}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="Marital Status">
                          <Select
                            value={form.marital_status || undefined}
                            onValueChange={(v) => set("marital_status", v)}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select" />
                            </SelectTrigger>
                            <SelectContent>
                              {MARITAL_STATUSES.map((m) => (
                                <SelectItem key={m} value={m}>
                                  {m}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="Birthplace">
                          <Input
                            value={form.birthplace}
                            onChange={(e) => set("birthplace", e.target.value)}
                          />
                        </Field>
                      </div>
                    </Section>
                  )}

                  {at("contacts") && (
                    <Section title="Nominee">
                      <NomineeSection
                        form={form}
                        setSection={setSection}
                        set={(k, v) => set(k as never, v as never)}
                      />
                    </Section>
                  )}

                  {at("contacts") && (
                    <Section title="Contacts">
                      <div className="space-y-4">
                        {(() => {
                          const emergencyIndex = form.contacts.findIndex(
                            (item) => item.is_emergency,
                          );
                          const ct: CandidateContact =
                            emergencyIndex >= 0
                              ? form.contacts[emergencyIndex]
                              : { name: "", relation: "", mobile: "", is_emergency: true };
                          const upd = (patch: Partial<CandidateContact>) =>
                            setForm((f) => {
                              const index = f.contacts.findIndex((item) => item.is_emergency);
                              const base: CandidateContact =
                                index >= 0
                                  ? f.contacts[index]
                                  : { name: "", relation: "", mobile: "", is_emergency: true };
                              const next = [...f.contacts];
                              const updated = { ...base, ...patch, is_emergency: true };
                              if (index >= 0) next[index] = updated;
                              else next.push(updated);
                              return { ...f, contacts: next };
                            });
                          const presentAddress = [
                            form.present_address1,
                            form.present_address2,
                            form.present_landmark,
                            form.present_city,
                            form.present_state,
                            form.present_pincode,
                          ]
                            .filter((x) => x && String(x).trim())
                            .join(", ");
                          const age = ct.dob
                            ? Math.floor((Date.now() - new Date(ct.dob).getTime()) / 31557600000)
                            : null;
                          const isMinor = age !== null && Number.isFinite(age) && age < 18;
                          const contactIssue = getEmergencyContactIssue();
                          return (
                            <>
                              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border/60 pb-3">
                                <div className="flex min-w-0 items-center gap-3">
                                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                                    <HeartHandshake className="h-4.5 w-4.5" />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-semibold text-foreground">
                                      Emergency contact
                                    </p>
                                    <p className="text-[11px] text-muted-foreground">
                                      Optional · used only in an emergency
                                    </p>
                                  </div>
                                </div>
                                <div
                                  className={cn(
                                    "flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
                                    contactIssue
                                      ? "bg-secondary text-muted-foreground"
                                      : "bg-primary/10 text-primary",
                                  )}
                                >
                                  {contactIssue ? (
                                    "Incomplete"
                                  ) : ct.name ? (
                                    <>
                                      <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                                    </>
                                  ) : (
                                    "Optional"
                                  )}
                                </div>
                              </div>
                              <div className="pt-4">
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                                  <div className="sm:col-span-2">
                                    <Field label="Name">
                                      <Input
                                        value={ct.name}
                                        placeholder="Full name"
                                        autoComplete="name"
                                        onChange={(e) => upd({ name: e.target.value })}
                                      />
                                    </Field>
                                  </div>
                                  <div className="sm:col-span-2">
                                    <Field label="Relationship">
                                      <Select
                                        value={ct.relation || undefined}
                                        onValueChange={(v) => upd({ relation: v })}
                                      >
                                        <SelectTrigger>
                                          <SelectValue placeholder="Select" />
                                        </SelectTrigger>
                                        <SelectContent>
                                          {REFERENCE_RELATIONS.map((r) => (
                                            <SelectItem key={r} value={r}>
                                              {r}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </Field>
                                  </div>
                                  <div className="sm:col-span-2">
                                    <Field label="Mobile">
                                      <Input
                                        format="mobile"
                                        value={ct.mobile}
                                        placeholder="10-digit mobile"
                                        onChange={(e) =>
                                          upd({
                                            mobile: e.target.value.replace(/\D/g, "").slice(0, 10),
                                          })
                                        }
                                      />
                                    </Field>
                                  </div>
                                  <div className="sm:col-span-2">
                                    <Field label="Date of Birth">
                                      <DatePickerInput
                                        value={ct.dob ?? ""}
                                        onChange={(v) => upd({ dob: v ?? "" })}
                                        placeholder="Select date of birth"
                                        startYear={1930}
                                        disableFuture
                                      />
                                    </Field>
                                  </div>
                                  <div className="sm:col-span-4">
                                    <div className="mb-1.5 flex items-center justify-between gap-2">
                                      <Label>Address</Label>
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-7 shrink-0 px-2 text-[11px]"
                                        disabled={!presentAddress}
                                        onClick={() => upd({ address: presentAddress })}
                                      >
                                        Use present address
                                      </Button>
                                    </div>
                                    <Input
                                      value={ct.address ?? ""}
                                      placeholder="House / street, landmark, city, state, pincode"
                                      onChange={(e) => upd({ address: e.target.value })}
                                    />
                                  </div>
                                </div>

                                {contactIssue && (
                                  <p className="mt-3 rounded-lg bg-secondary/70 px-3 py-2 text-xs font-medium text-muted-foreground">
                                    {contactIssue}
                                  </p>
                                )}

                                {isMinor && (
                                  <div className="mt-3 rounded-xl border border-border bg-secondary/40 p-3">
                                    <p className="mb-3 text-xs font-semibold text-foreground">
                                      Guardian details · contact is {age} years old
                                    </p>
                                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                                      <Field label="Guardian Name" required>
                                        <Input
                                          value={ct.guardian_name ?? ""}
                                          onChange={(e) => upd({ guardian_name: e.target.value })}
                                        />
                                      </Field>
                                      <Field label="Guardian Mobile" required>
                                        <Input
                                          value={ct.guardian_mobile ?? ""}
                                          inputMode="numeric"
                                          maxLength={10}
                                          placeholder="10-digit mobile"
                                          onChange={(e) =>
                                            upd({
                                              guardian_mobile: e.target.value
                                                .replace(/\D/g, "")
                                                .slice(0, 10),
                                            })
                                          }
                                        />
                                      </Field>
                                      <Field label="Guardian Address" required>
                                        <Input
                                          value={ct.guardian_address ?? ""}
                                          onChange={(e) =>
                                            upd({ guardian_address: e.target.value })
                                          }
                                        />
                                      </Field>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </>
                          );
                        })()}
                      </div>

                      <div className="border-t border-border pt-4">
                        <div className="mb-3 flex items-center justify-between">
                          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                            References
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                references: [
                                  ...f.references,
                                  { name: "", relation_type: "", mobile: "", address: "" },
                                ],
                              }))
                            }
                          >
                            <Plus className="mr-1 h-4 w-4" /> Add Reference
                          </Button>
                        </div>
                        {form.references.length === 0 ? (
                          <p className="text-xs text-muted-foreground">No references.</p>
                        ) : (
                          <div className="space-y-3">
                            {form.references.map((ref, i) => (
                              <div
                                key={i}
                                className="rounded-lg border border-border bg-secondary/30 p-2.5 sm:p-3"
                              >
                                <div className="mb-2 flex items-center justify-between">
                                  <span className="text-xs font-semibold text-muted-foreground">
                                    Reference #{i + 1}
                                  </span>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      setForm((f) => ({
                                        ...f,
                                        references: f.references.filter((_, idx) => idx !== i),
                                      }))
                                    }
                                  >
                                    <Trash2 className="h-4 w-4 text-rose-500" />
                                  </Button>
                                </div>
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                  <Field label="Name">
                                    <Input
                                      value={ref.name}
                                      onChange={(e) =>
                                        setForm((f) => ({
                                          ...f,
                                          references: f.references.map((r, idx) =>
                                            idx === i ? { ...r, name: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label="Relation Type">
                                    <Select
                                      value={ref.relation_type || undefined}
                                      onValueChange={(v) =>
                                        setForm((f) => ({
                                          ...f,
                                          references: f.references.map((r, idx) =>
                                            idx === i ? { ...r, relation_type: v } : r,
                                          ),
                                        }))
                                      }
                                    >
                                      <SelectTrigger>
                                        <SelectValue placeholder="Family / Friend / …" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {RELATION_TYPES.map((r) => (
                                          <SelectItem key={r} value={r}>
                                            {r}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </Field>
                                  <Field label="Mobile">
                                    <Input
                                      value={ref.mobile}
                                      inputMode="numeric"
                                      onChange={(e) =>
                                        setForm((f) => ({
                                          ...f,
                                          references: f.references.map((r, idx) =>
                                            idx === i
                                              ? {
                                                  ...r,
                                                  mobile: e.target.value
                                                    .replace(/\D/g, "")
                                                    .slice(0, 10),
                                                }
                                              : r,
                                          ),
                                        }))
                                      }
                                    />
                                  </Field>
                                  <Field label="Address">
                                    <Input
                                      value={ref.address}
                                      onChange={(e) =>
                                        setForm((f) => ({
                                          ...f,
                                          references: f.references.map((r, idx) =>
                                            idx === i ? { ...r, address: e.target.value } : r,
                                          ),
                                        }))
                                      }
                                    />
                                  </Field>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </Section>
                  )}

                  {at("bank") && (
                    <Section title="Bank Details">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field label="Account Holder Name">
                          <Input
                            value={form.bank_account_holder}
                            onChange={(e) => set("bank_account_holder", e.target.value)}
                            placeholder="As per bank records"
                          />
                        </Field>
                        <Field label="Account Number" required anchor="bank_account_number">
                          <SensitiveInput
                            field="bank_account_number"
                            subject={editing?.id ? { kind: "employee", id: editing.id, name: editing.full_name } : undefined}
                            value={form.bank_account_number}
                            inputProps={{ inputMode: "numeric", className: "font-mono" }}
                            onChange={(raw) => {
                              setBankVerified(false);
                              set("bank_account_number", raw.replace(/\D/g, "").slice(0, 18));
                            }}
                          />
                        </Field>
                        <Field label="IFSC Code" required anchor="bank_ifsc">
                          <SensitiveInput
                            field="bank_ifsc"
                            subject={editing?.id ? { kind: "employee", id: editing.id, name: editing.full_name } : undefined}
                            value={form.bank_ifsc}
                            inputProps={{ placeholder: "e.g. SBIN0001234", className: "font-mono uppercase" }}
                            onChange={(raw) => {
                              setBankVerified(false);
                              set("bank_ifsc", raw.toUpperCase().slice(0, 11));
                            }}
                          />
                        </Field>
                        <Field label="Bank Name">
                          <Input
                            value={form.bank_name}
                            onChange={(e) => set("bank_name", e.target.value)}
                          />
                        </Field>
                        <Field label="Branch">
                          <Input
                            value={form.bank_branch}
                            onChange={(e) => set("bank_branch", e.target.value)}
                          />
                        </Field>
                        <Field label="Account Type">
                          <Select
                            value={form.bank_account_type || undefined}
                            onValueChange={(v) => set("bank_account_type", v)}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select" />
                            </SelectTrigger>
                            <SelectContent>
                              {BANK_ACCOUNT_TYPES.map((t) => (
                                <SelectItem key={t} value={t}>
                                  {t}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <div className="sm:col-span-2">
                          {verificationEnabled && (
                            <BankVerify
                              accountNumber={form.bank_account_number}
                              ifsc={form.bank_ifsc}
                              name={form.bank_account_holder || form.full_name}
                              verified={bankVerified}
                              onVerified={(result) => {
                                setBankVerified(true);
                                setForm((f) => ({
                                  ...f,
                                  bank_account_holder: f.bank_account_holder || result.full_name,
                                  bank_name: result.bank_name || f.bank_name,
                                  bank_branch: result.branch || f.bank_branch,
                                  other_info: {
                                    ...(f.other_info ?? {}),
                                    bank_verified: true,
                                    bank_verified_at: new Date().toISOString(),
                                    bank_verified_account: result.account_number,
                                    bank_verified_ifsc: result.ifsc,
                                    bank_verified_name: result.full_name,
                                    bank_micr: result.micr,
                                    bank_city: result.city,
                                  },
                                }));
                              }}
                            />
                          )}
                        </div>
                      </div>
                    </Section>
                  )}

                  {at("address") && (
                    <Section title="Permanent Address (auto-filled from Aadhaar)">
                      <CandidateAddressFields
                        block={{
                          address1: form.permanent_address1,
                          address2: form.permanent_address2,
                          landmark: form.permanent_landmark,
                          pincode: form.permanent_pincode,
                          city: form.permanent_city,
                          district: form.permanent_district,
                          state: form.permanent_state,
                          country: form.permanent_country,
                        }}
                        anchorPrefix="permanent"
                        requireFullAddress
                        onChange={(patch) => {
                          setForm((f) => {
                            const next = { ...f };
                            for (const [k, v] of Object.entries(patch)) {
                              const key = `permanent_${k}` as keyof CandidateForm;
                              (next as Record<string, unknown>)[key] = v;
                            }
                            if (f.same_as_permanent) {
                              for (const [k, v] of Object.entries(patch)) {
                                const key = `present_${k}` as keyof CandidateForm;
                                (next as Record<string, unknown>)[key] = v;
                              }
                            }
                            return next;
                          });
                        }}
                      />
                    </Section>
                  )}

                  {at("address") && (
                    <Section title="Present Address">
                      <label className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/30 p-3 cursor-pointer">
                        <span className="text-sm font-medium leading-snug">
                          Same as permanent address
                        </span>
                        <Switch
                          className="shrink-0"
                          checked={form.same_as_permanent}
                          onCheckedChange={(v) => set("same_as_permanent", v)}
                        />
                      </label>

                      {!form.same_as_permanent && (
                        <>
                          <CandidateAddressFields
                            block={{
                              address1: form.present_address1,
                              address2: form.present_address2,
                              landmark: form.present_landmark,
                              pincode: form.present_pincode,
                              city: form.present_city,
                              district: form.present_district,
                              state: form.present_state,
                              country: form.present_country,
                            }}
                            anchorPrefix="present"
                            onChange={(patch) =>
                              setForm((f) => {
                                const next = { ...f };
                                for (const [k, v] of Object.entries(patch)) {
                                  const key = `present_${k}` as keyof CandidateForm;
                                  (next as Record<string, unknown>)[key] = v;
                                }
                                return next;
                              })
                            }
                          />
                        </>
                      )}
                    </Section>
                  )}

                  {at("assignment") && (
                    <Section title="Assignment">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field label="Application Date">
                          <DatePickerInput
                            value={form.application_date}
                            onChange={(v) => set("application_date", v ?? "")}
                          />
                        </Field>
                        <Field label="Preferred Joining Date">
                          <DatePickerInput
                            value={form.preferred_joining_date ?? ""}
                            onChange={(v) => set("preferred_joining_date", v)}
                            startYear={2000}
                          />
                        </Field>
                        <div className="sm:col-span-2">
                          {isEmployeeMode ? (
                            <Field
                              required
                              label={`Work mapping${operationalMappings.length > 0 ? ` · ${operationalMappings.length}` : ""}`}
                            >
                              <OperationalMappingPicker
                                units={units}
                                customers={wizardCustomers}
                                value={operationalMappings}
                                onChange={setOperationalMappings}
                                loading={unitsLoading}
                                error={unitsError}
                                onRetry={() => void qc.invalidateQueries({ queryKey: QK_UNITS })}
                              />
                            </Field>
                          ) : (
                            <Field
                              required
                              label={`Clients${form.unit_ids.length > 0 ? ` · ${form.unit_ids.length}` : ""}`}
                            >
                              <MultiUnitPicker
                                units={units}
                                value={form.unit_ids}
                                onChange={(ids) => setForm((f) => ({ ...f, unit_ids: ids }))}
                                disabled={unitsLoading || !!unitsError}
                                emptyMessage={
                                  unitsError
                                    ? `Could not load units: ${unitsError}`
                                    : "No clients available."
                                }
                              />
                            </Field>
                          )}
                        </div>
                        {!isEmployeeMode && form.unit_ids.length > 0 && (
                          <div className="sm:col-span-2">
                            <Field label="Client designations">
                              <div className="space-y-2 rounded-md border border-input bg-muted/20 p-2">
                                {form.unit_ids.map((uid, idx) => {
                                  const u = units.find((x) => x.id === uid);
                                  return (
                                    <div key={uid} className="flex flex-wrap items-center gap-2">
                                      <span className="min-w-0 flex-1 basis-full truncate text-sm sm:basis-auto sm:min-w-[180px]">
                                        {u?.name ?? uid}
                                        <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                                          {idx === 0 ? "Primary" : "Reliever · ED"}
                                        </span>
                                      </span>
                                      <div className="min-w-0 flex-1 basis-full sm:basis-auto sm:min-w-[220px]">
                                        <UnitDesignationSelect
                                          unitId={uid}
                                          value={(form.unit_designations ?? {})[uid] ?? null}
                                          onChange={(id) =>
                                            setForm((f) => ({
                                              ...f,
                                              unit_designations: {
                                                ...(f.unit_designations ?? {}),
                                                [uid]: id,
                                              },
                                              designation_id: idx === 0 ? id : f.designation_id,
                                            }))
                                          }
                                        />
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </Field>
                          </div>
                        )}

                        {editing &&
                          ["guard", "security_guard"].includes(
                            (editing as { role_key?: string })?.role_key ?? "",
                          ) && (
                            <div className="sm:col-span-2">
                              <GuardReportingManagersEditor
                                candidateId={editing.id}
                                candidateName={editing.full_name || editing.employee_code || ""}
                              />
                            </div>
                          )}
                        {editing &&
                          !["guard", "security_guard", "admin", "super_admin"].includes(
                            (editing as { role_key?: string })?.role_key ?? "",
                          ) && (
                            <div className="sm:col-span-2">
                              <ReportsToPicker
                                value={form.reports_to ?? null}
                                selfId={editing.id}
                                onChange={(id) => setForm((f) => ({ ...f, reports_to: id }))}
                              />
                            </div>
                          )}

                        {!isEmployeeMode && (
                          <div className="sm:col-span-2">
                            <Field
                              label={`Organizations${(() => {
                                const orgs = Array.from(
                                  new Set(
                                    form.unit_ids
                                      .map((id) => units.find((u) => u.id === id)?.customer_name)
                                      .filter(Boolean) as string[],
                                  ),
                                );
                                return orgs.length > 0 ? ` · ${orgs.length}` : "";
                              })()}`}
                            >
                              <div className="flex flex-wrap gap-1.5 rounded-md border border-input bg-muted/30 p-2 min-h-[44px]">
                                {(() => {
                                  const orgs = Array.from(
                                    new Set(
                                      form.unit_ids
                                        .map((id) => units.find((u) => u.id === id)?.customer_name)
                                        .filter(Boolean) as string[],
                                    ),
                                  );
                                  if (orgs.length === 0) {
                                    return (
                                      <span className="self-center px-1 text-sm text-muted-foreground">
                                        Select a client first.
                                      </span>
                                    );
                                  }
                                  return orgs.map((org) => (
                                    <Badge key={org} variant="secondary" className="font-normal">
                                      {org}
                                    </Badge>
                                  ));
                                })()}
                              </div>
                            </Field>
                          </div>
                        )}
                        <Field
                          required
                          label={
                            isEmployeeMode
                              ? "Designation"
                              : form.unit_ids.length === 0
                                ? "Designation · select client first"
                                : "Primary designation"
                          }
                        >
                          <DesignationPicker
                            designations={filteredDesignations}
                            value={form.designation_id}
                            onChange={(id) => {
                              setForm((current) => ({
                                ...current,
                                designation_id: id,
                                unit_designations: current.unit_ids[0]
                                  ? {
                                      ...(current.unit_designations ?? {}),
                                      [current.unit_ids[0]]: id,
                                    }
                                  : current.unit_designations,
                              }));
                              markDirty();
                            }}
                            disabled={
                              designationsLoading ||
                              !!designationsError ||
                              (!isEmployeeMode &&
                                (form.unit_ids.length === 0 || contractDesigQuery.isLoading))
                            }
                            emptyMessage={
                              designationsError
                                ? `Could not load designations: ${designationsError}`
                                : form.unit_ids.length === 0
                                  ? "Select a client first."
                                  : contractDesigQuery.isLoading
                                    ? "Loading designations from unit contract…"
                                    : "No enabled designations are available."
                            }
                          />
                          {!isEmployeeMode &&
                            form.designation_id &&
                            !contractDesigQuery.isLoading &&
                            !allowedDesignationIds.includes(form.designation_id) && (
                              <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                This designation is not yet in the primary unit contract. Finance
                                will receive a seven-day follow-up after onboarding.
                              </p>
                            )}
                        </Field>
                        {isEmployeeMode && (
                          <Field label="Department">
                            <Select
                              value={form.department_id ?? "__none"}
                              onValueChange={(v) => set("department_id", v === "__none" ? null : v)}
                            >
                              <SelectTrigger className="h-10">
                                <SelectValue placeholder="Select department" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none">— None —</SelectItem>
                                {departments.map((d) => (
                                  <SelectItem key={d.id} value={d.id}>
                                    {d.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        )}

                        {isEmployeeMode && (
                          <Field label="Role" required>
                            <Select
                              value={form.role_key || "__none"}
                              onValueChange={(v) => set("role_key", v === "__none" ? "" : v)}
                            >
                              <SelectTrigger
                                className={cn("h-10", !form.role_key && "border-amber-400/70")}
                              >
                                <SelectValue placeholder="Select role (e.g. Operations)" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none">— Select role —</SelectItem>
                                {grantableRoles(rolesList, wizardRoleKey, wizardCanAction("employees", "non_billable", "edit", false), form.role_key).map((r) => (
                                  <SelectItem key={r.key} value={r.key}>
                                    {r.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <span className="text-[11px] text-muted-foreground">
                              Determines what this employee can access in the app (e.g. Operations,
                              HR, Field Officer).
                            </span>
                          </Field>
                        )}

                        {editing?.id ? (
                          <Field label="Additional Designations">
                            <CandidateDesignationsEditor
                              candidateId={editing.id}
                              primaryDesignationId={form.designation_id}
                              designations={designations}
                            />
                          </Field>
                        ) : null}

                        {editing &&
                        (editing.status === "approved" ||
                          editing.status === "active" ||
                          editing.status === "inactive") ? (
                          <Field label="Status">
                            <Select
                              value={form.status}
                              onValueChange={(v) => {
                                if (
                                  v === "inactive" &&
                                  form.status !== "inactive" &&
                                  onRequestOffboard
                                ) {
                                  onRequestOffboard();
                                  return;
                                }
                                if (v === "active" && form.status === "inactive" && form.no_hire) {
                                  toast.error(
                                    "This employee is flagged Do not re-hire and cannot be reactivated.",
                                  );
                                  return;
                                }
                                set("status", v);
                              }}
                            >
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem
                                  value="active"
                                  disabled={form.status === "inactive" && form.no_hire}
                                >
                                  Active
                                </SelectItem>
                                <SelectItem value="inactive">Inactive</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                        ) : (
                          <Field label="Approval status">
                            <div className="flex h-10 items-center rounded-md border border-border bg-secondary/40 px-3 text-sm text-muted-foreground">
                              Pending approval
                            </div>
                          </Field>
                        )}
                        <div className="sm:col-span-2">
                          <Field
                            label={`Assigned Assets${form.assigned_asset_ids.length > 0 ? ` · ${form.assigned_asset_ids.length} selected` : ""}`}
                          >
                            <AssetMultiPicker
                              assets={assets}
                              value={form.assigned_asset_ids}
                              onChange={(ids) =>
                                setForm((f) => ({ ...f, assigned_asset_ids: ids }))
                              }
                              sizes={
                                (form.other_info?.uniform_sizes ?? {}) as Record<string, string>
                              }
                              onSizesChange={(next) =>
                                setForm((f) => ({
                                  ...f,
                                  other_info: { ...(f.other_info ?? {}), uniform_sizes: next },
                                }))
                              }
                              uniformIncluded={(() => {
                                const ids =
                                  form.unit_ids.length > 0
                                    ? form.unit_ids
                                    : form.unit_id
                                      ? [form.unit_id]
                                      : [];
                                if (ids.length === 0) return true;
                                return ids.every((id) => {
                                  const u = units.find((x) => x.id === id);
                                  return u ? u.uniform_included !== false : true;
                                });
                              })()}
                              uniformFeeAmount={(() => {
                                const ids =
                                  form.unit_ids.length > 0
                                    ? form.unit_ids
                                    : form.unit_id
                                      ? [form.unit_id]
                                      : [];
                                let max = 0;
                                for (const id of ids) {
                                  const u = units.find((x) => x.id === id);
                                  if (u && u.uniform_included === false) {
                                    max = Math.max(max, Number(u.uniform_fee_amount ?? 0) || 0);
                                  }
                                }
                                return max;
                              })()}
                            />
                          </Field>
                        </div>

                        {isEmployeeMode && (
                          <div className="sm:col-span-2 flex items-start justify-between gap-3 rounded-md border border-border bg-secondary/30 p-3">
                            <div className="min-w-0 flex-1">
                              <Label className="m-0 block">Do not re-hire</Label>
                              <p className="mt-0.5 text-xs text-muted-foreground leading-snug">
                                Blocks future hiring.
                              </p>
                            </div>
                            <Switch
                              className="mt-0.5 shrink-0"
                              checked={form.no_hire}
                              onCheckedChange={(v) => set("no_hire", v)}
                            />
                          </div>
                        )}
                      </div>
                    </Section>
                  )}

                  {at("records") && (
                    <Section title="Compliance">
                      <ComplianceSection
                        form={form}
                        setSection={setSection}
                        esicBranches={esicBranches}
                      />
                    </Section>
                  )}

                  {at("records") && (
                    <Section title="Knowledge & Experience">
                      <KnowledgeSection form={form} set={setAny} />
                    </Section>
                  )}

                  {at("records") && (
                    <Section title="Physical & Health">
                      <PhysicalSection form={form} setSection={setSection} />
                    </Section>
                  )}

                  {at("records") && (
                    <Section title="Identification Proofs">
                      <IdentificationSection
                        form={form}
                        set={setAny}
                        setSection={setSection}
                        hideWeapon={isEmployeeMode}
                      />
                    </Section>
                  )}

                  {at("records") && isEmployeeMode && (
                    <Section title="Criminal History">
                      <CriminalSection form={form} set={setAny} />
                    </Section>
                  )}

                  {at("wages") && (
                    <Section title="Wages">
                      {wageUnitIds.length === 0 ? (
                        <div className="rounded-xl border border-input bg-muted/20 p-3 text-xs text-muted-foreground">
                          Assign a unit first.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {wageUnitIds.length > 1 && (
                            <div className="flex flex-wrap gap-1.5">
                              {wageUnitIds.map((uid) => {
                                const u = units.find((x) => x.id === uid);
                                const has = !!wagesByUnit[uid];
                                return (
                                  <button
                                    key={uid}
                                    type="button"
                                    onClick={() => setActiveWageUnit(uid)}
                                    className={cn(
                                      "rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors",
                                      activeWageUnit === uid
                                        ? "border-primary bg-primary/10 text-foreground"
                                        : "border-input bg-muted/20 text-muted-foreground hover:text-foreground",
                                    )}
                                  >
                                    {u?.name ?? "Client"}
                                    <span className="ml-1.5 opacity-70">{has ? "✓" : "—"}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {activeWage ? (
                            <div className="rounded-xl border border-input bg-muted/20 p-3 sm:p-4">
                              <div className="mb-3 flex items-center justify-between gap-3">
                                <p className="text-xs text-muted-foreground">
                                  {units.find((x) => x.id === activeWageUnit)?.name ?? "Unit"}
                                </p>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  aria-label="Remove wages"
                                  onClick={() => setActiveWage(null)}
                                >
                                  <X className="h-4 w-4" />
                                </Button>
                              </div>
                              <InlineWageEditor
                                value={activeWage ?? EMPTY_WAGE}
                                onChange={setActiveWage}
                              />
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-input bg-muted/20 p-3">
                              <p className="text-xs text-muted-foreground">
                                {wagesLoaded ? "No wages added." : wagesFailed ? "The saved wages could not be read." : "Reading the saved wages…"}
                              </p>
                              {wagesFailed ? (
                                <Button type="button" variant="outline" size="sm" onClick={() => setWagesTry((n) => n + 1)}>Try again</Button>
                              ) : null}
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!wagesLoaded}
                                onClick={() =>
                                  setActiveWage({
                                    ...EMPTY_WAGE,
                                    components: [],
                                    deductions: [],
                                    employerContributions: [],
                                  })
                                }
                              >
                                <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Wages
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </Section>
                  )}

                  {/* Uploads strip */}
                  {at("uploads") && (
                    <Section title={`Documents${uploadsComplete ? "" : " · incomplete"}`}>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <UploadTile
                          label="Photograph"
                          required
                          url={form.photo_url}
                          accept="image/*"
                          allowCamera
                          onPick={(f) => handleFile(f, "photo")}
                          uploading={uploading === "photo"}
                        />
                        <UploadTile
                          label="Aadhaar Card (Front)"
                          required={!digilockerVerified}
                          url={form.aadhaar_image_url}
                          accept="image/*,application/pdf"
                          onPick={(f) => handleFile(f, "aadhaar")}
                          uploading={uploading === "aadhaar"}
                        />
                        <UploadTile
                          label="Aadhaar Card (Back)"
                          required={!digilockerVerified}
                          url={form.aadhaar_back_image_url}
                          accept="image/*,application/pdf"
                          onPick={(f) => handleFile(f, "aadhaar_back")}
                          uploading={uploading === "aadhaar_back"}
                        />
                        <UploadTile
                          label="PAN Card"
                          required
                          url={form.pan_image_url}
                          accept="image/*,application/pdf"
                          onPick={(f) => handleFile(f, "pan")}
                          uploading={uploading === "pan"}
                        />
                        <UploadTile
                          label="Signature"
                          required
                          url={form.signature_url}
                          accept="image/*,application/pdf"
                          onPick={(f) => handleFile(f, "signature")}
                          uploading={uploading === "signature"}
                        />
                      </div>
                    </Section>
                  )}

                  {at("review") && (
                    <Section title="Review & submit">
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                          {(
                            [
                              ["Name", form.full_name],
                              ["Mobile", form.mobile],
                              ["Aadhaar", maskSensitive("aadhaar_number", form.aadhaar_number)],
                              ["PAN", maskSensitive("pan_number", form.pan_number)],
                              ["Bank A/c", maskSensitive("bank_account_number", form.bank_account_number)],
                              ["Unit", units.find((u) => u.id === form.unit_ids[0])?.name ?? ""],
                            ] as Array<[string, string]>
                          ).map(([label, value]) => (
                            <div
                              key={label}
                              className="rounded-xl border border-border/70 bg-secondary/20 p-2.5"
                            >
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                {label}
                              </p>
                              <p className="truncate text-sm font-medium">{value || "—"}</p>
                            </div>
                          ))}
                        </div>
                        {profileComplete ? (
                          <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                            Everything looks complete — submit for approval.
                          </p>
                        ) : (
                          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                              {completionTotal - completionDone} required field(s) still missing
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {completionChecks
                                .filter((c) => !c.ok)
                                .map((c) => (
                                  <Badge
                                    key={c.key}
                                    variant="outline"
                                    className="border-amber-400/50 bg-card text-[10px]"
                                  >
                                    {c.key}
                                  </Badge>
                                ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </Section>
                  )}
                </div>
              )}
            </div>
          </div>

          {(at("uploads") || at("review")) && <details className="max-h-40 shrink-0 overflow-y-auto border-t border-border px-3 py-2 sm:px-6"><summary className="cursor-pointer text-sm font-medium">Pending documents</summary><DocumentChecklist id={editing?.id} employee={form} /></details>}
          <DialogFooter className="shrink-0 flex-col gap-2 border-t border-border/60 bg-card/95 px-3 py-2.5 pb-[max(0.75rem,var(--safe-bottom))] backdrop-blur-md sm:sticky sm:bottom-0 sm:z-10 sm:flex-col sm:items-stretch sm:justify-between sm:px-6 sm:py-3 sm:pb-3">
            {saveError && (
              <div
                role="alert"
                className="w-full rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold">{saveError.title}</div>
                    {saveError.detail && (
                      <div className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed opacity-90">
                        {saveError.detail}
                      </div>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setSaveError(null)}
                    className="h-7 w-7 shrink-0 text-destructive/70 hover:bg-destructive/10 hover:text-destructive"
                    aria-label="Dismiss error"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
              <div className="hidden flex-wrap items-center gap-2 sm:mr-auto sm:flex">
                <Button variant="outline" onClick={() => void requestClose()} className="h-10">
                  Cancel
                </Button>
                {canReview && (
                  <>
                    <Button
                      onClick={() => {
                        if (dirtyRef.current) return void toast.error("Save your changes first, then approve.");
                        onApprove?.();
                      }}
                      disabled={isApproving || submitting || savingDraft || !!uploading}
                      className="h-11 flex-1 bg-emerald-600 text-white hover:bg-emerald-700 sm:h-10 sm:flex-none"
                      title="Approve & assign Employee ID"
                    >
                      {isApproving ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="mr-1.5 h-4 w-4" />
                      )}
                      Approve
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => onReject?.()}
                      disabled={submitting || savingDraft || !!uploading}
                      className="h-11 flex-1 border-rose-200 bg-rose-50/50 text-rose-600 hover:bg-rose-50 hover:text-rose-600 sm:h-10 sm:flex-none dark:border-rose-500/40 dark:bg-transparent dark:text-rose-300 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                    >
                      <X className="mr-1.5 h-4 w-4" />
                      Reject
                    </Button>
                  </>
                )}
              </div>
              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:gap-2">
                {!isLastStep ? (
                  <Button
                    type="button"
                    onClick={goNext}
                    className={cn("h-11 min-w-0 rounded-full bg-accent px-3 text-accent-foreground hover:bg-accent/90 sm:order-last sm:col-span-1 sm:h-10 sm:flex-none sm:rounded-lg sm:px-4", stepIndex === 0 ? "order-last col-span-1" : "col-span-2")}
                  >
                    Next <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    onClick={submit}
                    disabled={submitting || savingDraft || !!uploading}
                    title={
                      !editing && !profileComplete
                        ? `Tip: complete all ${completionTotal} required fields (${completionPct}% done)`
                        : undefined
                    }
                    className="col-span-2 h-11 min-w-0 rounded-full px-3 sm:order-last sm:col-span-1 sm:h-10 sm:flex-none sm:rounded-lg sm:px-4"
                  >
                    {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    {makeRegular ? "Save and send for approval" : editing?.status === "rejected" ? "Submit again for approval" : editing ? "Save changes" : "Submit"}
                  </Button>
                )}
                {stepIndex > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={goBack}
                    disabled={submitting || savingDraft || !!uploading}
                    className="h-11 min-w-0 rounded-full px-3 text-sm sm:h-10 sm:flex-none sm:rounded-lg sm:px-4"
                  >
                    <ChevronLeft className="mr-1 h-4 w-4" /> Back
                  </Button>
                )}
                <Button
                  variant="secondary"
                  onClick={saveDraft}
                  disabled={savingDraft || submitting || !!uploading}
                  className={cn(
                    "h-11 min-w-0 rounded-full px-3 text-sm sm:h-10 sm:flex-none sm:rounded-lg sm:px-4",
                  )}
                >
                  {savingDraft && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Save Draft
                </Button>
              </div>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </InvalidFieldContext.Provider>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-border/60 bg-card px-1 py-4 last:border-b-0 sm:rounded-xl sm:border sm:px-6 sm:py-6">
      <div className="mb-5 text-base font-semibold text-foreground">{title}</div>
      <SectionHeaderContext.Provider value={{ hideHeader: true }}>
        {children}
      </SectionHeaderContext.Provider>
    </section>
  );
}

const InvalidFieldContext = createContext<string | null>(null);

function Field({
  label,
  required,
  anchor,
  children,
}: {
  label: string;
  required?: boolean;
  anchor?: string;
  children: React.ReactNode;
}) {
  const invalidAnchor = useContext(InvalidFieldContext);
  const invalid = !!anchor && invalidAnchor === anchor;
  return (
    <div
      id={anchor ? `fld-${anchor}` : undefined}
      data-invalid={invalid ? "true" : undefined}
      className={cn(
        "min-w-0",
        invalid &&
          "rounded-lg bg-destructive/5 p-2 ring-2 ring-destructive/50 [&_input]:border-destructive [&_button]:border-destructive",
      )}
    >
      <Label className="mb-2 block text-[13px] font-medium text-foreground">
        {label} {required && <span className="text-destructive">*</span>}
      </Label>
      {children}
      {invalid && <p className="mt-1.5 text-xs font-medium text-destructive">Check this field</p>}
    </div>
  );
}

function DatePickerInput({
  value,
  onChange,
  placeholder = "Pick a date",
  startYear = 1940,
  endYear,
  disableFuture = false,
}: {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  placeholder?: string;
  startYear?: number;
  endYear?: number;
  disableFuture?: boolean;
}) {
  const parsed = value ? parseISO(value) : undefined;
  const end = endYear ? new Date(endYear, 11, 31) : new Date(new Date().getFullYear() + 5, 11, 31);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          data-date-control
          className={cn(
            "w-full justify-start text-left font-normal",
            !parsed && "text-muted-foreground",
          )}
        >
          <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
          {parsed ? formatDateFns(parsed, "dd MMM yyyy") : placeholder}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0 z-[210]" align="start">
        <Calendar
          mode="single"
          captionLayout="dropdown"
          selected={parsed}
          defaultMonth={parsed ?? new Date()}
          startMonth={new Date(startYear, 0)}
          endMonth={end}
          disabled={disableFuture ? (d) => d > new Date() : undefined}
          onSelect={(d) => onChange(d ? formatDateFns(d, "yyyy-MM-dd") : null)}
          className="p-3 pointer-events-auto"
        />
      </PopoverContent>
    </Popover>
  );
}

function CandidateAddressFields({
  block,
  onChange,
  anchorPrefix,
  requireFullAddress = false,
}: {
  block: AddressBlock;
  onChange: (patch: Partial<AddressBlock>) => void;
  anchorPrefix?: string;
  requireFullAddress?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field
        label="District"
        required
        anchor={anchorPrefix ? `${anchorPrefix}_district` : undefined}
      >
        <Input value={block.district} onChange={(e) => onChange({ district: e.target.value })} />
      </Field>
      <Field label="Address line 1" required={requireFullAddress}>
        <Input value={block.address1} onChange={(e) => onChange({ address1: e.target.value })} />
      </Field>
      <Field label="Address line 2">
        <Input value={block.address2} onChange={(e) => onChange({ address2: e.target.value })} />
      </Field>
      <Field label="Landmark">
        <Input value={block.landmark} onChange={(e) => onChange({ landmark: e.target.value })} />
      </Field>
      <Field label="Pincode" required={requireFullAddress}>
        <Input
          value={block.pincode}
          inputMode="numeric"
          maxLength={6}
          onChange={(e) => onChange({ pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })}
        />
      </Field>
      <Field label="City">
        <Input value={block.city} onChange={(e) => onChange({ city: e.target.value })} />
      </Field>
      <Field label="State">
        <Input value={block.state} onChange={(e) => onChange({ state: e.target.value })} />
      </Field>
      <Field label="Country">
        <Input value={block.country} onChange={(e) => onChange({ country: e.target.value })} />
      </Field>
    </div>
  );
}

function UploadTile({
  label,
  required,
  url,
  accept = "image/*",
  allowCamera = false,
  onPick,
  uploading,
  badge,
}: {
  label: string;
  required?: boolean;
  url: string;
  accept?: string;
  allowCamera?: boolean;
  onPick: (f: File | null) => void;
  uploading: boolean;
  badge?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const isPdf = !!url && /\.pdf(\?|$)/i.test(url);
  const viewFile = useFileViewer();
  const done = !!url;
  return (
    <div
      className={cn(
        "relative flex min-h-48 flex-col items-center gap-3 rounded-xl border p-3 transition-colors",
        done
          ? "border-primary/25 bg-primary/5"
          : required
            ? "border-destructive/30 bg-background"
            : "border-border/70 bg-background",
      )}
    >
      <div className="flex w-full items-center justify-between">
        <div className="text-sm font-medium text-foreground">
          {label} {required && <span className="text-destructive">*</span>}
        </div>
        {done && <CheckCircle2 className="h-4 w-4 text-primary" />}
      </div>
      <div className="flex h-28 w-full items-center justify-center overflow-hidden rounded-lg border border-border/50 bg-secondary/30">
        {url ? (
          isPdf ? (
            <button
              type="button"
              onClick={() => viewFile({ url, name: label, mime: "application/pdf" })}
              className="flex flex-col items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <FileText className="h-8 w-8" />
              <span>View PDF</span>
            </button>
          ) : (
            <button type="button" onClick={() => viewFile({ url, name: label, mime: "image/jpeg" })} className="h-full w-full cursor-zoom-in" title="Click to view">
              <img src={url} alt={label} className="h-full w-full object-contain" />
            </button>
          )
        ) : (
          <Upload className="h-6 w-6 text-muted-foreground" />
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.target.value = "";
          onPick(f);
        }}
      />
      {allowCamera ? (
        <div className="grid w-full grid-cols-2 gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCameraOpen(true)}
            disabled={uploading}
            className="min-w-0 px-2"
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <>
                <Camera className="mr-1 h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Take</span>
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="min-w-0 px-2"
          >
            <Upload className="mr-1 h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Upload</span>
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="w-full min-w-0 px-2"
        >
          {uploading ? (
            <>
              <Loader2 className="mr-1.5 h-3.5 w-3.5 shrink-0 animate-spin" />
              <span className="truncate">{badge ?? "Uploading…"}</span>
            </>
          ) : (
            <span className="truncate">{url ? "Replace" : "Upload (Image or PDF)"}</span>
          )}
        </Button>
      )}
      {allowCamera && (
        <CameraCaptureDialog
          open={cameraOpen}
          onOpenChange={setCameraOpen}
          onCapture={(file) => {
            setCameraOpen(false);
            onPick(file);
          }}
        />
      )}
    </div>
  );
}

function UnitPicker({
  units,
  value,
  onChange,
  disabled = false,
  emptyMessage = "No clients found.",
}: {
  units: UnitLite[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  emptyMessage?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = value ? units.find((u) => u.id === value) : null;
  const filteredUnits = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return units;
    return units.filter((unit) =>
      [unit.code, unit.name, unit.customer_name ?? "", unit.id].some((part) =>
        part.toLowerCase().includes(needle),
      ),
    );
  }, [query, units]);

  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          role="combobox"
          disabled={disabled}
          className="w-full justify-between font-normal"
          onMouseDown={(e) => e.preventDefault()}
        >
          {selected ? (
            <span className="truncate">
              <b>{selected.code}</b> · {selected.name}
            </span>
          ) : (
            <span className="text-muted-foreground">Search unit by code or name…</span>
          )}
          <Search className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(420px,calc(100vw-1rem))] p-0"
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          triggerRef.current?.focus({ preventScroll: true });
        }}
      >
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search clients…" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            <CommandGroup>
              {filteredUnits.map((u) => (
                <CommandItem
                  key={u.id}
                  value={`${u.code} ${u.name} ${u.customer_name ?? ""}`}
                  onSelect={() => {
                    onChange(u.id);
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <div className="flex flex-col">
                    <span className="font-medium">
                      <b>{u.code}</b> · {u.name}
                    </span>
                    <span className="text-xs text-muted-foreground">{u.customer_name}</span>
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

// ---------------- Offboarding Dialog ---------------- //

const ABSCONDING_NAMES = new Set(["absconding", "abscond", "absconded"]);

function OffboardingDialog({
  target,
  reasons,
  reasonsLoading,
  assets,
  initialReasonId,
  initialLastDay = "",
  initialNote = "",
  isSubmitting,
  currentUserCandidateId,
  isFieldOfficer,
  onClose,
  onSubmit,
}: {
  target: CandidateListItem | null;
  reasons: { id: string; name: string }[];
  reasonsLoading: boolean;
  assets: { id: string; name: string; category: string }[];
  initialReasonId: string;
  initialLastDay?: string;
  initialNote?: string;
  isSubmitting: boolean;
  currentUserCandidateId: string | null;
  isFieldOfficer: boolean;
  onClose: () => void;
  onSubmit: (args: { reasonId: string; details: OffboardingDetails; noHire: boolean }) => void;
}) {
  const today = todayIST();
  const [reasonId, setReasonId] = useState<string>(initialReasonId);
  const [dateOfOffboarding, setDateOfOffboarding] = useState<string>(today);
  const [dateOfResignation, setDateOfResignation] = useState<string>("");
  const [dateOfLastWorking, setDateOfLastWorking] = useState<string>("");
  const [dateOfPfUpdate, setDateOfPfUpdate] = useState<string>("");
  const [dateOfEsicUpdate, setDateOfEsicUpdate] = useState<string>("");
  const [reasonText, setReasonText] = useState<string>("");
  const [review, setReview] = useState<string>("");
  const [assetReturns, setAssetReturns] = useState<OffboardingAssetReturn[]>([]);
  const [invReturns, setInvReturns] = useState<OffboardingInventoryReturn[]>([]);
  const [returnDestKey, setReturnDestKey] = useState<string>(""); // "type:id"
  const [rating, setRating] = useState<number>(0);
  const [ratingRemarks, setRatingRemarks] = useState<string>("");
  const [noHire, setNoHire] = useState<boolean>(false);
  const [noHireTouched, setNoHireTouched] = useState<boolean>(false);

  // Fetch inventory currently held by this guard (balances at guard location = candidate.id)
  const balancesQ = useQuery({
    queryKey: ["offboard-inv-balances", target?.id],
    enabled: !!target?.id,
    staleTime: 15_000,
    queryFn: async () => {
      if (!target) return [];
      const { data, error } = await supabase
        .from("inv_stock_balances" as never)
        .select("item_id,size_value,qty,inv_items(name,unit)")
        .eq("location_type", "guard")
        .eq("location_id", target.id)
        .gt("qty", 0);
      if (error) throw error;
      const rows = (data ?? []) as unknown as Array<{
        item_id: string;
        size_value: string;
        qty: number;
        inv_items: { name: string; unit: string } | null;
      }>;
      if (rows.length || target.role_key === "field_officer") return rows;
      // Someone without stock access sees no balances: ask what this person holds before saying "nothing".
      const { data: held, error: heldError } = await supabase.rpc("inv_person_holdings" as never, { _person: target.id } as never);
      if (heldError) throw heldError;
      return ((held ?? []) as unknown as Array<{ item_id: string; item_name: string; size_value: string; qty: number }>).map((h) => ({
        item_id: h.item_id, size_value: h.size_value, qty: h.qty, inv_items: { name: h.item_name, unit: "pcs" },
      }));
    },
  });

  // Last present day from the attendance system (muster roll + self punches)
  const lastPresentQ = useQuery({
    queryKey: ["offboard-last-present", target?.id],
    enabled: !!target?.id,
    staleTime: 30_000,
    queryFn: async () => {
      if (!target) return "";
      const [entries, punches] = await Promise.all([
        supabase
          .from("attendance_entries" as never)
          .select("entry_date,code")
          .eq("candidate_id", target.id)
          .in("code", ["P", "HD", "OT"])
          .order("entry_date", { ascending: false })
          .limit(1),
        supabase
          .from("self_attendance_punches" as never)
          .select("punch_date,check_in_at")
          .eq("candidate_id", target.id)
          .not("check_in_at", "is", null)
          .order("punch_date", { ascending: false })
          .limit(1),
      ]);
      if (entries.error) throw entries.error;
      if (punches.error) throw punches.error;
      const a = (entries.data as unknown as Array<{ entry_date: string }>)?.[0]?.entry_date ?? "";
      const b = (punches.data as unknown as Array<{ punch_date: string }>)?.[0]?.punch_date ?? "";
      const best = [a, b].filter(Boolean).sort().pop() ?? "";
      return best;
    },
  });

  // Fetch active Field Officers — the offboarding collection MUST be received by an FO

  const fieldOfficersQ = useQuery({
    queryKey: ["offboard-field-officers"],
    enabled: !!target?.id,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("candidates" as never)
        .select("id,full_name,employee_code,role_key,is_enabled,status")
        .eq("role_key", "field_officer")
        .eq("is_enabled", true)
        .eq("status", "active")
        .order("full_name", { ascending: true });
      if (error) throw error;
      return (
        (data as unknown as Array<{ id: string; full_name: string; employee_code: string }>) ?? []
      );
    },
  });

  // Reset when target changes
  useEffect(() => {
    if (!target) return;
    setReasonId(initialReasonId || "");
    setDateOfOffboarding(today);
    setDateOfResignation("");
    setDateOfLastWorking(initialLastDay);
    setDateOfPfUpdate("");
    setDateOfEsicUpdate("");
    setReasonText(initialNote);
    setReview("");
    const prefill = (target.assigned_asset_ids ?? []).map((id) => ({
      asset_id: id,
      returned: false,
      remarks: "",
    }));
    setAssetReturns(prefill);
    setInvReturns([]);
    setReturnDestKey("");
    setRating(0);
    setRatingRemarks("");
    setNoHire(false);
    setNoHireTouched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id]);

  // Default last working day = last present day from attendance
  const lastPresent = lastPresentQ.data ?? "";
  useEffect(() => {
    if (lastPresent) setDateOfLastWorking((prev) => prev || lastPresent);
  }, [lastPresent]);

  // Build default destination (Field Officer) + inv return rows once data loads
  useEffect(() => {
    if (!target) return;
    const bal = balancesQ.data ?? [];
    if (bal.length === 0) {
      setInvReturns([]);
      return;
    }
    const fos = fieldOfficersQ.data ?? [];
    // Prefer the guard's reports_to (their FO); else the current-user FO; else the first FO in list.
    let foId = "";
    let foLabel = "";
    const reports = target.reports_to ?? null;
    const preferred =
      (reports && fos.find((f) => f.id === reports)) ||
      (isFieldOfficer &&
        currentUserCandidateId &&
        fos.find((f) => f.id === currentUserCandidateId)) ||
      fos[0];
    if (preferred) {
      foId = preferred.id;
      foLabel = `Field Officer · ${preferred.full_name}${preferred.employee_code ? " · " + preferred.employee_code : ""}`;
    }
    const key = foId ? `field_officer:${foId}` : "";
    setReturnDestKey(key);
    setInvReturns(
      bal.map((b) => ({
        item_id: b.item_id,
        item_name: b.inv_items?.name ?? "Item",
        size_value: b.size_value ?? "",
        unit: b.inv_items?.unit ?? "pcs",
        on_hand: Number(b.qty ?? 0),
        qty_returned: Number(b.qty ?? 0),
        destination_type: "field_officer" as LocationType,
        destination_id: foId,
        destination_label: foLabel,
        remarks: "",
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id, balancesQ.data, fieldOfficersQ.data]);

  // Propagate destination change to all rows
  useEffect(() => {
    if (!returnDestKey) return;
    const [type, id] = returnDestKey.split(":") as [LocationType, string];
    const fo = (fieldOfficersQ.data ?? []).find((f) => f.id === id);
    const label = fo
      ? `Field Officer · ${fo.full_name}${fo.employee_code ? " · " + fo.employee_code : ""}`
      : "Field Officer";
    setInvReturns((rows) =>
      rows.map((r) => ({
        ...r,
        destination_type: type,
        destination_id: id,
        destination_label: label,
      })),
    );
  }, [returnDestKey, fieldOfficersQ.data]);

  const selectedReason = reasons.find((r) => r.id === reasonId);
  const isAbsconding =
    !!selectedReason && ABSCONDING_NAMES.has(selectedReason.name.trim().toLowerCase());

  // Auto-enable no-hire on Absconding (unless user manually toggled)
  useEffect(() => {
    if (!noHireTouched) {
      setNoHire(isAbsconding);
    }
  }, [isAbsconding, noHireTouched]);

  const assetById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  const toggleReturned = (assetId: string) => {
    setAssetReturns((rows) =>
      rows.map((r) => (r.asset_id === assetId ? { ...r, returned: !r.returned } : r)),
    );
  };
  const setReturnRemarks = (assetId: string, remarks: string) => {
    setAssetReturns((rows) => rows.map((r) => (r.asset_id === assetId ? { ...r, remarks } : r)));
  };

  if (!target) return null;

  return (
    <Dialog
      open={!!target}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent size="document" className="flex max-h-[92dvh] flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>Offboard employee</DialogTitle>
          <DialogDescription>
            Capture the full offboarding record for{" "}
            <span className="font-medium text-foreground">
              {target.full_name || target.employee_code || "this employee"}
            </span>
            . If any inventory is still held, the selected Field Officer must confirm collection
            before the employee is finally marked Inactive.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain pr-2">
          {/* Section: Reason + Dates */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Offboarding Details
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Employee</Label>
                <Input
                  value={`${target.full_name}${target.employee_code ? ` · ${target.employee_code}` : ""}`}
                  disabled
                />
              </div>
              <div className="space-y-1">
                <Label>Offboarding type *</Label>
                <Select value={reasonId} onValueChange={setReasonId}>
                  <SelectTrigger>
                    <SelectValue placeholder={reasonsLoading ? "Loading…" : "Select a type"} />
                  </SelectTrigger>
                  <SelectContent>
                    {reasons.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Date of offboarding *</Label>
                <DatePickerInput
                  value={dateOfOffboarding}
                  onChange={(v) => setDateOfOffboarding(v ?? "")}
                  startYear={2000}
                />
              </div>
              <div className="space-y-1">
                <Label>Date of resignation</Label>
                <DatePickerInput
                  value={dateOfResignation}
                  onChange={(v) => setDateOfResignation(v ?? "")}
                  startYear={2000}
                />
              </div>
              <div className="space-y-1">
                <Label>Date of last working day</Label>
                <DatePickerInput
                  value={dateOfLastWorking}
                  onChange={(v) => setDateOfLastWorking(v ?? "")}
                  startYear={2000}
                />
                <p className="text-[11px] text-muted-foreground">
                  {lastPresentQ.isLoading
                    ? "Checking attendance…"
                    : lastPresent
                      ? `Auto-filled from last present day in attendance (${lastPresent})`
                      : "No attendance found — set this manually."}
                </p>
              </div>

              <div className="space-y-1">
                <Label>Date of PF update</Label>
                <DatePickerInput
                  value={dateOfPfUpdate}
                  onChange={(v) => setDateOfPfUpdate(v ?? "")}
                  startYear={2000}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Date of ESIC update</Label>
                <DatePickerInput
                  value={dateOfEsicUpdate}
                  onChange={(v) => setDateOfEsicUpdate(v ?? "")}
                  startYear={2000}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Reason for offboarding</Label>
                <Textarea
                  rows={2}
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                  placeholder="Describe the reason in detail (optional)"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Review about employee</Label>
                <Textarea
                  rows={3}
                  value={review}
                  onChange={(e) => setReview(e.target.value)}
                  placeholder="Performance, conduct, anything HR / future hiring should know"
                />
              </div>
            </div>
          </section>

          {/* Handover Checklist removed — inventory return handshake below is the source of truth */}

          {/* Section: Return Issued Inventory (uniform / shoes / torch etc.) */}
          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                Return Issued Inventory
              </h3>
              <span className="text-[11px] text-muted-foreground">
                {invReturns.filter((r) => r.qty_returned > 0).length} of {invReturns.length} items
                to collect
              </span>
            </div>
            {balancesQ.isLoading ? (
              <p className="rounded-md border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
                Loading issued inventory…
              </p>
            ) : balancesQ.isError ? (
              <p className="rounded-md border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
                The uniform this person holds could not be read.{" "}
                <button type="button" className="font-medium text-accent" onClick={() => void balancesQ.refetch()}>Try again</button>
              </p>
            ) : invReturns.length === 0 ? (
              <p className="rounded-md border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
                No inventory items are currently held by this employee. If they left items behind,
                record them via a stock adjustment.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1 sm:col-span-2">
                    <Label>Collecting Field Officer *</Label>
                    <Select value={returnDestKey} onValueChange={setReturnDestKey}>
                      <SelectTrigger>
                        <SelectValue
                          placeholder={
                            fieldOfficersQ.isLoading ? "Loading…" : "Select field officer"
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {(fieldOfficersQ.data ?? []).map((fo) => (
                          <SelectItem key={fo.id} value={`field_officer:${fo.id}`}>
                            {fo.full_name}
                            {fo.employee_code ? ` · ${fo.employee_code}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Offboarding will be marked{" "}
                      <span className="font-medium text-foreground">
                        Awaiting inventory collection
                      </span>
                      . The selected Field Officer will get a red-flagged notification under Uniform
                      Manager → Collections. The employee becomes Inactive when the officer confirms.
                      HR can also close the exit earlier, or cancel it, from the employee&apos;s menu.
                    </p>
                  </div>
                </div>
                <div className="rounded-md border border-border">
                  <div className="grid grid-cols-[2fr,auto,auto,2fr] gap-3 border-b border-border bg-muted/30 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <div>Item</div>
                    <div className="text-right">Held</div>
                    <div className="text-right">Returned</div>
                    <div>Remarks</div>
                  </div>
                  {invReturns.map((row, idx) => (
                    <div
                      key={`${row.item_id}:${row.size_value}`}
                      className={cn(
                        "grid grid-cols-[2fr,auto,auto,2fr] items-center gap-3 px-3 py-2 text-sm",
                        idx > 0 && "border-t border-border",
                      )}
                    >
                      <div>
                        <div className="font-medium">{row.item_name}</div>
                        {row.size_value && (
                          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                            Size {row.size_value}
                          </div>
                        )}
                      </div>
                      <div className="text-right tabular-nums text-xs text-muted-foreground">
                        {row.on_hand} {row.unit}
                        {row.qty_returned < row.on_hand && (
                          <div className="mt-0.5 whitespace-nowrap font-semibold text-destructive">
                            Not returned · {row.on_hand - row.qty_returned}
                          </div>
                        )}
                      </div>
                      <Input
                        type="number"
                        min={0}
                        max={row.on_hand}
                        step="1"
                        className="h-8 w-20 text-right tabular-nums"
                        value={row.qty_returned}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(row.on_hand, Number(e.target.value) || 0));
                          setInvReturns((rows) =>
                            rows.map((r, i) => (i === idx ? { ...r, qty_returned: v } : r)),
                          );
                        }}
                      />
                      <Input
                        placeholder="Condition / remarks (optional)"
                        className="h-8"
                        value={row.remarks ?? ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          setInvReturns((rows) =>
                            rows.map((r, i) => (i === idx ? { ...r, remarks: v } : r)),
                          );
                        }}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          {/* Asset Manager items still issued (asset_issues): shown as "Not returned", never written off here. */}
          <AssetsHeld candidateId={target.id} mode="exit" /><EmployeeHeldPay candidateId={target.id} className="border-amber-500/40" /><EmployeeOwedToUs candidateId={target.id} className="border-rose-500/40" />

          <OffboardingDocuments key={target.id} candidateId={target.id} employee={{...target, offboarding_details: {...target.offboarding_details, date_of_offboarding: dateOfOffboarding, date_of_resignation: dateOfResignation, date_of_last_working: dateOfLastWorking, reason_text: reasonText}}} start={dateOfOffboarding || null} fieldOverrides={(() => {
            const values = employeeLetterFields({ offboarding_details: { date_of_resignation: dateOfResignation, date_of_last_working: dateOfLastWorking, reason_text: reasonText, review } });
            return Object.fromEntries(["resignation_date", "last_working_date", "termination_reason", "resignation_reason", "performance_statement"].map(key => [key, values[key]]));
          })()} />

          {/* Section: Rating */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Employee Rating
            </h3>
            <div className="space-y-2">
              <Label>Overall rating</Label>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    type="button"
                    key={n}
                    onClick={() => setRating(rating === n ? 0 : n)}
                    className={cn(
                      "rounded p-1 text-2xl leading-none transition-colors",
                      n <= rating
                        ? "text-amber-500"
                        : "text-muted-foreground/40 hover:text-amber-400",
                    )}
                    aria-label={`${n} star${n > 1 ? "s" : ""}`}
                  >
                    ★
                  </button>
                ))}
                <span className="ml-2 text-xs text-muted-foreground">
                  {rating > 0 ? `${rating} / 5` : "Not rated"}
                </span>
              </div>
            </div>
            <div className="space-y-1">
              <Label>Remarks</Label>
              <Textarea
                rows={2}
                value={ratingRemarks}
                onChange={(e) => setRatingRemarks(e.target.value)}
                placeholder="Optional notes supporting the rating"
              />
            </div>
          </section>

          {/* Section: Re-hire flag */}
          <section className="flex items-center justify-between rounded-md border border-border bg-secondary/30 p-3">
            <div>
              <Label className="m-0">Do not re-hire</Label>
              <p className="text-xs text-muted-foreground">
                {isAbsconding
                  ? "Auto-enabled because the offboarding type is Absconding."
                  : "Flag this employee as ineligible for re-hiring."}
              </p>
            </div>
            <Switch
              checked={noHire}
              onCheckedChange={(v) => {
                setNoHireTouched(true);
                setNoHire(v);
              }}
            />
          </section>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            disabled={
              !reasonId ||
              !dateOfOffboarding ||
              isSubmitting ||
              !balancesQ.isSuccess ||
              (invReturns.some((r) => r.qty_returned > 0) && !returnDestKey)
            }
            onClick={async () => {
              const name = target.full_name || "This person";
              if (!(await confirmAction({
                title: `End ${name}'s employment?`,
                description: `${name} leaves on ${formatDateFns(parseISO(dateOfOffboarding), "d MMM yyyy")} and comes off the attendance sheets. Sign-in closes once everything held is collected and the exit is complete. Please check that the documents and everything held are recorded above.`,
                confirmText: "Yes, confirm exit", cancelText: "Go back", tone: "warning",
              }))) return;
              onSubmit({
                reasonId,
                noHire,
                details: {
                  date_of_offboarding: dateOfOffboarding || null,
                  date_of_resignation: dateOfResignation || null,
                  date_of_last_working: dateOfLastWorking || null,
                  date_of_pf_update: dateOfPfUpdate || null,
                  date_of_esic_update: dateOfEsicUpdate || null,
                  reason_text: reasonText.trim(),
                  review: review.trim(),
                  asset_returns: assetReturns,
                  inventory_returns: invReturns.filter((r) => r.qty_returned > 0),
                  rating,
                  rating_remarks: ratingRemarks.trim(),
                },
              });
            }}
          >
            {isSubmitting ? "Saving…" : "Confirm offboarding"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReportsToPicker({
  value,
  selfId,
  onChange,
}: {
  value: string | null;
  selfId: string;
  onChange: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const managersQuery = useQuery({
    queryKey: ["employees", "eligible-managers", "all"],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("candidates" as never)
        .select("id,full_name,employee_code,role_key,status,is_enabled")
        .neq("role_key", "guard")
        .in("status", ["approved", "active"])
        .order("full_name", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return (
        (data as unknown as Array<{
          id: string;
          full_name: string;
          employee_code: string;
          role_key: string | null;
          is_enabled: boolean;
        }>) ?? []
      ).filter((c) => c.is_enabled !== false && c.id !== selfId);
    },
  });
  const managers = managersQuery.data ?? [];
  const selected = value ? managers.find((m) => m.id === value) : null;
  const roleLabel = (role: string | null) => (role ? role.replace(/_/g, " ") : "employee");
  return (
    <Field label="Reporting Manager">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className="h-10 w-full justify-start rounded-xl border-border/60 bg-card px-3 text-left text-xs font-normal"
          >
            <span className={cn("truncate", !selected && "text-muted-foreground")}>
              {selected
                ? `${selected.full_name} · ${roleLabel(selected.role_key)}`
                : managersQuery.isLoading
                  ? "Loading…"
                  : "Select a reporting manager"}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(340px,calc(100vw-1rem))] p-0">
          <Command>
            <CommandInput placeholder="Search by name or code…" className="h-9 text-xs" />
            <CommandList className="max-h-[300px]">
              <CommandEmpty>No match found.</CommandEmpty>
              <CommandGroup>
                <CommandItem
                  value="__none__ no reporting manager"
                  className="text-xs"
                  onSelect={() => {
                    setOpen(false);
                    onChange(null);
                  }}
                >
                  — No reporting manager —
                </CommandItem>
                {managers.map((m) => (
                  <CommandItem
                    key={m.id}
                    value={`${m.full_name} ${m.employee_code ?? ""} ${roleLabel(m.role_key)}`}
                    className="text-xs"
                    onSelect={() => {
                      setOpen(false);
                      onChange(m.id);
                    }}
                  >
                    <span className="truncate">{m.full_name}</span>
                    <span className="ml-auto whitespace-nowrap text-[10px] text-muted-foreground">
                      {roleLabel(m.role_key)}
                      {m.employee_code ? ` · ${m.employee_code}` : ""}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Used for approvals, escalations, and the dashboard "reports to" chip.
      </p>
    </Field>
  );
}

function AssetMultiPicker({
  assets,
  value,
  onChange,
  sizes,
  onSizesChange,
  uniformIncluded = true,
  uniformFeeAmount = 0,
}: {
  assets: {
    id: string;
    name: string;
    category: string;
    available_qty?: number;
    unit_price?: number;
  }[];
  value: string[];
  onChange: (ids: string[]) => void;
  sizes?: Record<string, string>;
  onSizesChange?: (next: Record<string, string>) => void;
  uniformIncluded?: boolean;
  uniformFeeAmount?: number;
}) {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedSet = useMemo(() => new Set(value), [value]);
  const selected = useMemo(
    () => assets.filter((a) => selectedSet.has(a.id)),
    [assets, selectedSet],
  );

  // Only surface assets that actually have live inventory available.
  // Stock-tracked items need stock; Asset Manager items without stock tracking are always pickable.
  const pickable = useMemo(() => assets.filter((a) => a.available_qty == null || a.available_qty > 0), [assets]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return pickable;
    return pickable.filter((a) =>
      matchesSearchText(needle, [a.name, a.category]),
    );
  }, [query, pickable]);

  const grouped = useMemo(() => {
    const groups = new Map<string, typeof assets>();
    for (const a of filtered) {
      const key = a.category || "—";
      const arr = groups.get(key) ?? [];
      arr.push(a);
      groups.set(key, arr);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  const toggle = (id: string) => {
    if (selectedSet.has(id)) {
      onChange(value.filter((v) => v !== id));
      if (sizes && onSizesChange && sizes[id] != null) {
        const next = { ...sizes };
        delete next[id];
        onSizesChange(next);
      }
    } else onChange([...value, id]);
  };

  const isUniform = (a: { category: string; name: string }) =>
    /uniform/i.test(a.category ?? "") || /uniform/i.test(a.name ?? "");

  const flatUniformFee = !uniformIncluded && uniformFeeAmount > 0 ? uniformFeeAmount : 0;

  const priceFor = (a: { category: string; name: string; unit_price?: number }) => {
    if (isUniform(a)) {
      // Uniform included in the contract, or charged as a single unit-level flat fee.
      if (uniformIncluded || flatUniformFee > 0) return 0;
    }
    return Number(a.unit_price ?? 0) || 0;
  };

  const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const uniformSelected = selected.filter(isUniform);
  const totalRecoverable =
    selected.reduce((sum, a) => sum + priceFor(a), 0) +
    (uniformSelected.length > 0 ? flatUniformFee : 0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const frame = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div className="space-y-2">
      <div className="rounded-md border border-input bg-background">
        <div className="flex flex-wrap gap-1.5 p-2 min-h-[44px]">
          {selected.length === 0 && (
            <span className="self-center px-1 text-sm text-muted-foreground">
              No assets assigned — click "Add asset" to assign company assets.
            </span>
          )}
          {selected.map((a) => {
            const uni = isUniform(a);
            const price = priceFor(a);
            return (
              <Badge
                key={a.id}
                variant="secondary"
                className="flex items-center gap-1.5 pl-2 pr-1 py-1 text-xs font-normal"
              >
                <span className="font-medium">{a.name}</span>
                <span className="opacity-60 text-[10px]">· {a.category}</span>
                {uni && uniformIncluded ? (
                  <span className="rounded bg-emerald-500/15 px-1 py-[1px] text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    ₹0 · Included
                  </span>
                ) : price > 0 ? (
                  <span className="rounded bg-amber-500/15 px-1 py-[1px] text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                    {inr(price)}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="ml-1 rounded p-0.5 opacity-70 hover:bg-background/30 hover:opacity-100"
                  title="Remove"
                  onClick={(e) => {
                    e.preventDefault();
                    toggle(a.id);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            );
          })}
        </div>
        {selected.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-2.5 py-1.5 text-[11px]">
            <span className="text-muted-foreground">
              {uniformSelected.length > 0 && uniformIncluded
                ? "Uniform items are included in this unit's contract (₹0 to the staff member)."
                : uniformSelected.length > 0 && flatUniformFee > 0
                  ? `Uniform is not included — a flat uniform fee of ${inr(flatUniformFee)} set on this unit will be recovered from the staff member.`
                  : uniformSelected.length > 0
                    ? "Uniform is not included — value shown will be recoverable from the staff member."
                    : "Values shown are recoverable against the staff member."}
            </span>
            <span className="font-semibold text-foreground">
              Recoverable total: {inr(totalRecoverable)}
            </span>
          </div>
        )}
      </div>

      {onSizesChange && uniformSelected.length > 0 && (
        <div className="rounded-md border border-dashed border-primary/40 bg-primary/5 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-primary">
            Uniform sizes
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {uniformSelected.map((a) => (
              <div key={a.id} className="flex items-center gap-2">
                <Label className="flex-1 text-xs">{a.name}</Label>
                <Select
                  value={(sizes ?? {})[a.id] ?? ""}
                  onValueChange={(v) => onSizesChange({ ...(sizes ?? {}), [a.id]: v })}
                >
                  <SelectTrigger className="h-8 w-28">
                    <SelectValue placeholder="Size" />
                  </SelectTrigger>
                  <SelectContent>
                    {[
                      "XS",
                      "S",
                      "M",
                      "L",
                      "XL",
                      "XXL",
                      "XXXL",
                      "28",
                      "30",
                      "32",
                      "34",
                      "36",
                      "38",
                      "40",
                      "42",
                      "44",
                      "46",
                    ].map((sz) => (
                      <SelectItem key={sz} value={sz}>
                        {sz}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="font-normal"
          onClick={() => setOpen((prev) => !prev)}
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          {open
            ? "Close asset selector"
            : selected.length === 0
              ? "Add asset…"
              : "Add / manage assets…"}
        </Button>

        {open ? (
          <div className="rounded-md border border-border bg-background">
            <div className="border-b border-border p-2">
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name or category…"
              />
            </div>
            <div className="p-2 sm:max-h-[340px] sm:overflow-y-auto">
              {grouped.length === 0 ? (
                <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                  No matching assets available in inventory.
                </div>
              ) : (
                <div className="space-y-3">
                  {grouped.map(([cat, list]) => (
                    <div key={cat} className="space-y-1.5">
                      <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        {cat}
                      </div>
                      <div className="space-y-1">
                        {list.map((a) => {
                          const checked = selectedSet.has(a.id);
                          return (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => toggle(a.id)}
                              className={cn(
                                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                                checked ? "bg-primary/10 text-foreground" : "hover:bg-secondary",
                              )}
                            >
                              <Check
                                className={cn(
                                  "h-4 w-4 shrink-0",
                                  checked ? "opacity-100" : "opacity-0",
                                )}
                              />
                              <span className="flex-1 truncate">{a.name}</span>
                              <span className="text-[10px] text-muted-foreground">
                                {a.category}
                              </span>
                              {(() => {
                                const uni = isUniform(a);
                                const price = priceFor(a);
                                if (uni && uniformIncluded) {
                                  return (
                                    <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                      ₹0 · Free
                                    </span>
                                  );
                                }
                                if (price > 0) {
                                  return (
                                    <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                      {inr(price)}
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                              {a.available_qty != null && (
                                <span className="ml-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                                  {a.available_qty} in stock
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function MultiUnitPicker({
  units,
  value,
  onChange,
  disabled = false,
  emptyMessage = "No units found.",
  contractState,
}: {
  units: UnitLite[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  emptyMessage?: string;
  contractState?: Record<string, UnitContractState>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const contractStateQuery = useUnitContractState();
  const unitContractState = contractState ?? contractStateQuery.data;

  const selectedSet = useMemo(() => new Set(value), [value]);
  const selectedUnits = useMemo(
    () => value.map((id) => units.find((u) => u.id === id)).filter(Boolean) as UnitLite[],
    [value, units],
  );

  const filteredUnits = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return units;
    return units.filter((u) =>
      matchesSearchText(needle, [u.code, u.name, u.customer_name ?? "", u.id]),
    );
  }, [query, units]);

  // Group filtered units by customer/organization
  const grouped = useMemo(() => {
    const groups = new Map<string, UnitLite[]>();
    for (const u of filteredUnits) {
      const key = u.customer_name || "—";
      const arr = groups.get(key) ?? [];
      arr.push(u);
      groups.set(key, arr);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredUnits]);

  const toggle = (id: string) => {
    if (selectedSet.has(id)) {
      onChange(value.filter((v) => v !== id));
    } else {
      onChange([...value, id]);
    }
  };

  const removeOne = (id: string) => onChange(value.filter((v) => v !== id));

  const makePrimary = (id: string) => {
    if (value[0] === id) return;
    onChange([id, ...value.filter((v) => v !== id)]);
  };

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }

    const frame = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div className="space-y-2">
      {/* Chips of selected units */}
      <div className="flex flex-wrap gap-1.5 rounded-md border border-input bg-background p-2 min-h-[44px]">
        {selectedUnits.length === 0 && (
          <span className="self-center px-1 text-sm text-muted-foreground">
            No units selected — click "Add unit" to assign.
          </span>
        )}
        {selectedUnits.map((u, idx) => {
          const isPrimary = idx === 0;
          return (
            <Badge
              key={u.id}
              variant={isPrimary ? "default" : "secondary"}
              className={cn(
                "flex items-center gap-1.5 pl-2 pr-1 py-1 text-xs font-normal",
                isPrimary && "ring-1 ring-primary/40",
              )}
            >
              {isPrimary && (
                <span className="text-[9px] font-bold uppercase tracking-wider opacity-70">
                  Primary
                </span>
              )}
              <span className="font-mono font-semibold">{u.code}</span>
              <span className="opacity-80">· {u.name}</span>
              {u.customer_name && (
                <span className="opacity-60 text-[10px]">({u.customer_name})</span>
              )}
              {!isPrimary && (
                <button
                  type="button"
                  className="ml-1 inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary transition hover:bg-primary hover:text-primary-foreground"
                  title="Make this the primary unit — a fresh posting order will be emailed on save"
                  onClick={(e) => {
                    e.preventDefault();
                    makePrimary(u.id);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <Check className="h-3 w-3" />
                  Set primary
                </button>
              )}

              <button
                type="button"
                className="ml-0.5 rounded p-0.5 opacity-70 hover:bg-background/30 hover:opacity-100"
                title="Remove"
                onClick={(e) => {
                  e.preventDefault();
                  removeOne(u.id);
                }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          );
        })}
      </div>

      <div className="space-y-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          data-no-confirm="true"
          className="font-normal"
          onClick={() => setOpen((prev) => !prev)}
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          {open
            ? "Close unit selector"
            : selectedUnits.length === 0
              ? "Add unit…"
              : "Add / manage units…"}
        </Button>

        {open ? (
          <div className="rounded-md border border-border bg-background">
            <div className="border-b border-border p-2">
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by code, name or organization…"
              />
            </div>
            <div className="p-2 sm:max-h-[340px] sm:overflow-y-auto">
              {grouped.length === 0 ? (
                <div className="px-2 py-6 text-center text-sm text-muted-foreground">
                  {emptyMessage}
                </div>
              ) : (
                <div className="space-y-3">
                  {grouped.map(([orgName, list]) => (
                    <div key={orgName} className="space-y-1.5">
                      <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        {orgName}
                      </div>
                      <div className="space-y-1">
                        {list.map((u) => {
                          const checked = selectedSet.has(u.id);
                          return (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => toggle(u.id)}
                              className={cn(
                                "flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left transition-colors",
                                checked
                                  ? "border-primary bg-primary/5"
                                  : "border-border hover:bg-muted/40",
                              )}
                            >
                              <div
                                className={cn(
                                  "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                                  checked
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-input bg-background",
                                )}
                              >
                                {checked ? <Check className="h-3 w-3" /> : null}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                                  <span>
                                    <b>{u.code}</b> · {u.name}
                                  </span>
                                  {unitContractState && unitContractState[u.id] !== "active" ? (
                                    <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                                      {unitContractState[u.id] === "expired"
                                        ? "Contract expired"
                                        : "No contract"}
                                    </span>
                                  ) : null}
                                </div>
                                {u.customer_name ? (
                                  <div className="text-[11px] text-muted-foreground">
                                    {u.customer_name}
                                  </div>
                                ) : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
              <span>
                {value.length} selected
                {value.length > 0 ? " — first one is Primary" : ""}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-[11px]"
                onClick={() => setOpen(false)}
              >
                Done
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DesignationPicker({
  designations,
  value,
  onChange,
  disabled = false,
  emptyMessage = "No designations found.",
}: {
  designations: DesignationLite[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  emptyMessage?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const selected = value ? designations.find((d) => d.id === value) : null;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return designations;
    return designations.filter((d) =>
      matchesSearchText(needle, [d.code ?? "", d.name]),
    );
  }, [query, designations]);

  useEffect(() => {
    if (open) {
      const id = requestAnimationFrame(() =>
        searchInputRef.current?.focus({ preventScroll: true }),
      );
      return () => cancelAnimationFrame(id);
    }
  }, [open]);

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        className="w-full justify-between font-normal"
        onClick={() => setOpen((o) => !o)}
      >
        {selected ? (
          <span className="truncate">
            {selected.code ? (
              <>
                <b>{selected.code}</b> ·{" "}
              </>
            ) : null}
            {selected.name}
          </span>
        ) : (
          <span className="text-muted-foreground">Search designation…</span>
        )}
        <Search className="ml-2 h-4 w-4 shrink-0 opacity-50" />
      </Button>
      {open && (
        <div className="rounded-md border bg-popover p-2 space-y-2">
          <Input
            ref={searchInputRef}
            placeholder="Search designations…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8"
          />
          <div className="max-h-64 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="text-xs text-muted-foreground px-2 py-3">{emptyMessage}</div>
            ) : (
              filtered.map((d) => {
                const isSel = d.id === value;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      onChange(d.id);
                      setQuery("");
                      setOpen(false);
                    }}
                    className={`w-full text-left px-2 py-1.5 rounded-sm hover:bg-accent flex flex-col ${isSel ? "bg-accent" : ""}`}
                  >
                    <span className="font-medium text-sm">{d.name}</span>
                    {d.code ? (
                      <span className="text-xs text-muted-foreground">{d.code}</span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function toTitle(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function CandidateDesignationsEditor({
  candidateId,
  primaryDesignationId,
  designations,
}: {
  candidateId: string;
  primaryDesignationId: string | null;
  designations: DesignationLite[];
}) {
  const qc = useQueryClient();
  const qk = ["candidate-designations", candidateId];
  const { data: rows = [] } = useQuery({
    queryKey: qk,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("candidate_designations" as never)
        .select("id, designation_id, is_primary")
        .eq("candidate_id", candidateId);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; designation_id: string; is_primary: boolean }>;
    },
  });
  const [picker, setPicker] = useState("");
  const extras = rows.filter((r) => r.designation_id !== primaryDesignationId);
  const dMap = useMemo(() => new Map(designations.map((d) => [d.id, d.name])), [designations]);

  const add = async () => {
    if (!picker) return;
    if (rows.some((r) => r.designation_id === picker)) {
      toast.error("Already assigned");
      return;
    }
    const { error } = await supabase
      .from("candidate_designations" as never)
      .insert({ candidate_id: candidateId, designation_id: picker, is_primary: false } as never);
    if (error) {
      toast.error(error.message);
      return;
    }
    void logActivity({
      module: "Candidate Designations",
      action: "Add additional designation",
      entityType: "candidate_designations",
      entityLabel: dMap.get(picker) ?? picker,
      details: { candidate_id: candidateId, designation_id: picker },
    });
    setPicker("");
    qc.invalidateQueries({ queryKey: qk });
  };

  const remove = async (id: string, did: string) => {
    const { error } = await supabase
      .from("candidate_designations" as never)
      .delete()
      .eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    void logActivity({
      module: "Candidate Designations",
      action: "Remove additional designation",
      entityType: "candidate_designations",
      entityLabel: dMap.get(did) ?? did,
      details: { candidate_id: candidateId, designation_id: did },
    });
    qc.invalidateQueries({ queryKey: qk });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5 rounded-md border border-input bg-muted/30 p-2 min-h-[44px]">
        {extras.length === 0 ? (
          <span className="self-center px-1 text-sm text-muted-foreground">
            No additional designations.
          </span>
        ) : (
          extras.map((r) => (
            <Badge key={r.id} variant="secondary" className="font-normal gap-1">
              {dMap.get(r.designation_id) ?? r.designation_id}
              <button
                type="button"
                className="ml-1 text-muted-foreground hover:text-foreground"
                onClick={() => remove(r.id, r.designation_id)}
              >
                ×
              </button>
            </Badge>
          ))
        )}
      </div>
      <div className="flex gap-2">
        <Select value={picker} onValueChange={setPicker}>
          <SelectTrigger className="h-9">
            <SelectValue placeholder="Add another designation…" />
          </SelectTrigger>
          <SelectContent>
            {designations
              .filter(
                (d) =>
                  d.id !== primaryDesignationId && !rows.some((r) => r.designation_id === d.id),
              )
              .map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Button type="button" size="sm" variant="outline" onClick={add} disabled={!picker}>
          Add
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Used by attendance to keep days apart when this person works on more than one designation.
      </p>
    </div>
  );
}
