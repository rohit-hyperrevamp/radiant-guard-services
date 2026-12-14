import { Fragment, useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import { toast } from "sonner";
import { CheckCircle2, Copy, Download, Edit2, GitCompare, History, Loader2, X } from "lucide-react";
import { openExport } from "@/lib/csv-export";
import { mergePayItems } from "@/lib/pay-item-names";
import { supabase } from "@/integrations/supabase/client";
import { contractRoleBilling } from "@/lib/contract-rate-display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { logActivity } from "@/lib/activity-log";
import { confirmAction } from "@/components/ConfirmProvider";
import type { BenefitItem, ContractResource, ResourceComponent } from "@/routes/admin.contracts.client-contracts";
import { salaryLinesFromJson, salaryLinesToJson } from "@/lib/salary-structure";
import { ClosedMonthRateRequest } from "@/components/ClosedMonthRateRequest";
import { fetchClosedInfo, type ClosedInfo } from "@/lib/rate-arrears";

type Rev = {
  id: string;
  contract_id: string;
  resource_id: string;
  status: "new_rate" | "approved" | "expired" | "discarded";
  effective_from: string | null;
  effective_to: string | null;
  components: ContractResource["components"];
  benefits: ContractResource["benefits"];
  deductions: ContractResource["deductions"];
  employer_contributions: ContractResource["employerContributions"];
  payroll_day_base_id: string | null;
  billing_day_base_id: string | null;
  shift_hours: number;
  promoted_at: string | null;
  /** Salary structure of this rate (null/{} = salary follows billing). */
  salary_structure?: unknown;
};

type EditorProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: ContractResource | null;
  onSubmit: (r: ContractResource) => void;
};

const sum = (arr: { amount?: unknown }[] | undefined) =>
  (arr ?? []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
const fmt = (n: number) =>
  `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d: string | null) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const todayIso = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const revRes = (base: ContractResource, r: Rev) => revToResource(base, r);

function revToResource(base: ContractResource, r: Rev): ContractResource {
  return {
    ...base,
    components: r.components ?? [],
    benefits: r.benefits ?? [],
    deductions: r.deductions ?? [],
    employerContributions: r.employer_contributions ?? [],
    payrollDayBaseId: r.payroll_day_base_id,
    billingDayBaseId: r.billing_day_base_id,
    shiftHours: ([8,10,12].includes(Number(r.shift_hours)) ? (Number(r.shift_hours) as 8 | 10 | 12) : 8),
    salaryStructure: r.salary_structure === undefined ? base.salaryStructure ?? null : salaryLinesFromJson<ResourceComponent, BenefitItem>({ salary_structure: r.salary_structure }),
  };
}

export function ResourceRateRevisions({
  resource,
  label,
  canEdit,
  canExportRates = false,
  Editor,
  contractStartDate,
  contractEndDate,
  onPresentChanged,
  approveViaWorkflow = false,
}: {
  resource: ContractResource;
  label: string;
  canEdit: boolean;
  canExportRates?: boolean;
  Editor: ComponentType<EditorProps>;
  contractStartDate: string;
  contractEndDate: string;
  /** Called when the saved line may now hold a different present rate. */
  onPresentChanged?: () => void;
  /** Sales rate-revision journey: drafts only — approval happens through leadership's workflow, approved rates are not edited here. */
  approveViaWorkflow?: boolean;
}) {
  const canChangeApproved = canEdit && !approveViaWorkflow;
  const [revs, setRevs] = useState<Rev[]>([]);
  const [contractId, setContractId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [applicableFrom, setApplicableFrom] = useState("");
  const [applicableTill, setApplicableTill] = useState(contractEndDate);
  const [closedInfo, setClosedInfo] = useState<ClosedInfo | null>(null);
  const [pendingRequest, setPendingRequest] = useState<{ id: string; created_at: string } | null>(null);

  const load = useCallback(async () => {
    if (!resource.id) return;
    const { data } = await supabase
      .from("contract_rate_revisions" as never)
      .select("*")
      .eq("resource_id", resource.id)
      .neq("status", "discarded")
      .order("effective_from", { ascending: false, nullsFirst: false });
    setRevs((data ?? []) as unknown as Rev[]);
    const { data: cr } = await supabase
      .from("contract_resources" as never)
      .select("contract_id")
      .eq("id", resource.id)
      .maybeSingle();
    setContractId(((cr as { contract_id?: string } | null)?.contract_id) ?? null);
    const { data: req } = await supabase
      .from("approval_requests" as never)
      .select("id, created_at")
      .eq("workflow_key", "contract_rate_backdate")
      .eq("entity_id", resource.id)
      .eq("status", "pending")
      .maybeSingle();
    setPendingRequest((req as { id: string; created_at: string } | null) ?? null);
  }, [resource.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const today = todayIso();
  const draft = revs.find((r) => r.status === "new_rate") ?? null;
  const dated = revs.filter((r) => r.status === "approved" || r.status === "expired");
  // Classify by dates, not by status: a rate that was "expired" by a future approval is still present until its end date.
  const upcoming = dated
    .filter((r) => r.status === "approved" && (r.effective_from ?? "") > today)
    .sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)));
  const presentRow =
    dated.find((r) => (r.effective_from ?? "0000") <= today && (r.effective_to ?? "9999") >= today) ?? null;
  const history = dated
    .filter((r) => r.id !== presentRow?.id && (r.effective_to ?? "9999") < today)
    .sort((a, b) => String(b.effective_to).localeCompare(String(a.effective_to)));
  const presentFrom = presentRow?.effective_from ?? (history[0]?.effective_to ? addDays(history[0].effective_to, 1) : contractStartDate);
  const presentTo = presentRow?.effective_to ?? (upcoming[0]?.effective_from ? addDays(upcoming[0].effective_from, -1) : contractEndDate);
  const draftResource = useMemo(() => (draft ? revRes(resource, draft) : null), [draft, resource]);
  const [compareRevId, setCompareRevId] = useState<string | null>(null);
  const comparedRow = dated.find((r) => r.id === compareRevId) ?? null;
  const comparedIsExpired = !!comparedRow && history.some((h) => h.id === comparedRow.id);
  const comparedExpired = comparedIsExpired ? comparedRow : null;
  const comparedUpcoming = comparedRow && !comparedIsExpired ? comparedRow : null;
  const comparisonBase = comparedExpired ? revRes(resource, comparedExpired) : resource;
  const comparisonTarget = comparedExpired ? resource : comparedUpcoming ? revRes(resource, comparedUpcoming) : draftResource;
  const revisedFrom = comparedUpcoming ? comparedUpcoming.effective_from : applicableFrom;
  const revisedTo = comparedUpcoming ? comparedUpcoming.effective_to : applicableTill;
  const [editUpcomingId, setEditUpcomingId] = useState<string | null>(null);
  const [datesUpcomingId, setDatesUpcomingId] = useState<string | null>(null);
  const editUpcoming = upcoming.find((r) => r.id === editUpcomingId) ?? null;

  if (!resource.id) return null;

  // Same monthly billing as the resource list, rate editor and invoices.
  const billing = (r: ContractResource) => contractRoleBilling(r);

  async function createCopy() {
    if (!contractId) return;
    setBusy(true);
    const gross = sum(resource.components);
    const { error } = await supabase.from("contract_rate_revisions" as never).insert({
      contract_id: contractId,
      resource_id: resource.id,
      status: "new_rate",
      gross,
      components: resource.components,
      benefits: resource.benefits,
      deductions: resource.deductions,
      employer_contributions: resource.employerContributions,
      payroll_day_base_id: resource.payrollDayBaseId,
      billing_day_base_id: resource.billingDayBaseId,
      shift_hours: resource.shiftHours,
    } as never);
    setBusy(false);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Contract Rate Card", action: "create", entityType: "contract_rate_revisions", entityId: resource.id, entityLabel: `${label} revised rate` });
    toast.success("Revised rate copy created — edit the wages, then review and approve.");
    void load();
  }

  async function saveDraft(r: ContractResource) {
    if (!draft) return;
    const { error } = await supabase
      .from("contract_rate_revisions" as never)
      .update({
        gross: sum(r.components),
        components: r.components,
        benefits: r.benefits,
        deductions: r.deductions,
        employer_contributions: r.employerContributions,
        payroll_day_base_id: r.payrollDayBaseId,
        billing_day_base_id: r.billingDayBaseId,
        shift_hours: r.shiftHours,
        salary_structure: salaryLinesToJson(r.salaryStructure) ?? {},
        updated_at: new Date().toISOString(),
      } as never)
      .eq("id", draft.id);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Contract Rate Card", action: "update", entityType: "contract_rate_revisions", entityId: draft.id, entityLabel: `${label} revised rate` });
    toast.success("Revised rate saved");
    setEditOpen(false);
    void load();
  }

  async function discard() {
    if (!draft) return;
    const confirmed = await confirmAction({
      title: "Discard revised rate?",
      description: "This revised rate and all changes made to it will be permanently discarded. The present rate will remain unchanged.",
      confirmText: "Discard revised rate",
      cancelText: "Keep revised rate",
      destructive: true,
      tone: "warning",
    });
    if (!confirmed) return;
    setBusy(true);
    const { error } = await supabase
      .from("contract_rate_revisions" as never)
      .update({ status: "discarded" } as never)
      .eq("id", draft.id);
    setBusy(false);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Contract Rate Card", action: "delete", entityType: "contract_rate_revisions", entityId: draft.id, entityLabel: `${label} revised rate` });
    toast.success("Revised rate discarded");
    void load();
  }

  async function updateUpcoming(id: string, from: string, to: string, r?: ContractResource) {
    if (!from || !to || to < from) return toast.error("Choose a valid applicable from / till range");
    setBusy(true);
    const payload = r
      ? {
          gross: sum(r.components),
          components: r.components,
          benefits: r.benefits,
          deductions: r.deductions,
          employer_contributions: r.employerContributions,
          payroll_day_base_id: r.payrollDayBaseId ?? "",
          billing_day_base_id: r.billingDayBaseId ?? "",
          shift_hours: r.shiftHours,
          salary_structure: salaryLinesToJson(r.salaryStructure) ?? {},
        }
      : null;
    const { error } = await supabase.rpc("update_scheduled_contract_rate_revision" as never, {
      _id: id, _effective_from: from, _effective_to: to, _payload: payload,
    } as never);
    setBusy(false);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Contract Rate Card", action: "update", entityType: "contract_rate_revisions", entityId: id, entityLabel: `${label} upcoming rate`, details: { effectiveFrom: from, effectiveTo: to } });
    toast.success("Upcoming rate updated");
    setEditUpcomingId(null);
    setDatesUpcomingId(null);
    onPresentChanged?.();
    void load();
  }

  async function approve() {
    if (!draft || !applicableFrom || !applicableTill) return toast.error("Choose both applicable dates");
    if (applicableTill < applicableFrom) return toast.error("Applicable till cannot be before applicable from");
    // A month already invoiced or paid is never changed directly: it goes for approval and becomes arrears.
    try {
      const info = await fetchClosedInfo(String(resource.id), applicableFrom, applicableTill);
      if (info.closed) {
        setApproveOpen(false);
        setClosedInfo(info);
        return;
      }
    } catch (e) {
      return toast.error(e instanceof Error ? e.message : String(e));
    }
    const confirmed = await confirmAction({
      title: "Approve revised rate?",
      description: `The revised rate will apply from ${fmtDate(applicableFrom)} till ${fmtDate(applicableTill)}. The present rate will end on the previous day, and earlier payroll and invoices will remain unchanged.`,
      confirmText: "Approve revised rate",
      cancelText: "Cancel",
      tone: "success",
    });
    if (!confirmed) return;
    setBusy(true);
    const { error } = await supabase.rpc("approve_contract_rate_revision" as never, {
      _id: draft.id,
      _effective_from: applicableFrom,
      _effective_to: applicableTill,
    } as never);
    setBusy(false);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Contract Rate Card", action: "approve", entityType: "contract_rate_revisions", entityId: draft.id, entityLabel: label, details: { effectiveFrom: applicableFrom, effectiveTo: applicableTill } });
    toast.success(
      applicableFrom <= todayIso()
        ? `Revised rate approved from ${fmtDate(applicableFrom)} till ${fmtDate(applicableTill)}`
        : `Revised rate approved — applies automatically from ${fmtDate(applicableFrom)} till ${fmtDate(applicableTill)}`,
    );
    setApproveOpen(false);
    setCompareOpen(false);
    void load();
    onPresentChanged?.();
  }

  // Export the visible comparison table (same columns/rows as the dialog).
  function exportComparison() {
    if (!comparisonTarget) return;
    const leftLabel = comparedExpired ? "Expired Rate" : "Present Rate";
    const rightLabel = comparedExpired ? "Present Rate" : "Revised Rate";
    const leftDates = comparedExpired
      ? `${fmtDate(comparedExpired.effective_from ?? contractStartDate)} – ${fmtDate(comparedExpired.effective_to)}`
      : `${fmtDate(presentFrom)} – ${fmtDate(presentTo)}`;
    const rightDates = comparedExpired
      ? `${fmtDate(presentFrom)} – ${fmtDate(presentTo)}`
      : revisedFrom && revisedTo
        ? `${fmtDate(revisedFrom)} – ${fmtDate(revisedTo)}`
        : `${fmtDate(contractStartDate)} – ${fmtDate(contractEndDate)}`;
    const rows: Record<string, unknown>[] = [];
    for (const g of compareRows) {
      rows.push({ item: g.group.toUpperCase(), left: "", right: "", change: "" });
      for (const l of g.lines) {
        rows.push({
          item: l.name,
          left: l.cur,
          right: l.nxt,
          change: l.nxt - l.cur === 0 ? "—" : l.nxt - l.cur,
        });
      }
    }
    rows.push({
      item: "Monthly billing",
      left: billing(comparisonBase),
      right: billing(comparisonTarget),
      change: billing(comparisonTarget) - billing(comparisonBase),
    });
    openExport({
      filename: `${label}-rate-comparison`,
      rows,
      columns: [
        { key: "item", header: "Item" },
        { key: "left", header: `${leftLabel} (${leftDates})` },
        { key: "right", header: `${rightLabel} (${rightDates})` },
        { key: "change", header: "Change" },
      ],
      labels: {
        xlsx: { title: "Download Excel", desc: "Comparison as a spreadsheet" },
        pdf: { title: "Download PDF", desc: "Comparison as a printable document" },
      },
    });
  }

  // Comparison rows by item name across wages, deductions, employer cost.
  const compareRows = (() => {
    if (!comparisonTarget) return [];
    const groups: [string, { name?: string; amount?: unknown }[], { name?: string; amount?: unknown }[]][] = [
      ["Wages", comparisonBase.components, comparisonTarget.components],
      ["Deductions", comparisonBase.deductions, comparisonTarget.deductions],
      ["Employer cost", comparisonBase.employerContributions, comparisonTarget.employerContributions],
    ];
    return groups.map(([g, a, b]) => {
      const current = mergePayItems(a.map((x) => ({ ...x, name: x.name ?? "" })));
      const revised = mergePayItems(b.map((x) => ({ ...x, name: x.name ?? "" })));
      const names = Array.from(new Set([...current, ...revised].map((x) => x.name)));
      return {
        group: g,
        lines: names.map((n) => {
          const cur = Number(current.find((x) => x.name === n)?.amount) || 0;
          const nxt = Number(revised.find((x) => x.name === n)?.amount) || 0;
          return { name: n, cur, nxt };
        }),
      };
    });
  })();

  return (
    <div className="mt-2 space-y-1.5 border-t border-border pt-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="font-semibold uppercase tracking-wider text-muted-foreground">Rate timeline</span>
        {!draft && canEdit && (
          <Button type="button" size="sm" variant="outline" className="ml-auto h-7 text-[11px]" disabled={busy} onClick={createCopy}>
            <Copy className="mr-1 h-3 w-3" /> Copy as revised rate
          </Button>
        )}
      </div>

      {/* 1. Present */}
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-rate-present/60 px-2.5 py-2 text-xs text-rate-present-foreground">
        <CheckCircle2 className="h-3.5 w-3.5" />
        <span className="rounded-full bg-rate-present px-2 py-0.5 text-[11px] font-bold">Present rate</span>
        <span className="font-semibold tabular-nums">{fmt(billing(resource))}</span>
        <span>{fmtDate(presentFrom)} – {fmtDate(presentTo)}</span>
      </div>

      {/* 2. Upcoming */}
      {upcoming.map((u) => (
        <div key={u.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-rate-revised/60 px-2.5 py-2 text-xs text-rate-revised-foreground">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span className="rounded-full bg-rate-revised px-2 py-0.5 text-[11px] font-bold">Upcoming · approved</span>
          <span className="font-semibold tabular-nums">{fmt(billing(revRes(resource, u)))}</span>
          <span>{fmtDate(u.effective_from)} – {fmtDate(u.effective_to)}</span>
          <div className="ml-auto flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => { setCompareRevId(u.id); setCompareOpen(true); }}>
              <GitCompare className="mr-1 h-3 w-3" /> Compare with present
            </Button>
            {canChangeApproved && (
              <>
                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setEditUpcomingId(u.id)}>
                  <Edit2 className="mr-1 h-3 w-3" /> Edit wages
                </Button>
                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => { setApplicableFrom(u.effective_from ?? ""); setApplicableTill(u.effective_to ?? contractEndDate); setDatesUpcomingId(u.id); }}>
                  Change dates
                </Button>
              </>
            )}
          </div>
        </div>
      ))}

      {/* 3. Expired, newest first */}
      {history.length > 0 && (
        <div className="space-y-1.5">
          {history.map((expiredRate) => {
            const expiredResource = revToResource(resource, expiredRate);
            return (
              <div key={expiredRate.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs">
                <History className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Expired</span>
                <span className="font-medium tabular-nums">{fmt(billing(expiredResource))}</span>
                <span className="text-muted-foreground">
                  {fmtDate(expiredRate.effective_from ?? contractStartDate ?? null)} – {fmtDate(expiredRate.effective_to)}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="ml-auto h-7 text-[11px]"
                  onClick={() => {
                    setCompareRevId(expiredRate.id);
                    setCompareOpen(true);
                  }}
                >
                  <GitCompare className="mr-1 h-3 w-3" /> Compare with present
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {draft && draftResource && (
        <div className="rounded-md border border-dashed border-primary/40 bg-primary/5 p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-rate-revised px-2 py-0.5 text-[11px] font-semibold text-rate-revised-foreground">Revised rate</span>
              <span className="text-muted-foreground">Not used until approved</span>
              {pendingRequest ? (
                <a href={`/admin/approvals?request=${pendingRequest.id}`} className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 underline-offset-2 hover:underline dark:text-amber-300">
                  Closed month — waiting for approval
                </a>
              ) : null}
            </div>
            <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => { setCompareRevId(null); setCompareOpen(true); }}>
              <GitCompare className="mr-1 h-3 w-3" /> Review present vs revised
            </Button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold">
               Present <span className="text-rate-present-foreground">{fmt(billing(resource))}</span>
               {" → "}Revised <span className="text-rate-revised-foreground">{fmt(billing(draftResource))}</span>
            </span>
            <span className="text-muted-foreground">
              Present rate: {fmtDate(presentFrom)} – {fmtDate(presentTo)}
               {" · "}Revised rate: {applicableFrom && applicableTill ? `${fmtDate(applicableFrom)} – ${fmtDate(applicableTill)}` : "dates set on approval"}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {canEdit && !pendingRequest && (
              <>
                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setEditOpen(true)}>
                  <Edit2 className="mr-1 h-3 w-3" /> Edit new rate
                </Button>
                 {!approveViaWorkflow && (
                 <Button type="button" data-no-confirm="true" size="sm" className="h-7 text-[11px]" onClick={() => { setApplicableFrom(""); setApplicableTill(contractEndDate); setApproveOpen(true); }}>
                  <CheckCircle2 className="mr-1 h-3 w-3" /> Approve
                </Button>
                 )}
                <Button type="button" size="sm" variant="ghost" className="h-7 text-[11px] text-muted-foreground hover:text-destructive" disabled={busy} onClick={discard}>
                  <X className="mr-1 h-3 w-3" /> Discard
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {editOpen && draftResource && (
        <Editor open={editOpen} onOpenChange={setEditOpen} initial={draftResource} onSubmit={saveDraft} />
      )}

      <Dialog open={compareOpen} onOpenChange={(open) => { setCompareOpen(open); if (!open) setCompareRevId(null); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{label} — {comparedExpired ? "Expired rate vs Present rate" : "Present rate vs Revised rate"}</DialogTitle>
            <DialogDescription>
              {comparedExpired
                ? `The previous rate expired on ${fmtDate(comparedExpired.effective_to)}. Monthly amounts are retained for historical comparison.`
                : comparedUpcoming ? "Monthly amounts. This revised rate is approved and starts automatically on its applicable-from date." : "Monthly amounts. The revised rate is not used until approved."}
            </DialogDescription>
          </DialogHeader>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs">
                <th className="border border-border bg-muted px-2 py-2 font-semibold">Item</th>
                <th className={`border border-border px-2 py-2 text-right ${comparedExpired ? "bg-muted" : "bg-rate-present text-rate-present-foreground"}`}>
                  <div className="font-bold">{comparedExpired ? "Expired Rate" : "Present Rate"}</div>
                  <div className="text-[10px] font-normal opacity-80">
                    {comparedExpired
                      ? `${fmtDate(comparedExpired.effective_from ?? contractStartDate)} – ${fmtDate(comparedExpired.effective_to)}`
                      : `${fmtDate(presentFrom)} – ${fmtDate(presentTo)}`}
                  </div>
                </th>
                <th className={`border border-border px-2 py-2 text-right ${comparedExpired ? "bg-rate-present text-rate-present-foreground" : "bg-rate-revised text-rate-revised-foreground"}`}>
                  <div className="font-bold">{comparedExpired ? "Present Rate" : "Revised Rate"}</div>
                  <div className="text-[10px] font-normal opacity-80">
                    {comparedExpired
                      ? `${fmtDate(presentFrom)} – ${fmtDate(presentTo)}`
                      : revisedFrom && revisedTo
                        ? `${fmtDate(revisedFrom)} – ${fmtDate(revisedTo)}`
                        : `${fmtDate(contractStartDate)} – ${fmtDate(contractEndDate)}`}
                  </div>
                </th>
                <th className="border border-border bg-muted px-2 py-2 text-right font-semibold">Change</th>
              </tr>
            </thead>
            <tbody>
              {compareRows.map((g) => (
                <Fragment key={g.group}>
                  <tr><td colSpan={4} className="pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g.group}</td></tr>
                  {g.lines.map((l) => (
                    <tr key={g.group + l.name}>
                      <td className="border border-border px-2 py-1">{l.name}</td>
                       <td className={`border border-border px-2 py-1.5 text-right tabular-nums ${comparedExpired ? "bg-muted/50" : "bg-rate-present/45 text-rate-present-foreground"}`}>{fmt(l.cur)}</td>
                       <td className={`border border-border px-2 py-1.5 text-right tabular-nums ${comparedExpired ? "bg-rate-present/45 text-rate-present-foreground" : "bg-rate-revised/45 text-rate-revised-foreground"}`}>{fmt(l.nxt)}</td>
                      <td className={`border border-border px-2 py-1 text-right tabular-nums ${l.nxt - l.cur > 0 ? "text-emerald-600" : l.nxt - l.cur < 0 ? "text-destructive" : "text-muted-foreground"}`}>
                        {l.nxt - l.cur === 0 ? "—" : fmt(l.nxt - l.cur)}
                      </td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {comparisonTarget && (
                <tr className="font-bold">
                  <td className="border border-border bg-muted px-2 py-2.5">Monthly billing</td>
                   <td className={`border border-border px-2 py-2.5 text-right tabular-nums ${comparedExpired ? "bg-muted" : "bg-rate-present text-rate-present-foreground"}`}>{fmt(billing(comparisonBase))}</td>
                   <td className={`border border-border px-2 py-2.5 text-right tabular-nums ${comparedExpired ? "bg-rate-present text-rate-present-foreground" : "bg-rate-revised text-rate-revised-foreground"}`}>{fmt(billing(comparisonTarget))}</td>
                  <td className="border border-border bg-muted px-2 py-2.5 text-right tabular-nums">{fmt(billing(comparisonTarget) - billing(comparisonBase))}</td>
                </tr>
              )}
            </tbody>
          </table>
          <DialogFooter className="gap-2 sm:justify-between">
            {canExportRates ? (
              <Button type="button" variant="outline" onClick={exportComparison} disabled={!comparisonTarget}>
                <Download className="mr-1.5 h-4 w-4" /> Export comparison
              </Button>
            ) : <span />}
            {canEdit && !approveViaWorkflow && !comparedExpired && !comparedUpcoming && (
              <Button type="button" data-no-confirm="true" onClick={() => { setApplicableFrom(""); setApplicableTill(contractEndDate); setApproveOpen(true); }}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve revised rate
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editUpcoming && (
        <Editor open onOpenChange={(o) => { if (!o) setEditUpcomingId(null); }} initial={revRes(resource, editUpcoming)} onSubmit={(r) => updateUpcoming(editUpcoming.id, editUpcoming.effective_from ?? "", editUpcoming.effective_to ?? "", r)} />
      )}

      <Dialog open={!!datesUpcomingId} onOpenChange={(o) => { if (!o) setDatesUpcomingId(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change upcoming rate dates</DialogTitle>
            <DialogDescription>The present rate will end the day before the new applicable-from date.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground">Applicable from</Label>
              <Input type="date" value={applicableFrom} min={addDays(today, 1)} max={applicableTill || contractEndDate} onChange={(e) => setApplicableFrom(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground">Applicable till</Label>
              <Input type="date" value={applicableTill} min={applicableFrom || today} max={contractEndDate} onChange={(e) => setApplicableTill(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDatesUpcomingId(null)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => datesUpcomingId && updateUpcoming(datesUpcomingId, applicableFrom, applicableTill)}>Save dates</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {draft && closedInfo ? (
        <ClosedMonthRateRequest
          open={!!closedInfo}
          onOpenChange={(o) => { if (!o) setClosedInfo(null); }}
          info={closedInfo}
          revisionId={draft.id}
          resourceId={String(resource.id)}
          rate={draft as unknown as Record<string, unknown>}
          label={label}
          from={applicableFrom}
          to={applicableTill}
          onSent={() => { setCompareOpen(false); void load(); }}
        />
      ) : null}

      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve revised rate</DialogTitle>
            <DialogDescription>
              The revised rate applies to payroll and invoices only within this date range. Earlier days stay on the present rate, which becomes expired the day before.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground">Applicable from</Label>
              <Input type="date" value={applicableFrom} min={contractStartDate} max={applicableTill || contractEndDate} onChange={(e) => setApplicableFrom(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground">Applicable till</Label>
              <Input type="date" value={applicableTill} min={applicableFrom || contractStartDate} max={contractEndDate} onChange={(e) => setApplicableTill(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setApproveOpen(false)}>Cancel</Button>
             <Button type="button" data-no-confirm="true" disabled={busy || !applicableFrom || !applicableTill || applicableTill < applicableFrom} onClick={approve}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />}
              Approve
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
