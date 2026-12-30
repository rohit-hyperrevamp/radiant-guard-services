// Sales › Clients › one client (owner 15-Dec redesign). Top: contract, its period and payroll window.
// Two views: "Rate structure" — one pill per role (name · duty hours · people), a rate-period dropdown with a
// start → end timeline (past, present, upcoming and a revised rate waiting for approval), and the chosen
// period as ONE table: Billing (client pays, blue) beside Salary (payroll pays, green), line by line, plus
// "Real rate sheet" (the attached proofs); "Agreement" — the signed agreement and the contract copy, opened
// in the in-app viewer. Edit and Rate revision ask leadership first; a rate revision then goes
// rep → client → leadership (crm_rate_revision_* RPCs) before the new rate applies (payroll's dated rule).
import { LeadFromTag } from "@/components/sales/LeadFromTag";
import { recruiterSide } from "@/lib/recruiter-desk";
import { useCurrentPermissions } from "@/lib/rbac";
import { fmtMargin, marginOnBill } from "@/lib/margin";
import { WhyHint } from "@/components/WhyHint";
import { ESIC_RE, whyEsicLimit, whyNoSalaryStructure, type Why } from "@/lib/why";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2, Clock, Download, FileSignature, Handshake, History, Lock, Mail, MessageCircle, Paperclip, Pencil,
  Send, ShieldCheck, Table2, TrendingUp, X, FileText, Users, IndianRupee, Wallet, Sparkles,
} from "lucide-react";
import { Fact, FactGroup, MetricTile, RecordHeader, StatusPill } from "@/components/RecordFacts";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RateAttachments } from "@/components/RateAttachments";
import { ContractCopySection } from "@/components/ContractCopySection";
import { ClientAgreementDetails } from "@/components/ClientAgreementDetails";
import { ResourceRateRevisions } from "@/components/ResourceRateRevisions";
import { useCrmMe } from "@/components/sales/sales-ui";
import { ContractEditDialogById } from "@/components/contracts/ContractFormDialog";
import { ResourceFormDialog, salaryEsicInput } from "@/components/contracts/ResourceFormDialog";
import { mapContractResourceRow, salaryLinesFromJson, settleSalaryLines, type ContractResource, type SalarySettled } from "@/lib/contract-lines";
import { useAllowanceTypes } from "@/lib/contract-masters";
import { contractBillingTotals } from "@/lib/contract-rate-display";
import { isBillingAddOn, isMgmtFeeLine } from "@/lib/contract-billing-addons";
import { standardPayItemName } from "@/lib/pay-item-names";
import { PAYOUT_LABEL, payoutOf } from "@/lib/salary-structure";
import { payrollRateSegmentsWith, type RateRevisionRow } from "@/lib/rate-revisions";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fmtDate, inrExact as inr } from "@/lib/crm";
import { REVISION_DRAFTABLE, REVISION_OPEN, type RateRevisionStatus } from "@/lib/crm-rate-revision";
import { compareRoleBilling } from "@/lib/rate-revision-compare";
import { ReviseRatesDialog, SendToClientWizard } from "@/components/sales/RateRevisionWizard";
import { errorText } from "@/lib/form-copy";
import { summariseArrears, type RoleArrears } from "@/lib/rate-revision-backdate";
import { previewRevisionArrears, submitRateRevision, type RevisionArrearsPreview } from "@/lib/rate-revision-submit.functions";
import type { RoleCompare } from "@/lib/rate-revision-compare";
import { OfficeSalaries } from "@/components/payroll/OfficeSalaries";
import { SiteReadyChecklist } from "@/components/sales/SiteReadyChecklist";
import { cn } from "@/lib/utils";


type Row = Record<string, unknown>;
type Contract = {
  id: string; contract_code: string | null; status: string; start_date: string | null; end_date: string | null;
  record_type: string | null; payroll_window_id: string | null; prospect_code?: string | null;
};
type EditStatus = { direct: boolean; granted_until: string | null; pending: boolean; last_rejected: string | null };
type Revision = {
  id: string; contract_id: string; status: RateRevisionStatus; reason: string; effective_from: string | null; round: number;
  sent_via: string; sent_to: string; sent_at: string | null; client_note: string; created_by: string | null; created_at: string;
  history: { at: string; by: string; what: string; note: string }[];
  email_subject?: string; email_body?: string; client_emails?: string[]; cc_emails?: string[];
  notice_files?: { path: string; name: string; size: number }[]; notify_ids?: string[]; email_delivery?: string;
  first_open?: string | null; arrears?: RoleArrears[] | null;
};
/** One rate period of a role: a dated band (contract rate or an approved revision) or the drafted revised rate. */
type Period = { key: string; from: string | null; to: string | null; kind: "contract" | "revised" | "draft"; row: Row; recorded?: string | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };
const REV_FIELDS = ["components", "benefits", "deductions", "employer_contributions", "payroll_day_base_id", "billing_day_base_id", "shift_hours", "gross", "salary_structure"];
// India calendar date (the app's day), not UTC.
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
};
const withRev = (res: Row, rev: Row): Row => {
  const row: Row = { ...res };
  for (const f of REV_FIELDS) if (f in rev && (f !== "salary_structure" || rev[f])) row[f] = rev[f];
  for (const f of ["billing_wo_paid", "salary_wo_paid"]) if (typeof rev[f] === "boolean") row[f] = rev[f];
  return row;
};

/** The role as it applies on `day`: the latest approved/expired revision covering the day, else the contract rate (payroll's rule). */
function rowOn(res: Row, revs: Row[], day: string): { row: Row; rev: Row | null } {
  let best: Row | null = null;
  for (const r of revs) {
    if (r.resource_id !== res.id || (r.status !== "approved" && r.status !== "expired")) continue;
    if (r.effective_from && String(r.effective_from) > day) continue;
    if (r.effective_to && String(r.effective_to) < day) continue;
    if (!best || String(r.effective_from ?? "") > String(best.effective_from ?? "")) best = r;
  }
  return best ? { row: withRev(res, best), rev: best } : { row: res, rev: null };
}

/** A reliever line the salary pays out as an earning (gross), not a billing add-on. */
export function salaryPaysReliever(lines: { components?: { name?: unknown }[]; benefits?: { name?: unknown }[] } | null | undefined): boolean {
  return [...(lines?.components ?? []), ...(lines?.benefits ?? [])].some(
    (l) => {
      const n = String(l?.name ?? "");
      // "EPF 12% (Basic+…+Reliever)" or "Service Charge (Total + Reliever)" only name a base.
      return /reliev/i.test(n) && !/\b(?:e[er]\s*)?(?:epf|pf|esic?|lwf)\b|fee|service|management|agency|\(/i.test(n);
    },
  );
}

function ratesOf(row: Row, allowanceTypes: ReturnType<typeof useAllowanceTypes>) {
  const resource = mapContractResourceRow(row);
  const totals = contractBillingTotals(resource as never);
  const sal = salaryLinesFromJson(row);
  const salary = sal ? settleSalaryLines(sal, allowanceTypes) : null;
  // Reliever charge is paid out to the relievers who cover offs — it is a cost, never profit.
  // Only the management fee (and any line where salary is set below billing) is margin.
  // When the salary already pays the reliever as an earning (placed in gross), that pay IS the
  // reliever cost — adding the billing reliever again would count it twice.
  const billedReliever = Math.round((Number(totals.reliever) || 0) * 100) / 100;
  const reliever = salary && salaryPaysReliever(salary.lines) ? 0 : billedReliever;
  const cost = salary ? Math.round((salary.cost + reliever) * 100) / 100 : null;
  return { resource, totals, billing: totals.final, salary, reliever, cost };
}

const shiftText = (h: unknown) => `${Number(h) || 8}-hour duty`;
/** A deal's draft (prospect, before approval) reads "Draft — waiting for approval", not "inactive". */
const statusText = (c: { status?: string | null; record_type?: string | null }) =>
  (c.record_type ?? "client") === "prospect" ? "Draft — waiting for approval" : c.status === "active" ? "Active" : c.status === "expired" ? "Expired" : String(c.status ?? "—");

/** One client: summary, rate structure and agreement. Used as the Clients pop-up and on /admin/sales/clients/$unitId. */
export function ClientView({ unitId, initialName, initialContractId, mode = "sales", onEditContract, showDraft, onBack, openRevise }: {
  unitId: string;
  initialName?: string;
  initialContractId?: string;
  /** contracts = Client Contracts register: Edit opens the register's own form; Rate revision (beside Edit) runs the same journey.
   *  review = an approver's read-only overview (deal / rate revision): no actions, prospect drafts included. */
  mode?: "sales" | "contracts" | "review";
  /** Open each role on its drafted revised rate (rate-revision approval). */
  showDraft?: boolean;
  onEditContract?: (contractId: string) => void;
  /** Pop-up use: sticky header with a Back button that closes the pop-up. */
  onBack?: () => void;
  /** Link from "Rate revision allowed": open the revise-rates pop-up straight away. */
  openRevise?: boolean;
}) {
  const sales = mode === "sales";
  // Contracts viewers without direct edit ask leadership (contract_edit_access), same as Sales.
  // A recruiter of one side only looks at contracts: no asking to edit, no rate revision.
  const lookOnly = !!recruiterSide(useCurrentPermissions()) || mode === "review";
  const askToEdit = !lookOnly && (sales || !onEditContract);
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const allowanceTypes = useAllowanceTypes();
  const me = useCrmMe();

  const unitQ = useQuery({
    queryKey: ["crm", "client", unitId, "unit"], enabled: session,
    queryFn: async () => {
      const { data, error } = await db.from("units").select("id, code, name, customer_id, billing_state, client_state, is_billable").eq("id", unitId).maybeSingle();
      if (error) throw new Error(error.message);
      let customer: string | null = null;
      if (data?.customer_id) customer = (await db.from("customers").select("name").eq("id", data.customer_id).maybeSingle()).data?.name ?? null;
      return { ...(data ?? {}), customer } as { code?: string; name?: string; billing_state?: string; client_state?: string; is_billable?: boolean | null; customer: string | null };
    },
  });
  const contractsQ = useQuery({
    queryKey: ["crm", "client", unitId, "contracts"], enabled: session,
    queryFn: async (): Promise<Contract[]> => {
      const { data, error } = await db.from("client_contracts").select("id, contract_code, prospect_code, status, start_date, end_date, record_type, payroll_window_id, wo_as_present").eq("unit_id", unitId).order("start_date", { ascending: true });
      if (error) throw new Error(error.message);
      return ((data ?? []) as Contract[]).filter((c) => (c.record_type ?? "client") === "client" || c.id === initialContractId);
    },
  });
  const refQ = useQuery({
    queryKey: ["crm", "client-refs"], enabled: session, staleTime: 10 * 60_000,
    queryFn: async () => {
      const [d, w, b, pd] = await Promise.all([
        db.from("designations").select("id, name"),
        db.from("payroll_windows").select("id, label, window_start_day, window_end_day"),
        db.from("billing_day_bases").select("id, name"),
        db.from("payroll_day_bases").select("id, name"),
      ]);
      return {
        desig: new Map<string, string>((d.data ?? []).map((x: { id: string; name: string }) => [x.id, x.name])),
        window: new Map<string, string>((w.data ?? []).map((x: { id: string; label: string | null; window_start_day: number; window_end_day: number }) =>
          [x.id, x.label || `${x.window_start_day} to ${x.window_end_day}`])),
        days: new Map<string, string>((b.data ?? []).map((x: { id: string; name: string }) => [x.id, x.name])),
        // Payroll days live in their own master (payroll_day_bases) — never look them up in billing's.
        payDays: new Map<string, string>((pd.data ?? []).map((x: { id: string; name: string }) => [x.id, x.name])),
      };
    },
  });
  const contracts = contractsQ.data ?? [];
  const defaultContract = contracts.find((c) => c.status === "active") ?? contracts[contracts.length - 1];
  const [picked, setPicked] = useState<string | null>(initialContractId ?? null);
  const contract = contracts.find((c) => c.id === picked) ?? defaultContract;
  const cStart = contract?.start_date ?? "1900-01-01";
  const cEnd = contract?.end_date ?? "2999-12-31";
  const clamp = (d: string) => (d < cStart ? cStart : d > cEnd ? cEnd : d);

  const resQ = useQuery({
    queryKey: ["crm", "client", contract?.id, "resources"], enabled: session && !!contract,
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await db.from("contract_resources").select("*").eq("contract_id", contract!.id).order("sort_order");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
  const revQ = useQuery({
    queryKey: ["crm", "client", contract?.id, "revisions"], enabled: session && !!contract,
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await db.from("contract_rate_revisions").select("*").eq("contract_id", contract!.id).neq("status", "discarded").order("effective_from");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
  const editQ = useQuery({
    queryKey: ["crm", "client", contract?.id, "edit-status"], enabled: session && !!contract && askToEdit,
    queryFn: async (): Promise<EditStatus> => (await rpc("crm_contract_edit_status", { _contract: contract!.id })) as EditStatus,
  });
  const journeyQ = useQuery({
    queryKey: ["crm", "client", contract?.id, "journey"], enabled: session && !!contract && mode !== "review",
    queryFn: async (): Promise<Revision | null> => {
      const { data, error } = await db.from("crm_rate_revisions").select("*").eq("contract_id", contract!.id).order("created_at", { ascending: false }).limit(1);
      if (error) throw new Error(error.message);
      return (data?.[0] as Revision) ?? null;
    },
    // Leadership decides elsewhere: keep the card current without a reload (one row, every 30 s while open).
    refetchInterval: (q: { state: { data?: Revision | null } }) => (q.state.data && REVISION_OPEN.includes(q.state.data.status) ? 30_000 : false),
    refetchOnWindowFocus: true,
  });
  const edit = editQ.data;
  const canEdit = !!edit && (edit.direct || !!edit.granted_until);
  const journey = journeyQ.data ?? null;
  const journeyOpen = !!journey && REVISION_OPEN.includes(journey.status);
  const canDraft = !!journey && REVISION_DRAFTABLE.includes(journey.status);
  // When leadership allows / approves while this page is open, say so and refresh the rates.
  const lastStatus = useRef<string | null>(null);
  useEffect(() => {
    const st = journey?.status ?? null;
    const prev = lastStatus.current;
    lastStatus.current = st;
    if (!prev || !st || prev === st) return;
    if (prev === "asked" && st === "drafting") toast.success("Leadership allowed the rate revision — press “Revise rates” to start.", { duration: 8000 });
    if (prev === "asked" && st === "refused") toast.error("Leadership did not allow this rate revision.");
    if (prev === "submitted" && st === "approved") toast.success("Leadership approved the revised rates.", { duration: 8000 });
    if (prev === "submitted" && st === "changes") toast.warning("Leadership sent the revised rates back — see the note on the Rate revision card.");
    void qc.invalidateQueries({ queryKey: ["crm", "client", contract?.id] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journey?.status]);

  const resources = useMemo(() => resQ.data ?? [], [resQ.data]);
  const revisions = useMemo(() => revQ.data ?? [], [revQ.data]);
  const desig = refQ.data?.desig;
  const now = clamp(today());
  // Each role's rate periods, oldest first, plus its drafted revised rate (waiting for client / leadership).
  const roles = useMemo(() => resources.map((res) => {
    const segs = payrollRateSegmentsWith([res], revisions as unknown as RateRevisionRow[], cStart, cEnd).get(String(res.id)) ?? [];
    const periods: Period[] = segs.map((s) => {
      const at = rowOn(res, revisions, s.from);
      const rev = at.rev as { effective_from?: string | null; approved_at?: string | null; created_at?: string | null } | null;
      // Approving the first revision keeps the original rate as a row without a start date: that is the contract rate.
      const rec = rev?.effective_from ? rev : null;
      return { key: s.from, from: s.from, to: s.to, kind: rec ? "revised" : "contract", row: at.row, recorded: rec ? (rec.approved_at ?? rec.created_at ?? null) : null };
    });
    if (!periods.length) periods.push({ key: "contract", from: contract?.start_date ?? null, to: contract?.end_date ?? null, kind: "contract", row: res });
    const draft = revisions.find((r) => r.resource_id === res.id && r.status === "new_rate") ?? null;
    if (draft) {
      periods.push({ key: "draft", from: journey?.effective_from ?? (draft.effective_from ? String(draft.effective_from) : null),
        to: contract?.end_date ?? null, kind: "draft", row: withRev(res, draft) });
    }
    const current = periods.find((p) => p.kind !== "draft" && (p.from ?? "") <= now && now <= (p.to ?? "9999")) ?? periods.filter((p) => p.kind !== "draft").at(-1)!;
    return { id: String(res.id), res, periods, current, draft, name: desig?.get(String(res.designation_id)) ?? "Designation" };
  }), [resources, revisions, cStart, cEnd, desig, now, journey?.effective_from, contract?.start_date, contract?.end_date]);

  const [roleId, setRoleId] = useState<string | null>(null);
  const role = roles.find((l) => l.id === roleId) ?? roles[0];
  const [periodKey, setPeriodKey] = useState<string | null>(showDraft ? "draft" : null);
  const period = role ? role.periods.find((p) => p.key === periodKey) ?? role.current : null;
  const shown = useMemo(() => (period ? ratesOf(period.row, allowanceTypes) : null), [period, allowanceTypes]);

  const totalsNow = useMemo(() => roles.reduce((t, r) => {
    const q = Number(r.res.quantity) || 0;
    const x = ratesOf(r.current.row, allowanceTypes);
    return { people: t.people + q, billing: t.billing + x.billing * q, salary: t.salary + (x.cost ?? 0) * q };
  }, { people: 0, billing: 0, salary: 0 }), [roles, allowanceTypes]);

  const [view, setView] = useState<"rates" | "agreement">("rates");
  const [dialog, setDialog] = useState<null | "ask-edit" | "ask-revision" | "history">(null);
  const [editingContract, setEditingContract] = useState(false);


  const name = unitQ.data?.name ?? initialName ?? "Client";
  const loadingFigures = resQ.isLoading || !contract;
  const windowLabel = contract?.payroll_window_id ? refQ.data?.window.get(contract.payroll_window_id) : null;
  const compareRoles = useMemo(() => roles.filter((r) => r.draft).map((r) =>
    compareRoleBilling(r.name, Number(r.draft!.shift_hours ?? r.res.shift_hours) || 8, Number(r.res.quantity) || 0,
      mapContractResourceRow(r.current.row), mapContractResourceRow(withRev(r.res, r.draft!)))), [roles]);
  const [revise, setRevise] = useState<null | "roles" | "send">(null);
  const [submitting, setSubmitting] = useState(false);
  const autoRevise = useRef(false);
  useEffect(() => {
    if (!openRevise || autoRevise.current || !journey || !canDraft || resQ.isLoading) return;
    autoRevise.current = true;
    setRevise("roles");
  }, [openRevise, journey, canDraft, resQ.isLoading]);
  const refreshRates = () => void qc.invalidateQueries({ queryKey: ["crm", "client", contract?.id] });

  // Radiant's own office: people are paid from their own salary and nobody is billed.
  const ownOffice = unitQ.data?.is_billable === false;
  const multi = !!role && role.periods.length > 1;
  return (
    <div className={onBack ? "" : "space-y-4"}>
      <RecordHeader
        onBack={onBack}
        icon={sales ? Users : FileText}
        eyebrow={sales ? "Client" : "Contract"}
        title={name}
        code={unitQ.data?.code}
        codeLabel="Client ID"
        meta={[unitQ.data?.customer, unitQ.data?.billing_state || unitQ.data?.client_state]}
        tag={<LeadFromTag unitId={unitId} contractId={contract?.id} />}
        actions={<>
          {askToEdit ? <EditButton edit={edit} onAsk={() => setDialog("ask-edit")} onEdit={() => setEditingContract(true)} /> : null}
          {!sales && onEditContract && contract ? (
            <Button size="sm" className="h-8 rounded-full" onClick={() => onEditContract(contract.id)}><Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit</Button>
          ) : null}
          {canDraft && !lookOnly ? (
            <Button size="sm" className="h-8 rounded-full border-0 font-semibold ring-1 ring-amber-300/70" style={{ background: "linear-gradient(90deg, #f59e0b, #facc15)", color: "#451a03" }} onClick={() => setRevise("roles")}><Pencil className="mr-1.5 h-3.5 w-3.5" /> Revise rates</Button>
          ) : null}
          {journeyOpen || lookOnly ? null : (
            <Button size="sm" className="h-8 rounded-full border-0 font-semibold ring-1 ring-amber-300/70 transition hover:brightness-105" style={{ background: "linear-gradient(90deg, #f59e0b, #facc15)", color: "#451a03", boxShadow: "0 6px 20px -6px rgb(245 158 11 / 0.75)" }} onClick={() => setDialog("ask-revision")} disabled={!contract}><TrendingUp className="mr-1.5 h-3.5 w-3.5" /> Rate revision</Button>
          )}
        </>}
      />

      <div className={cn("space-y-5", onBack ? "px-5 pb-6 pt-4 sm:px-6" : "pt-1")}>
      {askToEdit && contract && edit?.granted_until && !edit.direct ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-inner)] border border-accent/40 bg-accent/10 px-4 py-3">
          <p className="text-sm font-medium">Leadership allowed you to edit this contract until {fmtDate(edit.granted_until)}.</p>
          <Button size="sm" className="rounded-full" onClick={() => setEditingContract(true)}><Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit now</Button>
        </div>
      ) : null}
      {mode !== "review" ? <SiteReadyChecklist unitId={unitId} hideWhenReady /> : null}
      {ownOffice ? null : <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <MetricTile loading={loadingFigures} icon={Users} tone="slate" label="People" value={String(totalsNow.people)} sub={`${roles.length} ${roles.length === 1 ? "designation" : "designations"}`} />
        <MetricTile loading={loadingFigures} icon={IndianRupee} tone="blue" label="Billing / month" value={inr(totalsNow.billing)} sub="what the client pays" />
        <MetricTile loading={loadingFigures} icon={Wallet} tone="emerald" label="Cost / month" value={inr(totalsNow.salary)} sub="salary + reliever charge" />
        <MetricTile loading={loadingFigures} icon={Sparkles} tone="violet" label="Margin / month" value={inr(totalsNow.billing - totalsNow.salary)} sub={`${fmtMargin(marginOnBill(totalsNow.billing, totalsNow.billing - totalsNow.salary))} of billing`} />
      </div>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <FactGroup title="Contract" action={contracts.length > 1 ? <span className="text-xs text-muted-foreground">{contracts.length} contracts</span> : null}>
          <Fact label="Contract">
            {contracts.length > 1 ? (
              <Select value={contract?.id ?? ""} onValueChange={(v) => { setPicked(v); setRoleId(null); setPeriodKey(null); }}>
                <SelectTrigger className="-ml-2 h-6 w-[calc(100%+0.5rem)] border-0 bg-transparent px-2 text-sm font-medium shadow-none hover:bg-muted/60" aria-label="Contract">
                  <SelectValue placeholder={contractsQ.isLoading ? "Loading…" : "No contract"} />
                </SelectTrigger>
                <SelectContent>
                  {[...contracts].reverse().map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.contract_code ?? c.prospect_code ?? "Contract"} · {statusText(c)} · rates from {fmtDate(c.start_date)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (contract?.contract_code ?? contract?.prospect_code ?? (contractsQ.isLoading ? "Loading…" : ""))}
          </Fact>
          <Fact label="Status">{contract ? <StatusPill active={contract.status === "active"}>{statusText(contract)}</StatusPill> : ""}</Fact>
          <Fact label="Start → end">{contract ? `${fmtDate(contract.start_date)} → ${contract.end_date ? fmtDate(contract.end_date) : "No end"}` : ""}</Fact>
          <Fact label="Payroll window">{windowLabel ?? ""}</Fact>
        </FactGroup>
        <ClientAgreementDetails unitId={unitId} variant="front" />
      </div>
      {edit && !edit.direct && !edit.granted_until && !edit.pending && edit.last_rejected ? (
        <p className="text-xs text-muted-foreground">Last edit request declined: “{edit.last_rejected}”</p>
      ) : null}

      {contract && journey && (journeyOpen || ["approved", "refused"].includes(journey.status)) ? (
        <RevisionJourney journey={journey} drafts={roles.filter((r) => r.draft).length}
          onHistory={() => setDialog("history")} onAgain={() => setDialog("ask-revision")}
          onRevise={() => setRevise("roles")} onSend={() => setRevise("send")} onSubmit={() => setSubmitting(true)} />
      ) : null}

      {ownOffice ? <OfficeSalaries /> : <section>
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border/70">
          <div className="flex gap-5" role="tablist" aria-label="Show">
            {([["rates", "Rate structure", Table2], ["agreement", "Agreement", FileSignature]] as const).map(([k, label, Icon]) => (
              <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
                className={cn("-mb-px flex items-center gap-1.5 border-b-2 px-0.5 pb-2.5 pt-1 text-sm font-medium transition-colors",
                  view === k ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <Icon className="h-4 w-4" /> {label}
              </button>
            ))}
          </div>
          {view === "rates" && role && period ? (
            <div className="flex flex-wrap items-center gap-2 pb-2">
              <Select value={period.key} onValueChange={setPeriodKey}>
                <SelectTrigger className="h-8 w-auto min-w-[15rem] rounded-full text-xs" aria-label="Rate period"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...role.periods].reverse().map((p) => <SelectItem key={p.key} value={p.key}>{periodLabel(p, now)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" className="h-8 rounded-full text-xs" onClick={() => document.getElementById("rate-attachments")?.scrollIntoView({ behavior: "smooth", block: "center" })}><Paperclip className="mr-1.5 h-4 w-4" /> View contract rate</Button>
            </div>
          ) : null}
        </div>

        {view === "agreement" && contract ? (
          <div className="pt-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><FileSignature className="h-4 w-4 text-primary" /> Agreement</div>
            <p className="mb-3 text-xs text-muted-foreground">The agreement our team sent and the client signed.</p>
            <ContractCopySection contractId={contract.id} kind="agreement" />
          </div>
        ) : null}

        {view === "rates" ? (
          <div className="space-y-3 pt-4">
            <div className="flex gap-1.5 overflow-x-auto" role="tablist" aria-label="Designations">
              {roles.map((r) => {
                const on = role?.id === r.id;
                return (
                  <button key={r.id} type="button" role="tab" aria-selected={on} onClick={() => { setRoleId(r.id); setPeriodKey(showDraft ? "draft" : null); }}
                    className={cn("shrink-0 rounded-lg border px-3 py-1.5 text-left transition-colors",
                      on ? "border-accent/60 bg-accent/10 ring-1 ring-accent/30" : "border-border/70 hover:bg-muted/40")}>
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      {r.name}
                      {r.draft ? <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">revised draft</span> : null}
                    </div>
                    <div className="text-xs text-muted-foreground">{shiftText(r.current.row.shift_hours)} · {Number(r.res.quantity) || 0} {Number(r.res.quantity) === 1 ? "person" : "people"}</div>
                  </button>
                );
              })}
              {resQ.isLoading ? <span className="px-2 py-2 text-sm text-muted-foreground">Loading designations…</span> : null}
              {!resQ.isLoading && roles.length === 0 ? <span className="px-2 py-2 text-sm text-muted-foreground">No designations on this contract.</span> : null}
            </div>

            {role && period && shown ? (
              <>
                {multi ? <RateTimeline periods={role.periods} selected={period.key} now={now} onPick={setPeriodKey} /> : null}
                <div className="flex flex-wrap gap-1.5">
                  <Chip label="Duty">{shiftText(period.row.shift_hours)}</Chip>
                  <Chip label="People">{String(Number(role.res.quantity) || 0)}</Chip>
                  <Chip label="Billing days">{refQ.data?.days.get(String(period.row.billing_day_base_id)) ?? "—"}</Chip>
                  <Chip label="Payroll days">{refQ.data?.payDays.get(String(period.row.payroll_day_base_id)) ?? "Not set"}</Chip>
                  {period.row.billing_wo_paid || period.row.salary_wo_paid ? (
                    <Chip label="Weekly off (WO)">{period.row.billing_wo_paid && period.row.salary_wo_paid ? "Billed and paid" : period.row.billing_wo_paid ? "Billed, not paid" : "Paid, not billed"}</Chip>
                  ) : null}
                </div>
                {period.kind === "draft" ? (
                  <p className="rounded-[var(--r-inner)] bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">Revised rate — not in use until the client accepts and leadership approves.</p>
                ) : null}
                <RateTable resource={shown.resource} totals={shown.totals} salary={shown.salary} reliever={shown.reliever} cost={shown.cost} />
                <div id="rate-attachments">
                  <RateAttachments contractId={contract?.id} resourceId={role.id} from={period.kind === "draft" ? null : period.from} to={period.kind === "draft" ? null : period.to} periodText={periodLabel(period, now)} />
                </div>

                {mode !== "review" && (canDraft || role.draft) ? (
                  <div className="rounded-[var(--r-inner)] border border-dashed border-primary/40 bg-primary/5 p-3">
                    <div className="text-sm font-semibold">Revised rate for {role.name}</div>
                    <p className="text-xs text-muted-foreground">
                      {canDraft ? "“Copy as revised rate”, change billing and salary, then send it to the client from the Rate revision card above." : "Waiting for the client's answer / leadership's approval."}
                    </p>
                    <ResourceRateRevisions
                      key={role.id}
                      resource={{ ...mapContractResourceRow(role.res), id: role.id }}
                      label={role.name}
                      canEdit={canDraft}
                      approveViaWorkflow
                      Editor={ResourceFormDialog}
                      contractWoPaid={(contract as { wo_as_present?: boolean | null } | undefined)?.wo_as_present === true}
                      contractStartDate={cStart}
                      contractEndDate={cEnd}
                      onPresentChanged={() => qc.invalidateQueries({ queryKey: ["crm", "client", contract?.id] })}
                    />
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </section>}
      </div>

      {editingContract && contract ? (
        <ContractEditDialogById contractId={contract.id} onClose={() => setEditingContract(false)}
          onSaved={() => { setEditingContract(false); void qc.invalidateQueries({ queryKey: ["crm", "client"] }); }} />
      ) : null}
      {revise === "roles" && contract && journey ? (
        <ReviseRatesDialog clientName={name} contractStart={cStart} contractEnd={cEnd} onChanged={refreshRates}
          roles={roles.map((r) => ({ id: r.id, name: r.name, res: r.res, hasDraft: !!r.draft, people: Number(r.res.quantity) || 0, shiftHours: Number(r.current.row.shift_hours) || 8 }))}
          onNext={() => setRevise("send")} onClose={() => setRevise(null)} />
      ) : null}
      {revise === "send" && contract && journey ? (
        <SendToClientWizard revision={journey} client={unitQ.data?.customer || name} contractCode={contract.contract_code ?? ""}
          repName={me.data?.full_name ?? ""} roles={compareRoles}
          onDone={() => { setRevise(null); void qc.invalidateQueries({ queryKey: ["crm", "client"] }); }} onClose={() => setRevise(null)} />
      ) : null}
      {submitting && contract && journey ? (
        <SubmitToLeadershipDialog journey={journey} compare={compareRoles}
          onDone={() => { setSubmitting(false); void qc.invalidateQueries({ queryKey: ["crm", "client"] }); }} onClose={() => setSubmitting(false)} />
      ) : null}
      {dialog === "history" && journey ? (
        <SimpleDialog title="Rate revision history" description={journey.reason} onClose={() => setDialog(null)}>
          <ol className="space-y-2 text-sm">
            {[...journey.history].reverse().map((h, i) => (
              <li key={i} className="rounded-xl border border-border px-3 py-2">
                <div className="font-medium">{h.what}</div>
                {h.note ? <div className="text-xs text-muted-foreground">{h.note}</div> : null}
                <div className="text-[11px] text-muted-foreground">{fmtDate(h.at, true)}{h.by ? ` · ${h.by}` : ""}</div>
              </li>
            ))}
          </ol>
        </SimpleDialog>
      ) : null}
      {dialog === "ask-edit" && contract ? (
        <AskDialog title="Ask to edit this contract" rpcName="crm_request_contract_edit" contractId={contract.id}
          description={`${name} · ${contract.contract_code ?? ""}. Leadership decides in Approvals; once allowed, Edit opens the whole contract form for 7 days.`}
          placeholder="What needs to change and why (e.g. client asked for 2 more guards from 1 Jan)"
          done="Sent to leadership — you can edit once they allow it" onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "ask-revision" && contract ? (
        <AskDialog title="Start a rate revision" rpcName="crm_rate_revision_ask" contractId={contract.id}
          description={`${name} · ${contract.contract_code ?? ""}. Leadership first allows the revision; then you draft the revised rates, send them to the client, record the answer, and leadership approves what the client accepted.`}
          placeholder="Why the rates need revising (e.g. minimum wage revision from 1 Apr, client asked for new rates)"
          done="Sent to leadership — draft the revised rates once they allow it" onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}

/** Rates have a start date only (owner 15-Dec): each runs until the next revision. */
function periodLabel(p: Period, now: string): string {
  if (p.kind === "draft") return `Revised rate (waiting approval) · from ${fmtDate(p.from)}`;
  const when = (p.from ?? "") > now ? "Upcoming" : (p.to ?? "9999") < now ? "Past" : "Present";
  return `${when} · ${p.kind === "revised" ? "Revised rate" : "Contract rate"} · from ${fmtDate(p.from)}`;
}

const recordedText = (ts: string) =>
  new Date(ts).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Every rate of the role, oldest first — the day it starts and when it was recorded; click one to show it. */
function RateTimeline({ periods, selected, now, onPick }: { periods: Period[]; selected: string; now: string; onPick: (k: string) => void }) {
  return (
    <ol className="mt-3 flex gap-1 overflow-x-auto pb-1">
      {periods.map((p) => {
        const past = p.kind !== "draft" && (p.to ?? "9999") < now;
        const future = p.kind !== "draft" && (p.from ?? "") > now;
        const present = p.kind !== "draft" && !past && !future;
        return (
          <li key={p.key} className="min-w-[11rem] flex-1">
            <button type="button" onClick={() => onPick(p.key)}
              className={cn("w-full rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                p.key === selected ? "border-primary ring-1 ring-primary" : "border-border hover:bg-muted/40",
                p.kind === "draft" ? "border-dashed bg-amber-500/5" : present ? "bg-emerald-500/5" : past ? "bg-muted/30" : "bg-primary/5")}>
              <div className={cn("mb-1 h-1 rounded-full", p.kind === "draft" ? "bg-amber-500" : present ? "bg-emerald-500" : past ? "bg-muted-foreground/30" : "bg-primary")} />
              <div className="font-semibold">{p.kind === "draft" ? "Revised (waiting)" : present ? "Present" : past ? "Past" : "Upcoming"} · {p.kind === "contract" ? "Contract rate" : "Revised rate"}</div>
              <div className="tabular-nums text-muted-foreground">from {fmtDate(p.from)}</div>
              {p.recorded ? <div className="text-[10px] text-muted-foreground">recorded {recordedText(p.recorded)}</div> : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Chip({ children, label, tone }: { children: React.ReactNode; label?: string; tone?: "good" }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs tabular-nums",
      tone === "good" ? "border-emerald-500/30 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-300" : "border-border bg-muted/40")}>
      {label ? <span className="text-muted-foreground">{label}</span> : null}
      <span className="font-medium">{children}</span>
    </span>
  );
}

function EditButton({ edit, onAsk, onEdit }: { edit: EditStatus | undefined; onAsk: () => void; onEdit: () => void }) {
  if (!edit) return null;
  if (edit.direct || edit.granted_until) {
    return (
      <Button variant="outline" className="rounded-full" onClick={onEdit} title={edit.granted_until && !edit.direct ? `Leadership allowed editing until ${fmtDate(edit.granted_until, true)}` : undefined}>
        <Pencil className="mr-1.5 h-4 w-4" /> Edit
      </Button>
    );
  }
  if (edit.pending) {
    return <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300"><Clock className="h-4 w-4" /> Edit request with leadership</span>;
  }
  return <Button variant="outline" className="rounded-full" onClick={onAsk}><Lock className="mr-1.5 h-4 w-4" /> Edit</Button>;
}


type TableRow = { name: string; b: number | null; s: number | null; note?: string; why?: Why | null };
const GRID = "grid grid-cols-[minmax(0,1fr)_5.25rem_5.25rem] items-center gap-2 px-3 sm:gap-3 sm:px-4 sm:grid-cols-[minmax(0,1fr)_10rem_10rem]";
const money = (v: number | null) => (v === null ? <span className="text-muted-foreground/60">—</span> : inr(v));
const SectionRow = ({ title }: { title: string }) => (
  <div className="px-3 pb-0.5 pt-3 sm:px-4">
    <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{title}</div>
  </div>
);
const LineRow = ({ r }: { r: TableRow }) => {
  const differs = r.b !== null && r.s !== null && Math.abs(r.b - r.s) >= 0.5;
  return (
    <div className={cn(GRID, "py-1.5 text-sm transition-colors hover:bg-muted/30")}>
      <div className="min-w-0 break-words sm:truncate">{r.name}{r.note ? <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{r.note}</span> : null}</div>
      <div className="text-right tabular-nums">{money(r.b)}</div>
      <div className={cn("text-right tabular-nums", differs && "font-medium text-amber-700 dark:text-amber-300")} title={differs && !r.why ? "Salary differs from billing" : undefined}>{r.why ? <WhyHint why={r.why} className="mr-1.5" /> : null}{money(r.s)}</div>
    </div>
  );
};
const TotalRow = ({ label, b, s }: { label: string; b: number | null; s: number | null }) => (
  <div className={cn(GRID, "relative my-1 border-y border-border/60 bg-muted/45 py-2 text-sm font-semibold")}>
    <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-foreground/25" />
    <div>{label}</div>
    <div className="text-right tabular-nums text-blue-700 dark:text-blue-300">{money(b)}</div>
    <div className="text-right tabular-nums text-emerald-700 dark:text-emerald-300">{money(s)}</div>
  </div>
);

/** Billing vs salary, line by line. The same pay item on both sides shares a row. */
function RateTable({ resource, totals, salary, reliever, cost }: {
  resource: ContractResource;
  totals: ReturnType<typeof contractBillingTotals>;
  salary: SalarySettled | null;
  reliever: number;
  cost: number | null;
}) {
  type L = { name?: unknown; amount?: unknown; payout?: unknown };
  const key = (l: L) => standardPayItemName(String(l.name ?? "")).trim().toLowerCase().replace(/\s+/g, " ");
  const merge = (b: L[], s: L[]) => {
    const rows: TableRow[] = [];
    const idx = new Map<string, number>();
    for (const l of b) { idx.set(key(l), rows.length); rows.push({ name: String(l.name ?? ""), b: Number(l.amount) || 0, s: null }); }
    for (const l of s) {
      const note = payoutOf(l) !== "monthly" ? PAYOUT_LABEL[payoutOf(l)] : undefined;
      const i = idx.get(key(l));
      if (i !== undefined && rows[i].s === null) { rows[i].s = Number(l.amount) || 0; rows[i].note = note; }
      else rows.push({ name: String(l.name ?? ""), b: null, s: Number(l.amount) || 0, note });
    }
    return rows;
  };
  const addOn = (x: unknown) => isBillingAddOn(x as never);
  const bEarn = [...(resource.components ?? []), ...(resource.benefits ?? []).filter((x) => !addOn(x))] as L[];
  const bEmp = (resource.employerContributions ?? []).filter((x) => !addOn(x)) as L[];
  const bAdd = [...(resource.benefits ?? []), ...(resource.employerContributions ?? [])].filter(addOn) as L[];
  const bDed = (resource.deductions ?? []) as L[];
  const sl = salary?.lines;
  const sEarn = sl ? ([...sl.components, ...sl.benefits.filter((x) => !addOn(x))] as L[]) : [];
  const sEmp = sl ? (sl.employerContributions.filter((x) => !addOn(x)) as L[]) : [];
  // Management fee is margin: never shown as a salary cost (older structures may still carry a copy).
  const sAdd = sl ? ([...sl.benefits, ...sl.employerContributions].filter((x) => addOn(x) && !isMgmtFeeLine(x as never)) as L[]) : [];
  const sDed = sl ? (sl.deductions as L[]) : [];
  const esicWhy = sl ? whyEsicLimit(salaryEsicInput(sl)) : null;
  const explain = (r: TableRow): TableRow => (r.s === 0 && esicWhy && ESIC_RE.test(r.name) ? { ...r, why: esicWhy } : r);
  const bDedTotal = bDed.reduce((t, l) => t + (Number(l.amount) || 0), 0);
  return (
    <div className="overflow-hidden rounded-xl border border-border/70">
      <div className={cn(GRID, "border-b border-border/70 bg-muted/25 py-2")}>
        <div className="text-xs font-medium text-muted-foreground">Per person per month</div>
        <div className="flex flex-col items-end">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgb(var(--tint-blue))] px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300"><span className="h-1.5 w-1.5 rounded-full bg-blue-500" /> Billing</span>
          <span className="mt-0.5 text-[10px] text-muted-foreground">client pays</span>
        </div>
        <div className="flex flex-col items-end">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgb(var(--tint-emerald))] px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Salary</span>
          <span className="mt-0.5 text-[10px] text-muted-foreground">{salary ? "payroll pays" : <>no salary structure<WhyHint why={whyNoSalaryStructure} /></>}</span>
        </div>
      </div>
      <div className="pb-2">
        <SectionRow title="Earnings" />
        {merge(bEarn, sEarn).map((r, i) => <LineRow key={`e${i}`} r={r} />)}
        <TotalRow label="Gross" b={totals.gross} s={salary ? salary.gross : null} />
        {bEmp.length || sEmp.length ? <SectionRow title="Employer contributions" /> : null}
        {merge(bEmp, sEmp).map((r, i) => <LineRow key={`c${i}`} r={explain(r)} />)}
        <TotalRow label="Total CTC" b={totals.ctc} s={salary ? Math.round((salary.gross + salary.employer) * 100) / 100 : null} />
        {bAdd.length || sAdd.length ? <SectionRow title="Add-ons" /> : null}
        {merge(bAdd, sAdd).map((r, i) => <LineRow key={`a${i}`} r={r} />)}
        {bAdd.length || sAdd.length ? (
          <TotalRow label="Total with add-ons" b={totals.final} s={salary ? Math.round((salary.cost + sAdd.reduce((t, l) => t + (Number(l.amount) || 0), 0)) * 100) / 100 : null} />
        ) : null}
        {bDed.length || sDed.length ? <SectionRow title="Employee deductions" /> : null}
        {merge(bDed, sDed).map((r, i) => <LineRow key={`d${i}`} r={explain(r)} />)}
        {bDed.length || sDed.length ? (
          <TotalRow label="Net pay (in hand)" b={bDed.length ? Math.round((totals.gross - bDedTotal) * 100) / 100 : null} s={salary ? salary.net : null} />
        ) : null}
      </div>
      <div className={cn(GRID, "border-t border-border/70 py-2 text-sm")}>
        <div>
          <div className="font-medium">Cost to Radiant</div>
          <div className="text-[11px] text-muted-foreground">Salary cost (Total CTC){reliever > 0 ? " + reliever charge (paid to relievers, not profit)" : ""}</div>
        </div>
        <div />
        <div className="text-right font-semibold tabular-nums">{cost === null ? "—" : inr(cost)}</div>
      </div>
      {/* Balance row (owner 15-Dec: highlighted): what the client pays vs what Radiant pays, per person. */}
      <div className={cn(GRID, "relative border-t border-blue-500/30 bg-gradient-to-r from-blue-500/15 via-blue-500/5 to-emerald-500/15 py-3")}>
        <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-blue-500 to-emerald-500" />
        <div>
          <div className="text-sm font-semibold">Client pays · Radiant pays</div>
          <div className="text-[11px] text-muted-foreground">Billing rate vs cost per person per month</div>
        </div>
        <div className="text-right font-display text-lg font-bold tabular-nums text-blue-600 dark:text-blue-300">{inr(totals.final)}</div>
        <div className="text-right font-display text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-300">{cost === null ? "—" : inr(cost)}</div>
      </div>
      {cost !== null ? (
        <div className={cn(GRID, "relative border-t border-violet-500/30 bg-gradient-to-r from-violet-500/20 via-violet-500/10 to-violet-500/5 py-3")}>
          <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-violet-500" />
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-500" />
            <div>
              <div className="text-sm font-semibold">Profit per person</div>
              <div className="text-[11px] text-muted-foreground">Management fee — reliever charge is not profit</div>
            </div>
          </div>
          <div />
          <div className={cn("text-right font-display text-lg font-bold tabular-nums", totals.final - cost < 0 ? "text-destructive" : "text-violet-600 dark:text-violet-300")}>{inr(Math.round((totals.final - cost) * 100) / 100)}</div>
        </div>
      ) : null}
    </div>
  );
}

const STEPS = ["Leadership allows", "Revise the rates", "Send to client", "Client answers", "Leadership approves", "Revised rate live"];
const stepOf = (s: RateRevisionStatus, drafts: number) =>
  s === "asked" || s === "refused" ? 0 : s === "drafting" ? (drafts ? 2 : 1) : s === "sent" || s === "changes" || s === "accepted" ? 3 : s === "submitted" ? 4 : 5;

function RevisionJourney({ journey, drafts, onHistory, onAgain, onRevise, onSend, onSubmit }: {
  journey: Revision; drafts: number; onHistory: () => void; onAgain: () => void; onRevise: () => void; onSend: () => void; onSubmit: () => void;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState<null | "answer-yes" | "answer-no" | "cancel">(null);
  const done = () => { qc.invalidateQueries({ queryKey: ["crm", "client"] }); setOpen(null); };
  const arrears = journey.arrears?.length ? summariseArrears(journey.arrears) : null;
  const step = stepOf(journey.status, drafts);
  const s = journey.status;
  const message =
    s === "asked" ? "Waiting for leadership to allow the revision."
    : s === "refused" ? "Leadership did not allow this revision."
    : s === "drafting" ? (drafts ? `${drafts} designation${drafts === 1 ? "" : "s"} revised. When ready, send the revised rates to the client.` : "Leadership allowed it — press “Revise rates” and change the rate of each designation.")
    : s === "sent" ? `Emailed to ${journey.sent_to || "the client"}${journey.sent_at ? ` on ${fmtDate(journey.sent_at)}` : ""} (round ${journey.round}). Did the client accept the revised rates?`
    : s === "changes" && /^Leadership sent it back/.test(journey.client_note ?? "") ? "Leadership sent the revised rates back — correct them, then send to leadership again (or to the client if the rates change)."
    : s === "changes" && journey.client_note === "Request withdrawn" ? "Request withdrawn — change the rates if needed, then send to leadership again."
    : s === "changes" ? (journey.round > 0 ? "The client asked for changes — revise the rates as agreed, then send to leadership (or send to the client again)." : "Changes asked — revise the rates and send again.")
    : s === "accepted" ? "The client accepted. Send it to leadership for the final approval."
    : s === "submitted" ? "Waiting for leadership to approve the revised rates."
    : s === "approved" ? (journey.first_open
        ? `Approved — the revised rates apply from ${fmtDate(journey.first_open)} (the first open day). Arrears for the closed days: client ${inr(arrears?.clientTotal ?? 0)}, staff ${inr(arrears?.staffTotal ?? 0)} — what is still to be settled shows on the dashboard card “Rate revisions & arrears”.`
        : `Approved — the revised rates apply from ${fmtDate(journey.effective_from)}.`)
    : "";
  return (
    <section className="mb-4 rounded-2xl border border-primary/30 bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold"><TrendingUp className="h-4 w-4 text-primary" /> Rate revision{journey.effective_from ? <span className="font-normal text-muted-foreground">· from {fmtDate(journey.effective_from)}</span> : null}</div>
        <Button size="sm" variant="ghost" className="h-8 rounded-full" onClick={onHistory}><History className="mr-1 h-3.5 w-3.5" /> History</Button>
      </div>
      <ol className="mt-3 grid grid-cols-3 gap-1 sm:grid-cols-6">
        {STEPS.map((label, i) => (
          <li key={label} className="space-y-1">
            <div className={cn("h-1.5 rounded-full", i < step || s === "approved" ? "bg-emerald-500" : i === step ? (s === "refused" ? "bg-destructive" : "bg-primary") : "bg-muted")} />
            <div className={cn("text-[11px] leading-tight", i === step ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</div>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm">{message}{journey.client_note && (s === "changes" || s === "refused") ? <span className="block text-xs text-amber-700 dark:text-amber-300">“{journey.client_note}”</span> : null}</p>
        {s === "drafting" || s === "changes" ? (
          <Button size="sm" className="rounded-full" variant={drafts ? "outline" : "default"} onClick={onRevise}><Pencil className="mr-1.5 h-4 w-4" /> Revise rates</Button>
        ) : null}
        {(s === "drafting" || s === "changes" || s === "sent") && drafts > 0 ? (
          <Button size="sm" className="rounded-full" variant={s === "drafting" ? "default" : "outline"} onClick={onSend}><Send className="mr-1.5 h-4 w-4" /> {s === "drafting" ? "Send to client" : "Send to client again"}</Button>
        ) : null}
        {s === "sent" ? (
          <>
            <Button size="sm" className="rounded-full" onClick={() => setOpen("answer-yes")}><CheckCircle2 className="mr-1.5 h-4 w-4" /> Yes, client accepted</Button>
            <Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpen("answer-no")}>Client wants changes</Button>
          </>
        ) : null}
        {s === "accepted" || (s === "changes" && journey.round > 0 && drafts > 0) ? (
          <Button size="sm" className="rounded-full" onClick={onSubmit}><ShieldCheck className="mr-1.5 h-4 w-4" /> {s === "changes" ? "Changes made — send to leadership" : "Send to leadership"}</Button>
        ) : null}
        {s === "approved" || s === "refused" ? (
          <Button size="sm" variant="outline" className="rounded-full" onClick={onAgain}><TrendingUp className="mr-1.5 h-4 w-4" /> New rate revision</Button>
        ) : null}
        {REVISION_OPEN.includes(s) && s !== "submitted" ? (
          <Button size="sm" variant="ghost" className="rounded-full text-muted-foreground hover:text-destructive" onClick={() => setOpen("cancel")}><X className="mr-1 h-4 w-4" /> Cancel revision</Button>
        ) : null}
      </div>
      {open === "answer-yes" || open === "answer-no" ? (
        <NoteDialog title={open === "answer-yes" ? "Client accepted the revised rates" : "Client asked for changes"}
          placeholder={open === "answer-yes" ? "Optional: who accepted and how (e.g. confirmed by email)" : "What the client wants changed"}
          required={open === "answer-no"} confirm="Save answer"
          run={(note) => rpc("crm_rate_revision_client_answer", { _id: journey.id, _accepted: open === "answer-yes", _note: note })}
          onDone={done} onClose={() => setOpen(null)} />
      ) : null}
      {open === "cancel" ? (
        <NoteDialog title="Cancel this rate revision?" placeholder="Why (optional)" confirm="Cancel revision" destructive
          description="Drafted revised rates are set aside; the present rates stay as they are."
          run={(note) => rpc("crm_rate_revision_cancel", { _id: journey.id, _note: note })} onDone={done} onClose={() => setOpen(null)} />
      ) : null}
    </section>
  );
}

function NoteDialog({ title, description, placeholder, confirm, required, destructive, run, onDone, onClose }: {
  title: string; description?: string; placeholder: string; confirm: string; required?: boolean; destructive?: boolean;
  run: (note: string) => Promise<unknown>; onDone: () => void; onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const m = useMutation({ mutationFn: () => run(note.trim()), onSuccess: () => { toast.success("Saved"); onDone(); }, onError: (e) => toast.error(errorText(e, "Could not save")) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle>{description ? <DialogDescription>{description}</DialogDescription> : null}</DialogHeader>
        <Textarea rows={3} placeholder={placeholder} value={note} onChange={(e) => setNote(e.target.value)} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={(required && note.trim().length < 3) || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SimpleDialog({ title, description, children, onClose }: { title: string; description?: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{title}</DialogTitle>{description ? <DialogDescription>{description}</DialogDescription> : null}</DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function AskDialog({ title, description, placeholder, rpcName, contractId, done, onClose }: {
  title: string; description: string; placeholder: string; rpcName: string; contractId: string; done: string; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const send = useMutation({
    mutationFn: () => rpc(rpcName, { _contract: contractId, _reason: reason }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm", "client"] }); toast.success(done); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not send the request")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <Textarea rows={4} placeholder={placeholder} value={reason} onChange={(e) => setReason(e.target.value)} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => send.mutate()} disabled={reason.trim().length < 5 || send.isPending}>{send.isPending ? "Sending…" : "Send to leadership"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Edit for people without direct contract edit: asks leadership (contract_edit_access); once allowed (7 days)
 *  opens the whole contract form. Used in the full contract view (Clients & Contracts › View contract). */
export function ContractEditAccess({ contractId, label }: { contractId: string; label: string }) {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const q = useQuery({
    queryKey: ["crm", "client", contractId, "edit-status"], enabled: session && !!contractId,
    queryFn: async (): Promise<EditStatus> => (await rpc("crm_contract_edit_status", { _contract: contractId })) as EditStatus,
  });
  return (
    <>
      <EditButton edit={q.data} onAsk={() => setAsking(true)} onEdit={() => setEditing(true)} />
      {asking ? (
        <AskDialog title="Ask to edit this contract" rpcName="crm_request_contract_edit" contractId={contractId}
          description={`${label}. Leadership decides in Approvals; once allowed, Edit opens the whole contract form for 7 days.`}
          placeholder="What needs to change and why (e.g. client asked for 2 more guards from 1 Jan)"
          done="Sent to leadership — you can edit once they allow it" onClose={() => setAsking(false)} />
      ) : null}
      {editing ? (
        <ContractEditDialogById contractId={contractId} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); void qc.invalidateQueries({ queryKey: ["crm", "client"] }); void qc.invalidateQueries({ queryKey: ["admin", "client-contracts"] }); }} />
      ) : null}
    </>
  );
}


/**
 * "Send to leadership": checks whether the agreed start date is in a month already invoiced / paid. If it
 * is, the arrears are worked out here (invoice + payroll engines) and shown before sending, and frozen
 * with the request — leadership approves exact amounts.
 */
function SubmitToLeadershipDialog({ journey, compare, onDone, onClose }: {
  journey: Revision;
  compare: RoleCompare[];
  onDone: () => void;
  onClose: () => void;
}) {
  const [calc, setCalc] = useState<RevisionArrearsPreview | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    if (!journey.effective_from) return;
    previewRevisionArrears({ data: { revisionId: journey.id } })
      .then((r) => { if (live) setCalc(r); })
      .catch((e: unknown) => { if (live) setCalcError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
    // Worked out once when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sum = calc?.summary ?? null;
  async function send() {
    if (!calc) return;
    setBusy(true);
    try {
      await submitRateRevision({ data: {
        revisionId: journey.id,
        compare: compare.map((c) => ({ role: c.role, quantity: c.quantity, shift_hours: c.shiftHours, current: c.current, revised: c.revised, rows: c.rows })),
      } });
      toast.success("Sent to leadership for approval");
      onDone();
    } catch (e) {
      toast.error(errorText(e, "Could not send"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Send to leadership for approval</DialogTitle>
          <DialogDescription>Leadership sees the reason, the client's answer and current vs revised rates side by side.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="rounded-xl bg-secondary/50 p-3">
            <div className="text-xs text-muted-foreground">New rates from</div>
            <div className="text-base font-semibold">{fmtDate(journey.effective_from)}</div>
          </div>
          {calcError ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-destructive">Could not check the closed months: {calcError}</div>
          ) : !calc ? (
            <div className="flex items-center gap-2 py-3 text-muted-foreground"><Clock className="h-4 w-4 animate-pulse" /> Checking invoices and payroll already done…</div>
          ) : calc.closed && sum ? (
            <div className="space-y-2 rounded-xl border-2 border-amber-500/60 bg-amber-500/10 p-3">
              <div className="font-semibold">This start date is in a month already closed</div>
              <p className="text-xs text-muted-foreground">{calc.reason}. On approval:</p>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>The new rate starts on <b>{fmtDate(calc.firstOpen)}</b> (the first open day).</li>
                <li>The days before that become <b>arrears</b> — finance bills / pays them now or adds them to the next invoice / payroll.</li>
              </ol>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="rounded-lg bg-card p-2">
                  <div className="text-xs text-muted-foreground">Client pays extra</div>
                  <div className="text-lg font-semibold tabular-nums">{inr(sum.clientTotal)}</div>
                  <div className="text-[11px] text-muted-foreground">before GST</div>
                </div>
                <div className="rounded-lg bg-card p-2">
                  <div className="text-xs text-muted-foreground">Staff get extra</div>
                  <div className="text-lg font-semibold tabular-nums">{inr(sum.staffTotal)}</div>
                  <div className="text-[11px] text-muted-foreground">{sum.staffPeople} {sum.staffPeople === 1 ? "person" : "people"} · gross</div>
                </div>
              </div>
              {sum.months.length > 0 && (
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground"><tr><th className="py-1 text-left">Period</th><th className="text-right">Client</th><th className="text-right">Staff</th></tr></thead>
                  <tbody>{sum.months.map((m) => (
                    <tr key={m.start} className="border-t border-border"><td className="py-1">{fmtDate(m.start)} – {fmtDate(m.end)}</td><td className="text-right tabular-nums">{inr(m.client)}</td><td className="text-right tabular-nums">{inr(m.staff)}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> No invoice or payroll is done for these days yet — no arrears.</div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button data-no-confirm="true" disabled={busy || !calc || !!calcError} onClick={() => void send()}><ShieldCheck className="mr-1.5 h-4 w-4" /> {busy ? "Sending…" : "Send to leadership"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
