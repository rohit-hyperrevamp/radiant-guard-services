// Sales › Clients › one client: read-only reflection of its contracts — billing (blue) and salary (green) per
// role, proofs, contract copy and the dated rate timeline (contract rate + every revision, the same rule
// payroll uses). Edit asks leadership first (workflow contract_edit_access); once allowed, roles and rate
// revisions are edited here with the contract editor itself.
import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarRange, ChevronDown, ChevronRight, Clock, Eye, Lock, Pencil, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StructureProofs } from "@/components/StructureProofs";
import { ContractCopySection } from "@/components/ContractCopySection";
import { ResourceRateRevisions } from "@/components/ResourceRateRevisions";
import {
  ResourceFormDialog, contractResourceToRow, mapContractResourceRow, salaryLinesFromJson, settleSalaryLines, useAllowanceTypes,
  type ContractResource,
} from "@/routes/admin.contracts.client-contracts";
import { contractMonthlyBilling } from "@/lib/contract-rate-display";
import { payrollRateSegmentsWith, type RateRevisionRow } from "@/lib/rate-revisions";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fmtDate, inr } from "@/lib/crm";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/sales/clients/$unitId")({
  head: () => ({ meta: [{ title: "Client — Radiant Sales" }] }),
  component: ClientDetailPage,
});

type Row = Record<string, unknown>;
type Contract = { id: string; contract_code: string | null; status: string; start_date: string | null; end_date: string | null; record_type: string | null };
type EditStatus = { direct: boolean; granted_until: string | null; pending: boolean; last_rejected: string | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };
const REV_FIELDS = ["components", "benefits", "deductions", "employer_contributions", "payroll_day_base_id", "billing_day_base_id", "shift_hours", "gross", "salary_structure"];
// India calendar date (the app's day), not UTC.
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** The role as it applies on `day`: the latest approved/expired revision covering the day, else the contract rate (payroll's rule). */
function rowOn(res: Row, revs: Row[], day: string): { row: Row; rev: Row | null } {
  let best: Row | null = null;
  for (const r of revs) {
    if (r.resource_id !== res.id || (r.status !== "approved" && r.status !== "expired")) continue;
    if (r.effective_from && String(r.effective_from) > day) continue;
    if (r.effective_to && String(r.effective_to) < day) continue;
    if (!best || String(r.effective_from ?? "") > String(best.effective_from ?? "")) best = r;
  }
  if (!best) return { row: res, rev: null };
  const row: Row = { ...res };
  for (const f of REV_FIELDS) if (f in best && (f !== "salary_structure" || best[f])) row[f] = best[f];
  return { row, rev: best };
}

function ratesOf(row: Row, allowanceTypes: ReturnType<typeof useAllowanceTypes>) {
  const r = mapContractResourceRow(row);
  const billing = contractMonthlyBilling(r as never);
  const sal = salaryLinesFromJson(row);
  const settled = sal ? settleSalaryLines(sal, allowanceTypes) : null;
  return { resource: r, billing, salary: settled };
}

function ClientDetailPage() {
  const { unitId } = Route.useParams();
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const allowanceTypes = useAllowanceTypes();

  const unitQ = useQuery({
    queryKey: ["crm", "client", unitId, "unit"], enabled: session,
    queryFn: async () => {
      const { data, error } = await db.from("units").select("id, code, name, customer_id, billing_state, client_state").eq("id", unitId).maybeSingle();
      if (error) throw new Error(error.message);
      let customer: string | null = null;
      if (data?.customer_id) customer = (await db.from("customers").select("name").eq("id", data.customer_id).maybeSingle()).data?.name ?? null;
      return { ...(data ?? {}), customer } as { code?: string; name?: string; billing_state?: string; client_state?: string; customer: string | null };
    },
  });
  const contractsQ = useQuery({
    queryKey: ["crm", "client", unitId, "contracts"], enabled: session,
    queryFn: async (): Promise<Contract[]> => {
      const { data, error } = await db.from("client_contracts").select("id, contract_code, status, start_date, end_date, record_type").eq("unit_id", unitId).order("start_date", { ascending: true });
      if (error) throw new Error(error.message);
      return ((data ?? []) as Contract[]).filter((c) => (c.record_type ?? "client") === "client");
    },
  });
  const contracts = contractsQ.data ?? [];
  const defaultContract = contracts.find((c) => c.status === "active") ?? contracts[contracts.length - 1];
  const [picked, setPicked] = useState<string | null>(null);
  const contract = contracts.find((c) => c.id === picked) ?? defaultContract;
  const cStart = contract?.start_date ?? "1900-01-01";
  const cEnd = contract?.end_date ?? "2999-12-31";
  const clamp = (d: string) => (d < cStart ? cStart : d > cEnd ? cEnd : d);
  const [dayPicked, setDayPicked] = useState<string | null>(null);
  const day = clamp(dayPicked ?? today());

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
      const { data, error } = await db.from("contract_rate_revisions").select("*").eq("contract_id", contract!.id).order("effective_from");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
  const desigQ = useQuery({
    queryKey: ["crm", "designation-names"], enabled: session, staleTime: 10 * 60_000,
    queryFn: async () => new Map<string, string>(((await db.from("designations").select("id, name")).data ?? []).map((d: { id: string; name: string }) => [d.id, d.name])),
  });
  const editQ = useQuery({
    queryKey: ["crm", "client", contract?.id, "edit-status"], enabled: session && !!contract,
    queryFn: async (): Promise<EditStatus> => {
      const { data, error } = await db.rpc("crm_contract_edit_status", { _contract: contract!.id });
      if (error) throw new Error(error.message);
      return data as EditStatus;
    },
  });
  const edit = editQ.data;
  const canEdit = !!edit && (edit.direct || !!edit.granted_until);

  const resources = resQ.data ?? [];
  const revisions = revQ.data ?? [];
  const lines = useMemo(() => resources.map((res) => {
    const { row, rev } = rowOn(res, revisions, day);
    const segs = payrollRateSegmentsWith([res], revisions as unknown as RateRevisionRow[], cStart, cEnd).get(String(res.id)) ?? [];
    const bands = segs.map((s) => {
      const at = rowOn(res, revisions, s.from);
      return { from: s.from, to: s.to, rev: at.rev, ...ratesOf(at.row, allowanceTypes) };
    });
    const upcoming = revisions.filter((r) => r.resource_id === res.id && r.status === "new_rate");
    return { res, row, rev, bands, upcoming, ...ratesOf(row, allowanceTypes) };
  }), [resources, revisions, day, cStart, cEnd, allowanceTypes]);

  const strength = lines.reduce((t, l) => t + (Number(l.res.quantity) || 0), 0);
  const billingTotal = lines.reduce((t, l) => t + l.billing * (Number(l.res.quantity) || 0), 0);
  const salaryTotal = lines.reduce((t, l) => t + (l.salary?.cost ?? 0) * (Number(l.res.quantity) || 0), 0);

  const [open, setOpen] = useState<Set<string>>(new Set());
  const [viewing, setViewing] = useState<{ resource: ContractResource; editable: boolean; id: string } | null>(null);
  const [asking, setAsking] = useState(false);

  const saveRole = useMutation({
    mutationFn: async ({ id, r }: { id: string; r: ContractResource }) => {
      const { error } = await db.from("contract_resources").update(contractResourceToRow(r)).eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm", "client", contract?.id] }); toast.success("Role saved"); setViewing(null); },
    onError: (e) => toast.error(errorText(e, "Could not save the role")),
  });

  const name = unitQ.data?.name ?? "Client";
  return (
    <div>
      <PageHeader
        eyebrow="Sales & Marketing · Client"
        title={name}
        description={[unitQ.data?.code, unitQ.data?.customer, unitQ.data?.billing_state || unitQ.data?.client_state].filter(Boolean).join(" · ")}
        crumbs={[{ label: "Sales & Marketing" }, { label: "Clients", to: "/admin/sales/clients" }, { label: name }]}
        kpis={
          <>
            <PageStat label="Contract" value={contract?.contract_code ?? "—"} sub={contract ? `${fmtDate(contract.start_date)} → ${fmtDate(contract.end_date)}` : undefined} />
            <PageStat label="Strength" value={strength} sub={`${lines.length} ${lines.length === 1 ? "role" : "roles"}`} />
            <PageStat label="Billing / month" value={inr(billingTotal)} sub={`rates on ${fmtDate(day)}`} />
            <PageStat label="Salary cost / month" value={inr(salaryTotal)} tone="success" />
          </>
        }
      />

      {/* Contract timeline: every contract of this client, oldest → newest. */}
      <section className="mb-4 rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold"><CalendarRange className="h-4 w-4 text-muted-foreground" /> Contract timeline</div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Show rates on
            <Input type="date" className="h-8 w-40" value={day} min={contract?.start_date ?? undefined} max={contract?.end_date ?? undefined} onChange={(e) => setDayPicked(e.target.value || null)} />
          </label>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {contracts.map((c) => (
            <button key={c.id} type="button" onClick={() => { setPicked(c.id); setDayPicked(null); }}
              className={cn("min-w-[12rem] shrink-0 rounded-xl border px-3 py-2 text-left transition-colors",
                c.id === contract?.id ? "border-primary bg-primary/10" : "border-border hover:bg-muted/40")}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold">{c.contract_code ?? "Contract"}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium capitalize",
                  c.status === "active" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>{c.status}</span>
              </div>
              <div className="mt-1 text-[11px] tabular-nums text-muted-foreground">{fmtDate(c.start_date)} → {fmtDate(c.end_date)}</div>
            </button>
          ))}
          {contractsQ.isLoading ? <div className="py-2 text-sm text-muted-foreground">Loading…</div> : null}
        </div>
      </section>

      {/* Contract copy + edit access */}
      {contract ? (
        <section className="mb-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-sm"><ContractCopySection contractId={contract.id} /></div>
          <div className="flex flex-col justify-center gap-2 rounded-2xl border border-border bg-card p-4 shadow-sm">
            {edit?.direct ? (
              <div className="flex items-center gap-2 text-sm"><ShieldCheck className="h-4 w-4 text-emerald-600" /> You can edit this contract</div>
            ) : edit?.granted_until ? (
              <div className="flex items-center gap-2 text-sm"><ShieldCheck className="h-4 w-4 text-emerald-600" /> Leadership allowed editing until {fmtDate(edit.granted_until, true)}</div>
            ) : edit?.pending ? (
              <div className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300"><Clock className="h-4 w-4" /> Edit request waiting for leadership</div>
            ) : (
              <>
                <Button className="rounded-full" onClick={() => setAsking(true)}><Lock className="mr-1.5 h-4 w-4" /> Edit — ask leadership</Button>
                {edit?.last_rejected ? <div className="max-w-xs text-xs text-muted-foreground">Last request declined: “{edit.last_rejected}”</div> : null}
              </>
            )}
            {edit?.direct ? (
              <Link to="/admin/contracts/client-contracts" search={{ unit: unitId } as never} className="text-xs font-medium text-primary underline">Open in Client Contracts</Link>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Roles: billing (blue) and salary (green) as they apply on the chosen day. */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div>
            <div className="text-sm font-semibold">Roles &amp; rates</div>
            <div className="text-xs text-muted-foreground">As they apply on {fmtDate(day)} · open a role for its full structure, proofs and rate timeline</div>
          </div>
        </div>
        <table className="ios-table w-full text-sm">
          <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
            <tr>
              <th className="px-5 py-3 font-medium">Role</th>
              <th className="px-5 py-3 font-medium">Strength</th>
              <th className="px-5 py-3 text-right font-medium text-blue-700 dark:text-blue-300">Billing / person / month</th>
              <th className="px-5 py-3 text-right font-medium text-emerald-700 dark:text-emerald-300">Salary gross · net · cost</th>
              <th className="px-5 py-3 font-medium">Rate period</th>
              <th className="px-5 py-3 text-right font-medium" data-col="actions">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {lines.map((l) => {
              const id = String(l.res.id);
              const roleName = desigQ.data?.get(String(l.res.designation_id)) ?? "Role";
              const band = l.bands.find((b) => b.from <= day && day <= b.to);
              const isOpen = open.has(id);
              return (
                <FragmentRow key={id}>
                  <tr className="cursor-pointer hover:bg-secondary/60" onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })}>
                    <td data-label="Role" className="px-5 py-3">
                      <div className="flex items-center gap-2 font-medium">{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}{roleName}</div>
                      <div className="pl-6 text-xs text-muted-foreground">{Number(l.row.shift_hours) || 8} h shift{l.rev ? " · revised rate" : ""}</div>
                    </td>
                    <td data-label="Strength" className="px-5 py-3 tabular-nums">{Number(l.res.quantity) || 0}</td>
                    <td data-label="Billing" className="px-5 py-3 text-right font-semibold tabular-nums text-blue-700 dark:text-blue-300">{inr(l.billing)}</td>
                    <td data-label="Salary" className="px-5 py-3 text-right tabular-nums">
                      {l.salary ? (
                        <span className="text-emerald-700 dark:text-emerald-300"><b>{inr(l.salary.gross)}</b> · {inr(l.salary.net)} · {inr(l.salary.cost)}</span>
                      ) : <span className="text-xs text-amber-700 dark:text-amber-300">No salary structure</span>}
                    </td>
                    <td data-label="Rate period" className="px-5 py-3 text-xs tabular-nums">{band ? `${fmtDate(band.from)} → ${fmtDate(band.to)}` : "—"}</td>
                    <td data-label="Actions" data-col="actions" className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <Button size="sm" variant="outline" className="h-8 rounded-full" onClick={() => setViewing({ id, editable: false, resource: { ...l.resource, id } })}><Eye className="mr-1 h-3.5 w-3.5" /> View</Button>
                        {canEdit && !l.rev ? (
                          <Button size="sm" className="h-8 rounded-full" onClick={() => setViewing({ id, editable: true, resource: { ...mapContractResourceRow(l.res), id } })}><Pencil className="mr-1 h-3.5 w-3.5" /> Edit</Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr className="bg-muted/10">
                      <td colSpan={6} className="px-5 py-4">
                        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                          <div>
                            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Rate periods · click one to see its rates</div>
                            <ol className="space-y-1.5">
                              {l.bands.map((b) => {
                                const on = b.from <= day && day <= b.to;
                                const future = b.from > today();
                                return (
                                  <li key={b.from}>
                                    <button type="button" onClick={() => setDayPicked(b.from)}
                                      className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl border px-3 py-2 text-left text-xs",
                                        on ? "border-primary bg-primary/10" : "border-border hover:bg-muted/40")}>
                                      <span className="tabular-nums">
                                        <b>{fmtDate(b.from)} → {fmtDate(b.to)}</b>
                                        <span className="ml-2 text-muted-foreground">{b.rev ? "Revised rate" : "Contract rate"}{future ? " · upcoming" : ""}</span>
                                      </span>
                                      <span className="tabular-nums text-blue-700 dark:text-blue-300">{inr(b.billing)}</span>
                                      <span className="tabular-nums text-emerald-700 dark:text-emerald-300">{b.salary ? inr(b.salary.gross) : "—"}</span>
                                    </button>
                                  </li>
                                );
                              })}
                              {l.upcoming.map((u) => (
                                <li key={String(u.id)} className="rounded-xl border border-dashed border-amber-500/50 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                                  New rate from {fmtDate(String(u.effective_from ?? ""))}{u.effective_to ? ` to ${fmtDate(String(u.effective_to))}` : ""} — waiting for leadership approval
                                </li>
                              ))}
                            </ol>
                          </div>
                          <div className="space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Proofs</div>
                            <StructureProofs resourceId={id} kind="billing" canEdit={false} />
                            <StructureProofs resourceId={id} kind="salary" canEdit={false} />
                          </div>
                        </div>
                        <div className="mt-4 rounded-xl border border-border p-3">
                          <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Rate revision</div>
                          <ResourceRateRevisions
                            resource={{ ...mapContractResourceRow(l.res), id }}
                            label={roleName}
                            canEdit={canEdit}
                            Editor={ResourceFormDialog}
                            contractStartDate={cStart}
                            contractEndDate={cEnd}
                            onPresentChanged={() => qc.invalidateQueries({ queryKey: ["crm", "client", contract?.id] })}
                          />
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </FragmentRow>
              );
            })}
            {!resQ.isLoading && lines.length === 0 ? <tr><td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">No roles on this contract.</td></tr> : null}
            {resQ.isLoading ? <tr><td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">Loading…</td></tr> : null}
          </tbody>
        </table>
      </section>

      {viewing ? (
        <ResourceFormDialog
          open
          readOnly={!viewing.editable}
          onOpenChange={(o) => { if (!o) setViewing(null); }}
          initial={viewing.resource}
          onSubmit={(r: ContractResource) => { if (viewing.editable) saveRole.mutate({ id: viewing.id, r }); else setViewing(null); }}
        />
      ) : null}
      {asking && contract ? <AskEditDialog contractId={contract.id} label={`${name} · ${contract.contract_code ?? ""}`} onClose={() => setAsking(false)} /> : null}
    </div>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function AskEditDialog({ contractId, label, onClose }: { contractId: string; label: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const send = useMutation({
    mutationFn: async () => {
      const { error } = await db.rpc("crm_request_contract_edit", { _contract: contractId, _reason: reason });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm", "client"] }); toast.success("Sent to leadership — you can edit once they allow it"); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not send the request")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Ask to edit this contract</DialogTitle>
          <DialogDescription>{label}. Leadership decides in Approvals; once allowed you can edit its roles and rates for 7 days. New rates still need leadership approval.</DialogDescription>
        </DialogHeader>
        <Textarea rows={4} placeholder="What needs to change and why (e.g. client asked for 2 more guards from 1 Jan, new wage rates)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => send.mutate()} disabled={reason.trim().length < 5 || send.isPending}>{send.isPending ? "Sending…" : "Send to leadership"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
