import { normalizeDutyLimit } from "@/lib/duty-limit";
import { invoiceEdModeForSave, normalizeInvoiceEdMode, normalizeInvoiceEdUnit, type InvoiceEdMode, type InvoiceEdUnit } from "@/lib/invoice-split";
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { notifyApprovers } from "@/lib/notifications";
import { fetchAllPages, uniqueRowsById } from "@/lib/supabase-batch";
import { fetchActiveClientIds } from "@/lib/active-clients";
import { oneRead } from "@/lib/one-read";
import { generateNextContractCode, generateNextProspectCode, isUniqueViolation } from "@/lib/contract-codes";
import { useSessionState } from "@/lib/use-session-state";
import { cloneContractResource, type ContractResource, contractResourceToRow, mapContractResourceRow } from "@/lib/contract-lines";



export type GstOption = "csgst" | "igst" | "none" | "igst_always";
/** What the invoice really does with the saved choice ("csgst" / "igst" are both decided by state). */
export const gstOptionLabel = (o: string | null | undefined) => (o === "none" ? "No GST" : o === "igst_always" ? "Always IGST" : "By state (CGST + SGST or IGST)");
export type ContractStatus = "active" | "inactive" | "expired";
export type ApprovalStatus = "pending" | "approved" | "rejected";
export type RecordType = "prospect" | "client";
export type ProspectStage =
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

export type ClientContract = {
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

/**
 * Header of a copied contract: every setting as on the source, but unsigned, inactive and waiting for
 * its own approval — an approval belongs to the contract it was given for. The signature columns are
 * NOT NULL in the database, so "none" is an empty text.
 */
export function duplicateContractHeader(
  src: Record<string, unknown>,
  to: { contractCode: string | null; prospectCode: string; createdBy: string | null },
): Record<string, unknown> {
  const { id: _id, created_at: _created, updated_at: _updated, ...copy } = src;
  return {
    ...copy,
    contract_code: to.contractCode,
    prospect_code: to.prospectCode,
    status: "inactive",
    created_by: to.createdBy,
    signed_at: null,
    company_signature_data: "",
    signed_pdf_url: "",
    approval_status: "pending",
    approved_by: null,
    approved_at: null,
    rejected_by: null,
    rejected_at: null,
    rejection_reason: "",
  };
}

// Add N months to an ISO yyyy-mm-dd date string. Returns "" on empty input.
export function addMonthsISO(iso: string, months: number): string {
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


export const QK = ["admin", "client-contracts"] as const;
export const QK_CONTRACT_DIRECTORY = ["admin", "contract-directory"] as const;


export function rowToContract(r: Record<string, unknown>): ClientContract {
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

/**
 * A unit may hold at most ONE active client contract at a time. Expired /
 * pending / lost contracts for the same unit are fine. Throws when another
 * active contract already exists for the unit.
 */
export async function assertSingleActiveContract(unitId: string, excludeId?: string | null) {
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

const REGISTER_PAGE = 1000;
const REGISTER_CONCURRENCY = 6;

/** The register's columns; `contract_register_rows()` returns exactly these (contract-register-rows.test.ts). */
export const REGISTER_COLS =
  "id,contract_code,prospect_code,record_type,prospect_stage,promoted_at,unit_id,start_date,end_date,expiry_date,original_start_date,renewal_count,description,service_type_id,payroll_window_id,billing_type_id,invoice_ed_mode,invoice_ed_unit,invoice_whole_ed_day_rate,invoice_main_fills_posts,invoice_main_fills_from,salary_guard_count_from,salary_guard_second_duty,salary_duty_limit,invoice_duty_limit,experience_rates,experience_months,salary_fill_from_billing,invoice_hourly_ed_as_days,invoice_per_duty_label,invoice_double_shift_2x,invoice_double_shift_from,invoice_double_shift_until,gst_option,wo_as_present,status,approval_status,rejection_reason,created_by,created_at";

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

export function useContracts({ load = true }: { load?: boolean } = {}) {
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
          // One answer with only the contracts this list shows (active sites and prospects): about
          // 6,700 of 17,000. Paged reads stay as the fallback, in parallel once the count is known.
          oneRead<Record<string, unknown>>(supabase, "contract_register_rows", {}, () => fetchRegisterPagesParallel((from, to, withCount) =>
            supabase
              .from("client_contracts" as never)
              .select(REGISTER_COLS, withCount ? { count: "exact" } : undefined)
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to)
              .abortSignal(controller.signal),
          )),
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
        // An approved contract that ended can be corrected without becoming a second running one.
        const keepStatus = String(before?.approval_status ?? "") === "approved" ? p.status : "active";
        if (keepStatus === "active") await assertSingleActiveContract(unitId, id);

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
          status: keepStatus,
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
      const copy = duplicateContractHeader(src, {
        contractCode: newContractCode, prospectCode: newProspectCode, createdBy: uidRes.data.user?.id ?? null,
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

export function useContractResources(contractId: string | null) {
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
          "id,designation_id,role_key,service_type_id,quantity,shift_hours,components,sort_order,payroll_day_base_id,billing_day_base_id,invoice_present_cap,benefits,deductions,employer_contributions,round_off_final,round_off_totals,ot_multiplier,ot_basis,ot_formula,ot_esi,ot_hourly_rate,ot_hourly_esic,invoice_ed_rate_formula,invoice_ed_per_hour,invoice_ed_label,invoice_day_rate_formula,salary_structure,billing_wo_paid,salary_wo_paid,experience_band,experience_pair_designation_id",
        )
        .eq("contract_id", contractId)
        .order("sort_order");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[]).map(mapContractResourceRow);
    },
  });
  return data;
}

export async function persistResources(contractId: string, resources: ContractResource[]) {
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
