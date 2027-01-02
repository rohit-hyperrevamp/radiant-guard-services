import { OldRecordsButton } from "@/components/OldRecordsButton";
import { LeadFromTag } from "@/components/sales/LeadFromTag";
import { fmtDate } from "@/lib/crm";
import { dutyLimitLabel } from "@/lib/duty-limit";
import { ClientView, ContractEditAccess } from "@/components/sales/ClientView";
import { ClientRecordDialog } from "@/components/ClientRecordView";
import { SalesViewToggle } from "@/components/sales/SalesViewToggle";
import { addDaysISO, contractEndsWithin, todayIST } from "@/lib/contract-renewals";
import { rankBySearch } from "@/lib/search-match";
import { useUnitAliases } from "@/lib/unit-alias";
import { Link as RouterLink } from "@tanstack/react-router";
import { createFileRoute } from "@tanstack/react-router";
import { ContractHistoryPanel } from "@/components/ContractHistoryPanel";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { ContractExportDialog } from "@/components/ContractExportDialog";
import {
  CheckCircle2,
  Copy,
  Download,
  Edit2,
  Eye,
  FileSpreadsheet,
  FileText,
  MoreHorizontal,
  Plus,
  RefreshCcw,
  ShieldAlert,
  Upload,
  Users,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { ContractApprovalDialog, type ApprovalMode } from "@/components/ContractApprovalDialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { csvDate, downloadCsv } from "@/lib/csv-export";
import { useDependencyCounts } from "@/components/DeleteGuardButton";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { toast } from "sonner";
import { CopyableId } from "@/components/CopyableId";
import { confirmAction, notifySaved } from "@/components/ConfirmProvider";
import { PageHeader, PageInsights, PageStat } from "@/components/PageHeader";
import { InsightStrip } from "@/components/viz/InsightStrip";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu, type RegisterTab, type RowAction } from "@/components/RegisterCard";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContractCopySection } from "@/components/ContractCopySection";
import { RateAttachments } from "@/components/RateAttachments";
import { ClientAgreementDetails } from "@/components/ClientAgreementDetails";
import { uniqueRowsById } from "@/lib/supabase-batch";
import { useSessionState } from "@/lib/use-session-state";
import { RadiantOfficesToggle } from "@/components/RadiantOfficesToggle";
import { TemporaryClientsToggle } from "@/components/TemporaryClientsToggle";
import { pickTemporary, useTemporaryClientIds } from "@/lib/temporary-clients";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/form-copy";
import { ContractFormDialog, fetchContractForEdit } from "@/components/contracts/ContractFormDialog";
import { SalaryBreakdownTable } from "@/components/contracts/SalaryBreakdownTable";
import { exportContractToXlsx, importContractFromXlsx, inspectContractWorkbook } from "@/lib/contract-xlsx";
import {
  addMonthsISO,
  type ApprovalStatus,
  type ClientContract,
  type ContractStatus,
  gstOptionLabel,
  persistResources,
  type ProspectStage,
  QK,
  type RecordType,
  useContractResources,
  useContracts,
} from "@/lib/contract-records";
import {
  useAllowanceTypes,
  useBillingTypes,
  useCostComponentOptions,
  useDesignations,
  usePayrollDayBases,
  usePayrollWindows,
  useServiceTypes,
} from "@/lib/contract-masters";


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

function ClientContractsPage() {
  const qc = useQueryClient();
  const {
    items: allItems,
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
  const [onlyTemporary, setOnlyTemporary] = useSessionState<boolean>("admin.contracts.client-contracts:temporary", false);
  const temporaryIds = useTemporaryClientIds();
  const items = useMemo(() => pickTemporary(allItems, onlyTemporary && !showOffices, temporaryIds, (c) => c.unitId), [allItems, onlyTemporary, showOffices, temporaryIds]);
  const temporaryCount = useMemo(() => new Set(allItems.map((c) => c.unitId).filter((id) => id && temporaryIds.has(id))).size, [allItems, temporaryIds]);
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
            <OldRecordsButton label="Old contracts" kinds={["contract", "client", "organization", "client_contact", "client_document", "branch", "service_request"]} />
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
            {showOffices ? null : <TemporaryClientsToggle on={onlyTemporary} count={temporaryCount} onChange={setOnlyTemporary} />}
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
      <div className="max-sm:pt-2"><SalesViewToggle active="contracts" /></div>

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
            if (peek.existing) throw new Error(`Contract ${peek.code} is already in Radiant. An Excel file holds only part of a contract (not its dated rates, salary side or proofs), so it cannot replace one. Open the contract and edit it, or use Duplicate.`);
            const res = await importContractFromXlsx(buf);
            toast.success(
`Contract ${res.contractCode} added from Excel. It is waiting for approval.`,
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
              label: renewalDays != null ? `Ending ≤ ${renewalDays} days` : "Renewals in 6 months",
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
                  Pending Approval <span className="ml-1.5 text-xs text-muted-foreground">({statusCounts.prospect.pending_approval})</span>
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
              allLabel="All sites"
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
                  ? `Ending by ${fmtDate(addDaysISO(todayIST(), renewalDays))} (next ${renewalDays} days)`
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
                    <LeadFromTag contractId={c.id} />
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
              onEditContract={canEdit && !isHrReadOnly ? (id) => {
                // The contract picked in the view, as it is saved now: not the list's older copy.
                void fetchContractForEdit(id).then((c) => { setEditing(c); setFormOpen(true); }, (e) => toast.error(errorText(e, "The contract could not be opened")));
              } : undefined} />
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
