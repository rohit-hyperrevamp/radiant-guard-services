import { FormFooter } from "@/components/FormFooter";
import { FormField, useFormErrors } from "@/components/FormField";
import { StateSelect } from "@/components/StateSelect";
import { todayIST } from "@/lib/contract-renewals";
import { DutyHoursSelectItems } from "@/components/DutyHoursSelectItems";
import { useDeferredValue, useMemo, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Download, ExternalLink, PhoneCall, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { SalesViewToggle } from "@/components/sales/SalesViewToggle";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadCsv } from "@/lib/csv-export";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { crmDb, crmRpc, fetchDesignations, fetchLeads, fetchQuotes, fmtDate, inr, latestQuoteByLead, LEAD_SOURCES, PROPOSAL_FILTERS, QK, QUOTE_LABEL, QUOTE_TONE, type CrmLead, type ProposalFilter } from "@/lib/crm";
import { ALERT_TEXT, staleReasons } from "@/lib/crm-insights";
import { LogActivityDialog, OwnerSelect, StageBadge, useCrmMe, useStages } from "@/components/sales/sales-ui";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/form-copy";

type Tab = "new" | "pipeline" | "attention" | "won" | "lost" | "all";
type Search = { tab?: Tab; overdue?: true; stage?: string; proposal?: ProposalFilter; new?: true };

export const Route = createFileRoute("/admin/sales/prospects/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    tab: ["new", "pipeline", "attention", "won", "lost", "all"].includes(String(s.tab)) ? (s.tab as Tab) : undefined,
    overdue: s.overdue === true || s.overdue === "true" ? true : undefined,
    stage: typeof s.stage === "string" ? s.stage : undefined,
    proposal: PROPOSAL_FILTERS.some((p) => p.value === s.proposal) ? (s.proposal as ProposalFilter) : undefined,
    new: s.new === true || s.new === "1" || s.new === 1 ? true : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Prospects — Radiant Sales" },
      { name: "description", content: "Every prospect from first call to won or lost." },
      { property: "og:title", content: "Prospects — Radiant Sales" },
      { property: "og:description", content: "Every prospect from first call to won or lost." },
    ],
  }),
  component: LeadsPage,
});

function LeadsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/sales/prospects/" });
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const me = useCrmMe();
  const { canExport } = useCurrentPermissions();
  const stages = useStages();
  const leadsQ = useQuery({ queryKey: QK.leads, queryFn: fetchLeads, enabled: session });
  const quotesQ = useQuery({ queryKey: QK.quotes, queryFn: () => fetchQuotes(), enabled: session });
  const leads = leadsQ.data ?? [];
  const viewAll = !!me.data?.view_all;

  const [tab, setTab] = useSessionState<Tab>("admin.sales.prospects:tab", "pipeline");
  const [q, setQ] = useSessionState("admin.sales.prospects:q", "");
  const [owner, setOwner] = useSessionState("admin.sales.prospects:owner", "all");
  const [source, setSource] = useSessionState("admin.sales.prospects:source", "all");
  const [proposalPick, setProposalPick] = useSessionState<ProposalFilter>("admin.sales.prospects:proposal", "any");
  const proposal: ProposalFilter = search.proposal ?? proposalPick;
  const pickProposal = (v: ProposalFilter) => { setProposalPick(v); if (search.proposal) navigate({ search: {}, replace: true }); };
  const deferredQ = useDeferredValue(q);
  // ?new=1 (e.g. "New client" in Clients & Contracts): open the New prospect form straight away.
  const [createOpen, setCreateOpen] = useState(!!search.new);
  const [logFor, setLogFor] = useState<CrmLead | null>(null);
  // Dashboard links choose the tab once.
  const activeTab: Tab = search.tab ?? (search.overdue ? "attention" : tab);
  const pickTab = (t: Tab) => { setTab(t); if (search.tab || search.overdue || search.stage || search.proposal) navigate({ search: {}, replace: true }); };

  const quotesByLead = useMemo(() => {
    const m = new Map<string, NonNullable<typeof quotesQ.data>>();
    for (const x of quotesQ.data ?? []) m.set(x.lead_id, [...(m.get(x.lead_id) ?? []), x]);
    return m;
  }, [quotesQ.data]);
  const latestQuote = useMemo(() => latestQuoteByLead(quotesQ.data ?? []), [quotesQ.data]);
  const proposalOk = (leadId: string) => {
    if (proposal === "any") return true;
    const lq = latestQuote.get(leadId);
    return proposal === "none" ? !lq : lq?.status === proposal;
  };
  const now = Date.now();
  const enriched = useMemo(() => leads.map((l) => {
    const st = stages.byKey.get(l.stage_key);
    return { lead: l, stage: st, stale: staleReasons(l, st, quotesByLead.get(l.id) ?? [], null, now) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [leads, stages.byKey, quotesByLead]);

  const inTab = (e: (typeof enriched)[number], t: Tab) => {
    const st = e.stage;
    if (t === "all") return true;
    if (t === "won") return !!st?.is_won;
    if (t === "lost") return !!st?.is_lost;
    if (t === "attention") return e.stale.length > 0;
    if (t === "new") return st?.phase === "lead";
    return !!st && !st.is_won && !st.is_lost && st.phase !== "lead";
  };
  const owners = useMemo(() => [...new Map(leads.filter((l) => l.owner_id).map((l) => [l.owner_id!, l.owner_name || "—"])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [leads]);
  const filtered = rankBySearch(
    enriched.filter((e) => {
      if (!inTab(e, activeTab)) return false;
      if (!proposalOk(e.lead.id)) return false;
      if (search.stage && e.lead.stage_key !== search.stage) return false;
      if (owner !== "all" && e.lead.owner_id !== owner) return false;
      if (source !== "all" && e.lead.source !== source) return false;
      return true;
    }),
    deferredQ,
    ({ lead: l }) => [l.lead_code, l.company_name, l.contact_name, l.contact_phone, l.city, l.state, l.owner_name],
  );
  const pg = usePagination(filtered, 20);
  const count = (t: Tab) => enriched.filter((e) => inTab(e, t)).length;
  const open = enriched.filter((e) => inTab(e, "new") || inTab(e, "pipeline"));
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const wonMonth = enriched.filter((e) => e.stage?.is_won && e.lead.won_at && new Date(e.lead.won_at).getTime() >= monthStart);

  const alert = useMutation({
    mutationFn: (e: (typeof enriched)[number]) => crmRpc("crm_alert_rep", { _lead: e.lead.id, _kind: e.stale[0]?.kind ?? "other", _message: e.stale[0] ? ALERT_TEXT[e.stale[0].kind] : "Please update this lead." }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Alert sent to the rep"); },
    onError: (err) => toast.error(errorText(err, "Could not alert")),
  });
  const del = useMutation({
    mutationFn: async (l: CrmLead) => { const { error } = await crmDb.from("crm_leads").delete().eq("id", l.id); if (error) throw new Error(error.message); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Lead deleted"); },
    onError: (err) => toast.error(errorText(err, "Could not delete")),
  });

  const exportCsv = () => downloadCsv(`leads-${todayIST()}`, filtered.map(({ lead: l, stage }) => ({
    code: l.lead_code, company: l.company_name, contact: l.contact_name, phone: l.contact_phone, email: l.contact_email,
    stage: stage?.label ?? l.stage_key, owner: l.owner_name, source: l.source, city: l.city, state: l.state,
    monthly_value: l.estimated_monthly_value, next_follow_up: l.next_follow_up_at ?? "", last_update: l.last_activity_at ?? "",
  })));

  return (
    <div>
      <PageHeader
        eyebrow="Sales & Marketing"
        title="Prospects"
        description={viewAll ? "Every rep's prospects, from first call to won." : "Your prospects, from first call to won."}
        crumbs={[{ label: "Sales & Marketing" }, { label: "Prospects" }]}
        primaryAction={me.data?.can_edit ? { label: "New prospect", icon: Plus, onClick: () => setCreateOpen(true) } : undefined}
        kpis={
          <>
            <PageStat label="Open prospects" value={open.length} onClick={() => pickTab("pipeline")} active={activeTab === "pipeline"} />
            <PageStat label="Open value / month" value={inr(open.reduce((t, e) => t + Number(e.lead.estimated_monthly_value || 0), 0))} />
            <PageStat label="Need attention" value={count("attention")} tone="warning" onClick={() => pickTab("attention")} active={activeTab === "attention"} />
            <PageStat label="Won this month" value={wonMonth.length} tone="success" sub={inr(wonMonth.reduce((t, e) => t + Number(e.lead.estimated_monthly_value || 0), 0)) + " / month"} />
          </>
        }
      />
      <SalesViewToggle active="prospects" />

      <RegisterCard
        title={viewAll ? "All prospects" : "My prospects"}
        subtitle="Open a prospect to see its next step"
        actions={canExport("sales_marketing") ? <Button variant="outline" onClick={exportCsv}><Download className="mr-1.5 h-4 w-4" /> Export</Button> : undefined}
        tabs={
          <RegisterTabs label="Prospect status" value={activeTab} onChange={(v) => pickTab(v as Tab)} items={[
            { value: "new", label: "New", count: count("new") },
            { value: "pipeline", label: "In progress", count: count("pipeline") },
            { value: "attention", label: "Need attention", count: count("attention") },
            { value: "won", label: "Won", count: count("won") },
            { value: "lost", label: "Lost", count: count("lost") },
            { value: "all", label: "All", count: leads.length },
          ]} />
        }
        filters={
          <div className="flex flex-wrap gap-2">
            {viewAll && (
              <Select value={owner} onValueChange={setOwner}>
                <SelectTrigger className="h-10 w-[190px]" aria-label="Owner"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">All reps</SelectItem>{owners.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <Select value={proposal} onValueChange={(v) => pickProposal(v as ProposalFilter)}>
              <SelectTrigger className="h-10 w-[210px]" aria-label="Proposal"><SelectValue /></SelectTrigger>
              <SelectContent>{PROPOSAL_FILTERS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger className="h-10 w-[170px]" aria-label="Source"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All sources</SelectItem>{LEAD_SOURCES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search client, contact, city…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "prospect" : "prospects"}`}
      >
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">Client</th>
                <th className="px-5 py-3.5 font-medium">Stage</th>
                <th className="px-5 py-3.5 font-medium">Proposal</th>
                <th className="px-5 py-3.5 font-medium">Value / month</th>
                {viewAll && <th className="px-5 py-3.5 font-medium">Owner</th>}
                <th className="px-5 py-3.5 font-medium">Next follow-up</th>
                <th className="px-5 py-3.5 text-right font-medium" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((e) => {
                const l = e.lead;
                const closed = !!e.stage?.is_won || !!e.stage?.is_lost;
                return (
                  <tr key={l.id} className="cursor-pointer hover:bg-secondary/70" onClick={() => navigate({ to: "/admin/sales/prospects/$leadId", params: { leadId: l.id } })}>
                    <td data-label="Client" className="px-5 py-3">
                      <RegisterNameCell name={l.company_name} secondary={[l.lead_code ? `Prospect no. ${l.lead_code}` : null, l.contact_name, l.city].filter(Boolean).join(" · ")} />
                    </td>
                    <td data-label="Stage" className="px-5 py-3">
                      <StageBadge stage={e.stage} fallback={l.stage_key} />
                      {e.stale[0] && <span className="ml-2 inline-block max-w-[10rem] truncate align-bottom text-xs text-amber-700 dark:text-amber-300" title={e.stale[0].label}>{e.stale[0].label}</span>}
                    </td>
                    <td data-label="Proposal" className="px-5 py-3">
                      {(() => {
                        const lq = latestQuote.get(l.id);
                        return lq ? (
                          <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium", QUOTE_TONE[lq.status])}>
                            <span className="tabular-nums">v{lq.version}</span> · {QUOTE_LABEL[lq.status]}
                          </span>
                        ) : <span className="text-xs text-muted-foreground">Not made yet</span>;
                      })()}
                    </td>
                    <td data-label="Value / month" className="px-5 py-3 tabular-nums">{inr(l.estimated_monthly_value)}</td>
                    {viewAll && <td data-label="Owner" className="px-5 py-3">{l.owner_name || "—"}</td>}
                    <td data-label="Next follow-up" className={cn("px-5 py-3 text-xs", e.stale.some((s) => s.kind === "follow_up_overdue") && "text-destructive")}>
                      {closed ? "—" : fmtDate(l.next_follow_up_at, true)}
                    </td>
                    <td data-label="Actions" data-col="actions" className="px-5 py-3 text-right" onClick={(ev) => ev.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {!closed && me.data?.can_edit && (
                          <Button size="sm" variant="outline" className="h-8 rounded-full" onClick={() => setLogFor(l)}><PhoneCall className="mr-1 h-3.5 w-3.5" /> Log call</Button>
                        )}
                        <RowActionsMenu actions={[
                          { label: "Open", icon: ExternalLink, onClick: () => navigate({ to: "/admin/sales/prospects/$leadId", params: { leadId: l.id } }) },
                          { label: "Alert the rep", icon: BellRing, hidden: !viewAll || closed || !l.owner_id || l.owner_id === me.data?.candidate_id, onClick: () => alert.mutate(e) },
                          { label: "Delete", icon: Trash2, destructive: true, hidden: !me.data?.can_delete || !!e.stage?.is_won,
                            onClick: async () => { if (await confirmAction({ title: `Delete ${l.company_name}?`, description: "This cannot be undone.", confirmText: "Delete", destructive: true })) del.mutate(l); } },
                        ]} />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!leadsQ.isLoading && filtered.length === 0 && (
                <tr><td colSpan={7} className="px-5 py-10 text-center text-muted-foreground">No prospects here.{me.data?.can_edit ? " Add one with “New prospect”." : ""}</td></tr>
              )}
              {leadsQ.isLoading && <tr><td colSpan={7} className="px-5 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {leadsQ.error && <tr><td colSpan={7} className="px-5 py-10 text-center text-destructive">{(leadsQ.error as Error).message}</td></tr>}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} label="prospects" />
      </RegisterCard>

      {createOpen && <NewLeadDialog viewAll={viewAll} meId={me.data?.candidate_id ?? null} onClose={() => setCreateOpen(false)} onCreated={(id) => navigate({ to: "/admin/sales/prospects/$leadId", params: { leadId: id } })} />}
      {logFor && <LogActivityDialog lead={logFor} open onOpenChange={(o) => !o && setLogFor(null)} />}
    </div>
  );
}

type Req = { designation_id: string; quantity: string; shift_hours: string; site_name: string; notes: string };
const blankReq = (): Req => ({ designation_id: "", quantity: "1", shift_hours: "8", site_name: "", notes: "" });

function NewLeadDialog({ viewAll, meId, onClose, onCreated }: { viewAll: boolean; meId: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const des = useQuery({ queryKey: QK.designations, queryFn: fetchDesignations, enabled: session, staleTime: 10 * 60_000 });
  const [f, setF] = useState({ company_name: "", contact_name: "", contact_phone: "", contact_email: "", city: "", state: "", address: "", source: "", notes: "" });
  // meId may arrive after the form opens (New client link): until someone is picked, the owner is the person adding it.
  const [picked, setOwnerId] = useState<string | null>(null);
  const ownerId = picked ?? meId;
  const [reqs, setReqs] = useState<Req[]>([blankReq()]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const updReq = (i: number, p: Partial<Req>) => setReqs(reqs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const create = useMutation({
    mutationFn: () => crmRpc<string>("crm_create_lead", {
      _lead: { ...f, owner_id: ownerId ?? "" },
      _requirements: reqs.filter((r) => r.designation_id).map((r) => ({ ...r, quantity: Number(r.quantity) || 1, shift_hours: Number(r.shift_hours) || 8 })),
    }),
    onSuccess: (id) => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Prospect added — leadership has been told"); onClose(); onCreated(String(id)); },
  });
  const form = useFormErrors({ company_name: f.company_name.trim().length < 2 && "Enter the client or company name" });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>New prospect</DialogTitle><DialogDescription>Who is the client, and what do they need?</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Client / company name" required className="sm:col-span-2" error={form.errors.company_name}><Input value={f.company_name} onChange={set("company_name")} autoFocus /></FormField>
          <FormField label="Contact person"><Input value={f.contact_name} onChange={set("contact_name")} /></FormField>
          <FormField label="Phone"><Input inputMode="tel" value={f.contact_phone} onChange={set("contact_phone")} /></FormField>
          <FormField label="Email" className="sm:col-span-2"><Input type="email" value={f.contact_email} onChange={set("contact_email")} /></FormField>
          <FormField label="Address" className="sm:col-span-2"><Input value={f.address} onChange={set("address")} /></FormField>
          <FormField label="City"><Input value={f.city} onChange={set("city")} /></FormField>
          <FormField label="State"><StateSelect value={f.state} onChange={(state) => setF({ ...f, state })} /></FormField>
          <FormField label="Where did it come from?">
            <Select value={f.source || undefined} onValueChange={(v) => setF({ ...f, source: v })}>
              <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>{LEAD_SOURCES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Owner"><OwnerSelect value={ownerId} onChange={setOwnerId} disabled={!viewAll} /></FormField>
        </div>
        <div className="space-y-2">
          <div className="text-sm font-semibold">What they need</div>
          {reqs.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-border p-2 sm:grid-cols-[1.4fr_1fr_70px_90px]">
              <Select value={r.designation_id || undefined} onValueChange={(v) => updReq(i, { designation_id: v })}>
                <SelectTrigger className="col-span-2 sm:col-span-1" aria-label="Designation"><SelectValue placeholder="Designation" /></SelectTrigger>
                <SelectContent className="max-h-72">{(des.data ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
              </Select>
              <Input aria-label="Site" placeholder="Site" value={r.site_name} onChange={(e) => updReq(i, { site_name: e.target.value })} />
              <Input aria-label="People" inputMode="numeric" value={r.quantity} onChange={(e) => updReq(i, { quantity: e.target.value.replace(/\D/g, "") })} />
              <Select value={r.shift_hours} onValueChange={(v) => updReq(i, { shift_hours: v })}>
                <SelectTrigger aria-label="Shift"><SelectValue /></SelectTrigger>
                <SelectContent><DutyHoursSelectItems current={r.shift_hours} unit=" h" /></SelectContent>
              </Select>
              <Input className="col-span-2 sm:col-span-4" aria-label="Special asks" placeholder="Special asks (optional)" value={r.notes} onChange={(e) => updReq(i, { notes: e.target.value })} />
            </div>
          ))}
          <Button variant="outline" size="sm" data-no-confirm="true" onClick={() => setReqs([...reqs, { ...blankReq(), site_name: reqs.at(-1)?.site_name ?? "" }])}><Plus className="mr-1 h-4 w-4" /> Add designation</Button>
        </div>
        <FormFooter
          onCancel={onClose}
          onSubmit={() => form.check() && create.mutate()}
          submitLabel="Add prospect"
          confirms={form.valid}
          saving={create.isPending}
          error={create.error && errorText(create.error, "Could not add the prospect")}
        />
      </DialogContent>
    </Dialog>
  );
}
