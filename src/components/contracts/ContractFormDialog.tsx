import { formatDate } from "@/lib/format";
import { WhyHint } from "@/components/WhyHint";
import { DutyCountSection } from "@/components/contracts/DutyCountSection";
import { postDaysFor } from "@/lib/weekly-off-top-up";
import { dutyPeriodAt } from "@/lib/duty-period";
import { dutyLimitLabel } from "@/lib/duty-limit";
import { whyNoSalaryStructure } from "@/lib/why";
import { INVOICE_ED_MODES, INVOICE_ED_UNITS, type InvoiceEdMode, type InvoiceEdUnit } from "@/lib/invoice-split";
import { isBillingAddOn } from "@/lib/contract-billing-addons";
import { mergePayItems, payItemKey, standardPayItemName } from "@/lib/pay-item-names";
import { unknownFormulaVariables } from "@/lib/payroll-calc";
import { Switch } from "@/components/ui/switch";
import { ResourceRateRevisions } from "@/components/ResourceRateRevisions";
import { RateStartChoiceDialog } from "@/components/contracts/RateStartChoiceDialog";
import { applyRoleRateChange, findRoleRateChanges, keepOldRate, needsStartChoice, onWrongRate, type RoleChangeWhen, type RoleRateChange } from "@/lib/contract-role-change";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDropdownSearch } from "@/components/dropdown-search";
import { Check, ChevronsUpDown, Copy, Lock, Download, Edit2, Eye, Plus, Users, Trash2, X } from "lucide-react";
import { OrgUnitQuickCreateDialog } from "@/components/OrgUnitChain";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { csvDate, openExport } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { GuidedForm, SelfSavingArea, useGuidedFormCloseGuard, useGuidedFormDraft, type GuidedFormStep } from "@/components/GuidedForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ContractCopySection } from "@/components/ContractCopySection";
import { ClientAgreementDetails } from "@/components/ClientAgreementDetails";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { fetchAllPages } from "@/lib/supabase-batch";
import { payrollPeriodForMonth } from "@/lib/payroll-period";
import { contractMonthlyBilling, contractDailyBilling } from "@/lib/contract-rate-display";
import { periodDateList } from "@/lib/mis-billing";
import { generateNextProspectCode } from "@/lib/contract-codes";
import { cn } from "@/lib/utils";
import { ResourceFormDialog } from "@/components/contracts/ResourceFormDialog";
import {
  addMonthsISO,
  type ClientContract,
  type GstOption,
  gstOptionLabel,
  persistResources,
  QK_CONTRACT_DIRECTORY,
  rowToContract,
  useContractResources,
  useContracts,
} from "@/lib/contract-records";
import {
  type PayrollWindow,
  useBillingDayBases,
  useBillingTypes,
  useDesignations,
  usePayrollDayBases,
  usePayrollWindows,
  useRolesList,
  useServiceTypes,
} from "@/lib/contract-masters";
import { cloneContractResource, type ContractResource, serializeContractResources } from "@/lib/contract-lines";
import { Field } from "@/components/contracts/ContractField";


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
      // An approved contract that has ended stays ended: only a first approval switches it on.
      status: current?.approvalStatus === "approved" ? payload.status : "active",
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


function nextProspectCode(existing: string[]): string {
  let max = 0;
  for (const code of existing) {
    const m = code?.match(/PROS-(\d+)/i);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `PROS-${String(max + 1).padStart(4, "0")}`;
}


export function ContractFormDialog({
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
  const [invoiceEdMode, setInvoiceEdMode] = useState<InvoiceEdMode | null>("combined");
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
  /** Running or ended, changed here only for an approved contract. */
  const [runStatus, setRunStatus] = useState<ClientContract["status"] | null>(null);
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
      // Not chosen yet stays "not chosen": saving must not turn it into Combined (Extra Duty would lose its own rate).
      setInvoiceEdMode(editing.invoiceEdMode ?? null);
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
      setRunStatus(editing.status);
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
      setRunStatus(null);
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
        if (problem) { toast.warning(`${steps[index].label} — still to fill: ${problem}`); break; }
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
  const roleDesignations = useDesignations();
  const roleName = (id: string) => roleDesignations.find((d) => d.id === id)?.name ?? "This designation";
  const [startChoice, setStartChoice] = useState<{ changes: RoleRateChange[]; choose: (w: RoleChangeWhen | null) => void } | null>(null);
  const saveContract = async () => {
    if (!unitId) { toast.error("Select a client"); setStepKey("client"); return; }
    // Read date controls directly at submit time as well as from React state.
    // Native date pickers can retain a just-selected value until blur; relying
    // only on the preceding change event can otherwise submit the old date.
    const submittedStartDate = startDateInputRef.current?.value ?? startDate;
    const submittedEndDate = endDateInputRef.current?.value ?? endDate;
    // An end before the start covers no month: the site would drop out of attendance, payroll and invoices.
    if (submittedStartDate && submittedEndDate && submittedEndDate < submittedStartDate) {
      toast.error("The contract end date is before its start date"); return;
    }
    if (runStatus === "expired" && !submittedEndDate) {
      toast.error("Enter the date this contract ended"); return;
    }
    // One date pair (owner 15-Dec): expiry/renewal = the agreement/contract end date, never a separate date.
    const submittedExpiryDate = submittedEndDate || "";
    const payload = applyApprovalPickerToPayload({
      contractCode, prospectCode, recordType: editing?.recordType ?? "prospect", unitId,
      startDate: submittedStartDate, endDate: submittedEndDate,
      expiryDate: submittedExpiryDate, originalStartDate: originalStartDate || submittedStartDate, renewalCount, description,
      serviceTypeId: serviceTypeId || null, payrollWindowId: payrollWindowId || null,
      billingTypeId: billingTypeId || null, invoiceEdMode, invoiceEdUnit, invoiceWholeEdDayRate, invoiceMainFillsPosts, invoiceMainFillsFrom: invoiceMainFillsFrom || null, salaryGuardCountFrom: salaryGuardCountFrom || null, salaryGuardSecondDuty, salaryDutyLimit, invoiceDutyLimit, experienceRates, experienceMonths: Number(experienceMonths) > 0 ? Number(experienceMonths) : 12, salaryFillFromBilling, invoiceHourlyEdAsDays, invoicePerDutyLabel, invoiceDoubleShift2x, invoiceDoubleShiftFrom: invoiceDoubleShiftFrom || null, invoiceDoubleShiftUntil: invoiceDoubleShiftUntil || null, gstOption, woAsPresent, status: runStatus ?? editing?.status ?? "inactive",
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
    // A changed rate must reach the rate that bills now; when bills are already made, ask from when (owner 28-Dec).
    let rateChanges: RoleRateChange[] = [];
    let when: RoleChangeWhen = "current";
    if (editing) {
      try { rateChanges = await findRoleRateChanges(editing.id, existingResources.map(cloneContractResource), resources.map(cloneContractResource)); }
      catch (e) { toast.error(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? "Could not check the rates")); return; }
      const wrong = rateChanges.find(onWrongRate);
      if (wrong) {
        await confirmAction({
          title: "This change would not reach the bill",
          description: `${roleName(wrong.designationId)} is billed by its rate from ${new Date(`${wrong.effect.rate_from}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}, which has other amounts than the ones you edited. Open that rate under ${roleName(wrong.designationId)} on the next screen and revise it there. Nothing was saved.`,
          confirmText: "Take me to the right rate", hideCancel: true, tone: "warning",
        });
        setStepKey("resources");
        return;
      }
      const ask = rateChanges.filter(needsStartChoice);
      if (ask.length) {
        const chosen = await new Promise<RoleChangeWhen | null>((choose) => setStartChoice({ changes: ask, choose }));
        setStartChoice(null);
        if (!chosen) return;
        when = chosen;
      }
    }
    const ok = (when === "next" || rateChanges.some(needsStartChoice)) || await confirmAction({
      title: editing ? "Confirm changes?" : "Create contract?",
      description: editing ? "Save contract changes? Updates will apply to payroll." : "This will create the contract and save all resource details.",
      confirmText: editing ? "Yes, Save Changes" : "Create Contract", cancelText: "Review Again",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const later = when === "next" ? new Set(rateChanges.filter(needsStartChoice).map((c) => c.resourceId)) : new Set<string>();
      const saved = new Map(existingResources.map((r) => [String(r.id), r]));
      const resourcesToSave = resources.map((r) => (r.id && later.has(String(r.id)) ? cloneContractResource(keepOldRate(cloneContractResource(saved.get(String(r.id))!), cloneContractResource(r))) : cloneContractResource(r)));
      // The rate that bills now is changed first: if that is refused, nothing is saved, so role and rate never differ.
      const now = rateChanges.filter((c) => !later.has(c.resourceId));
      const reached: [RoleRateChange, string][] = [];
      for (const c of now) {
        try { reached.push([c, await applyRoleRateChange(c, "current")]); }
        catch (e) { toast.error(`Not saved. The rate of ${roleName(c.designationId)} could not be changed: ${(e as { message?: string })?.message ?? "please try again"}`, { duration: 15000 }); return; }
      }
      const err = await onSubmit(payload, resourcesToSave);
      if (err) toast.error(reached.some(([, from]) => from !== "role") ? `${err} The billed rate is already changed, please save the contract again.` : err);
      else {
        for (const [c, from] of reached) if (from !== "role") toast.success(`${roleName(c.designationId)}: the rate billed from ${from} is changed too`);
        for (const c of rateChanges.filter((x) => later.has(x.resourceId))) {
          try {
            const from = await applyRoleRateChange(c, "next");
            if (from !== "role") toast.success(`${roleName(c.designationId)}: new rate starts ${from}`);
          } catch (e) {
            toast.error(`The contract is saved, but the new rate of ${roleName(c.designationId)} is not: ${(e as { message?: string })?.message ?? "please try again"}`, { duration: 15000 });
          }
        }
        if (rateChanges.length) for (const key of [["admin", "contract-resources", editing?.id], ["crm", "client"], ["invoice-compute"], ["payroll-register-compute"], ["dashboard-pnl"]]) void qc.invalidateQueries({ queryKey: key }); setSavedResourcesSnapshot(serializeContractResources(resourcesToSave)); setHasStagedResourceChanges(false); draft.clear(); onOpenChange(false); }
    } finally { setSaving(false); }
  };

  const closeGuard = useGuidedFormCloseGuard(() => onOpenChange(false));
  return (
    <Dialog open={open} onOpenChange={closeGuard.onOpenChange}>
      <DialogContent data-workspace="" className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-card p-0 sm:rounded-2xl sm:border">
        {startChoice && <RateStartChoiceDialog changes={startChoice.changes} nameOf={roleName} onChoose={startChoice.choose} onClose={() => startChoice.choose(null)} />}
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
            <div className="grid items-start gap-4 sm:grid-cols-2">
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
                  iso ? formatDate(iso, true) : "—";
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
              {editing?.approvalStatus === "approved" && canManageApproval && runStatus ? (
                <Field label="This contract is">
                  <Select value={runStatus} onValueChange={(v) => setRunStatus(v as ClientContract["status"])}>
                    <SelectTrigger aria-label="This contract is"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Running</SelectItem>
                      <SelectItem value="expired">Ended</SelectItem>
                      {editing.status === "inactive" ? <SelectItem value="inactive">Switched off</SelectItem> : null}
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {runStatus === "expired"
                      ? "The client leaves the active list after the end date. Attendance, payroll and bills up to that date stay."
                      : "It keeps running after the end date until you mark it Ended."}
                  </p>
                </Field>
              ) : null}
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
                  {invoiceEdMode === null ? (
                    <p className="mt-1.5 text-[11px] text-muted-foreground">Not chosen — each role's own Extra Duty rate and the organisation's invoice setting decide. Pick one to fix it for this contract.</p>
                  ) : null}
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
              newContract={(editing?.recordType ?? "prospect") !== "client"}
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
            contractWoPaid={woAsPresent}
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
                <div><dt className="text-xs text-muted-foreground">Period</dt><dd className="mt-1 font-medium">{formatDate(startDate)} to {formatDate(endDate)}</dd></div>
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
          contractWoPaid={woAsPresent}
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
  contractWoPaid = false,
}: {
  contractWoPaid?: boolean;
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
                        contractWoPaid={contractWoPaid}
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
          contractWoPaid={contractWoPaid}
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


/** One contract as the edit form needs it, read fresh from the database. */
export async function fetchContractForEdit(contractId: string): Promise<ClientContract> {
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
    queryFn: () => fetchContractForEdit(contractId),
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
