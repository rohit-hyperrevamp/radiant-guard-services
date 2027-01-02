import { StateSelect } from "@/components/StateSelect";
import { FormField } from "@/components/FormField";
import { DutyHoursSelectItems } from "@/components/DutyHoursSelectItems";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractCopySection } from "@/components/ContractCopySection";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BellRing, Building2, CheckCircle2, ClipboardList, Download, FileText, Hourglass, IndianRupee, PhoneCall, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/PageHeader";
import { RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { contractMonthlyBilling } from "@/lib/contract-rate-display";
import {
  crmDb, crmRpc, fetchActivities, fetchDealState, fetchDesignations, fetchLead, fetchQuoteLines, fetchQuotes, fetchRequirements,
  fmtDate, inr, LEAD_SOURCES, QK, QUOTE_LABEL, QUOTE_TONE, type CrmLead, type CrmQuote, type DealDraft,
} from "@/lib/crm";
import { currentQuote, journeyAt, nextStep, type NextStep } from "@/lib/crm-insights";
import { proposalPdf } from "@/lib/proposal-pdf";
import { saveFile } from "@/lib/save-file";
import { ContractRatesDialog } from "@/components/sales/ContractRatesDialog";
import { DealSteps } from "@/components/sales/DealSteps";
import { SendProposalDialog } from "@/components/sales/SendProposalDialog";
import { AlertBanner, LogActivityDialog, LostDialog, OwnerSelect, ReviewLeadDialog, StageBadge, useCrmMe, useMyOpenAlerts, useStages } from "@/components/sales/sales-ui";
import {
  ClientAnswerDialog, ContractDraftDialog, DealClientSetupDialog, DecideDialog, proposalDoc, SubmitDialog,
} from "@/components/sales/DealDialogs";
import { SiteReadyChecklist } from "@/components/sales/SiteReadyChecklist";
import { cn } from "@/lib/utils";
import { errorMessage, errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/sales/prospects/$leadId")({
  head: () => ({
    meta: [
      { title: "Deal — Radiant Sales" },
      { name: "description", content: "One deal from first call to an approved contract: next step, proposal, contract draft and timeline." },
      { property: "og:title", content: "Deal — Radiant Sales" },
      { property: "og:description", content: "One deal from first call to an approved contract." },
    ],
  }),
  // ?approve=1 (leadership's approval notice) opens the full deal overview with Approve / Send back.
  // ?next=1 (a prospect just added) opens its next step once.
  validateSearch: (s: Record<string, unknown>): { approve?: number; next?: number } => ({ ...(s.approve ? { approve: 1 } : {}), ...(s.next ? { next: 1 } : {}) }),
  component: DealPage,
});

type Open = null | "review" | "log" | "proposal" | "send" | "answer" | "draft" | "submit" | "decide" | "lost";

function DealPage() {
  const { leadId } = Route.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const me = useCrmMe();
  const stages = useStages();
  const leadQ = useQuery({ queryKey: QK.lead(leadId), queryFn: () => fetchLead(leadId), enabled: session });
  const quotesQ = useQuery({ queryKey: QK.leadQuotes(leadId), queryFn: () => fetchQuotes(leadId), enabled: session });
  const reqQ = useQuery({ queryKey: QK.requirements(leadId), queryFn: () => fetchRequirements(leadId), enabled: session });
  // The rate card is filled in Client Contracts (another page): re-read whenever the lead is opened or focused.
  const dealQ = useQuery({ queryKey: QK.deal(leadId), queryFn: () => fetchDealState(leadId), enabled: session, staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: true });
  const [open, setOpen] = useState<Open>(null);
  const [setupUnit, setSetupUnit] = useState<string | null>(null);
  const search = Route.useSearch();

  const lead = leadQ.data;
  const stage = lead ? stages.byKey.get(lead.stage_key) : undefined;
  const quotes = quotesQ.data ?? [];
  const cur = currentQuote(quotes);
  const curLinesQ = useQuery({ queryKey: QK.quoteLines(cur?.id ?? "none"), queryFn: () => fetchQuoteLines(cur!.id), enabled: !!cur });
  const drafts = dealQ.data?.drafts ?? [];
  const approval = dealQ.data?.approval ?? null;
  const accepted = !!lead?.accepted_at;
  const mine = drafts.filter((d) => d.approval_status === "pending" && d.quote_id === cur?.id);
  const clientMade = mine.length > 0;
  const step = nextStep({ stage, accepted, quotes, drafts, approval });
  const closed = !!stage?.is_won || !!stage?.is_lost;
  const pending = approval?.status === "pending";
  // Arriving from the approval notice: open the decision overview once, if this person decides the deal.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !dealQ.data || !lead) return;
    if (search.approve && step.action === "decide" && approval) { autoOpened.current = true; setOpen("decide"); }
    else if (search.next && step.action === "review") { autoOpened.current = true; setOpen("review"); }
  }, [search.approve, search.next, step.action, approval, dealQ.data, lead]);

  const repName = lead?.owner_name || me.data?.full_name || "";

  const reopen = useMutation({
    mutationFn: () => crmRpc("crm_set_stage", { _lead: leadId, _stage: "contacted", _reason: "" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Reopened"); },
    onError: (e) => toast.error(errorText(e, "Could not reopen")),
  });
  const remind = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("pending_nudge" as never, { _kind: "approval", _id: approval!.id } as never);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => toast.success("Reminder sent to leadership"),
    onError: (e) => toast.error(errorText(e, "Could not remind")),
  });
  // Rate card needed → one task to the contracts team with the draft's link; asked once while it is open.
  const needsRates = step.title === "Rate card needed";
  const askedQ = useQuery({
    queryKey: ["crm", "rate-card-ask", leadId],
    queryFn: () => crmRpc<RateCardAsk | null>("crm_rate_card_ask_state", { _lead: leadId }),
    enabled: session && needsRates,
  });
  const askRates = useMutation({
    mutationFn: () => crmRpc<RateCardAsk>("crm_ask_rate_card", { _lead: leadId }),
    onSuccess: (r) => { qc.setQueryData(["crm", "rate-card-ask", leadId], r); toast.success(`Asked ${r.people.join(", ")}`); },
    onError: (e) => toast.error(errorText(e, "Could not ask the contracts team")),
  });
  const del = useMutation({
    mutationFn: async () => {
      const { error } = await crmDb.from("crm_leads").delete().eq("id", leadId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Prospect deleted"); navigate({ to: "/admin/sales/prospects", search: {} }); },
    onError: (e) => toast.error(errorText(e, "Could not delete")),
  });

  if (leadQ.isLoading || !session) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  if (leadQ.error) return <p className="p-6 text-sm text-destructive">{(leadQ.error as Error).message}</p>;
  if (!lead) return (
    <div className="p-6">
      <p className="text-sm text-muted-foreground">This prospect is not there, or it belongs to another rep.</p>
      <Link to="/admin/sales/prospects" search={{}} className="text-sm text-primary">Back to leads</Link>
    </div>
  );

  // Last detail saved: open the next step at once (rates, sending, or leadership), unless another site is still open.
  const detailsDone = (unitId: string) => {
    if (closed || pending) return;
    if (open === "proposal") return;
    if (!mine.length || !mine.every((d) => d.unit_id === unitId || !d.setup_missing?.length)) return;
    const rated = mine.every((d) => d.lines.length > 0 && d.lines.every((l) => l.has_rate_card));
    if (cur?.status === "draft") setOpen(rated ? "send" : "proposal");
    else if (cur?.status === "signed" && rated) setOpen("submit");
  };

  const runStep = () => {
    if (needsRates) return setOpen("proposal");
    switch (step.action) {
      case "review": return setOpen("review");
      case "proposal": return setOpen("proposal");
      case "send": return setOpen("send");
      case "response": return setOpen("answer");
      case "draft": return setOpen(clientMade || !cur || cur.status === "draft" ? "draft" : "answer");
      case "finish": return setSetupUnit(drafts.find((d) => (d.setup_missing?.length ?? 0) > 0 && (d.quote_id === cur?.id || d.status === "active"))?.unit_id ?? null);
      case "submit": return setOpen("submit");
      case "decide": return setOpen("decide");
      case "wait": return remind.mutate();
      case "reopen": return reopen.mutate();
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow={lead.lead_code}
        title={lead.company_name}
        description={[stage?.label, stage?.key === "new" && (accepted ? "Interested" : "Interest not asked yet"), lead.owner_name && `Owner: ${lead.owner_name}`, [lead.city, lead.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
        crumbs={[{ label: "Sales & Marketing" }, { label: "Prospects", to: "/admin/sales/prospects" }, { label: lead.lead_code }]}
        actions={<Button variant="outline" asChild><Link to="/admin/sales/prospects" search={{}}><ArrowLeft className="mr-1.5 h-4 w-4" /> Back</Link></Button>}
      />

      <AlertBanner leadId={leadId} />

      <NextStepCard
        step={step}
        busy={reopen.isPending || remind.isPending}
        asked={needsRates ? askedQ.data ?? null : null}
        onRun={runStep}
        approvalWaitingOn={pending ? approval?.waiting_on ?? [] : null}
        canRemind={pending && !!approval?.requested_by_me}
        extra={
          <div className="flex flex-wrap items-center gap-2">
            {!closed && (
              <Button variant="outline" size="sm" onClick={() => setOpen("log")}><PhoneCall className="mr-1.5 h-4 w-4" /> Log a call</Button>
            )}
            {!closed && !pending && accepted && clientMade && step.action !== "proposal" && !needsRates && (curLinesQ.data?.length ?? 0) > 0 && (
              <Button variant="outline" size="sm" onClick={() => setOpen("proposal")}><IndianRupee className="mr-1.5 h-4 w-4" /> Change contract or rates</Button>
            )}
            {!closed && !pending && clientMade && (
              <Button variant="outline" size="sm" onClick={() => setOpen("draft")}><Building2 className="mr-1.5 h-4 w-4" /> Change client</Button>
            )}
            {needsRates && (
              <Button variant="outline" size="sm" disabled={askRates.isPending || askedQ.isLoading || !!askedQ.data} onClick={() => askRates.mutate()}>{askedQ.data ? "Contracts team asked" : "Ask the contracts team"}</Button>
            )}
            {needsRates && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/admin/contracts/client-contracts" search={{ tab: "prospect", unit: drafts.find((d) => d.approval_status === "pending")?.unit_id ?? undefined }}><FileText className="mr-1.5 h-4 w-4" /> Open Client Contracts</Link>
              </Button>
            )}
            <RowActionsMenu actions={[
              { label: "Mark as lost", icon: RotateCcw, onClick: () => setOpen("lost"), hidden: closed || pending },
              { label: "Delete prospect", icon: Trash2, destructive: true, hidden: !me.data?.can_delete || !!stage?.is_won,
                onClick: async () => { if (await confirmAction({ title: `Delete ${lead.company_name}?`, description: "This cannot be undone.", confirmText: "Delete", destructive: true })) del.mutate(); } },
            ]} />
          </div>
        }
      />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          {stage?.is_won && <SiteReadyChecklist leadId={leadId} />}
          <ProposalCard lead={lead} quotes={quotes} repName={repName} />
          {drafts.length > 0 && <DraftCard drafts={drafts} cur={cur} curLines={curLinesQ.data ?? []} onFill={stage?.is_lost ? undefined : accepted && !pending && cur?.status === "draft" && mine.length ? () => setOpen("proposal") : setSetupUnit} />}
          <DetailsCard lead={lead} canAssign={!!me.data?.view_all} locked={!!stage?.is_won} />
          {reqQ.data?.length ? <RequirementsCard leadId={leadId} locked={closed} /> : null}
        </div>
        <TimelineCard leadId={leadId} />
      </div>

      <LogActivityDialog lead={lead} open={open === "log"} onOpenChange={(o) => setOpen(o ? "log" : null)} />
      <LostDialog lead={lead} open={open === "lost"} onOpenChange={(o) => setOpen(o ? "lost" : null)} />
      {open === "proposal" && clientMade && curLinesQ.data && reqQ.data && (
        <ContractRatesDialog lead={lead} quote={cur} quoteLines={curLinesQ.data} needs={reqQ.data} drafts={mine} onFullForm={setSetupUnit}
          onClose={() => setOpen(null)} onSaved={(same) => setOpen(!same ? "send" : cur?.status === "signed" && mine.every((d) => !d.setup_missing?.length) ? "submit" : null)} />
      )}
      {open === "send" && cur && <SendProposalDialog lead={lead} quote={cur} drafts={mine} repName={repName} onClose={() => setOpen(null)} />}
      {open === "answer" && cur && <ClientAnswerDialog quote={cur} lead={lead} clientMade={clientMade} onClose={() => setOpen(null)} onOwnSetup={() => setOpen("draft")} onFill={setSetupUnit} />}
      {open === "review" && <ReviewLeadDialog lead={lead} onClose={() => setOpen(null)} onAccepted={() => setOpen(clientMade ? "proposal" : "draft")} />}
      {open === "draft" && (!cur || curLinesQ.data) && reqQ.data && (
        <ContractDraftDialog
          lead={lead} quote={cur} lines={curLinesQ.data?.length ? curLinesQ.data : reqQ.data.map((r) => ({ ...r, billing_rate: 0 }))} onClose={() => setOpen(null)}
          onSaved={() => setOpen(!accepted ? "review" : cur && cur.status !== "draft" ? null : "proposal")}
          previous={drafts.filter((d) => d.approval_status === "pending")}
        />
      )}
      {open === "submit" && <SubmitDialog lead={lead} onClose={() => setOpen(null)} />}
      {setupUnit && <DealClientSetupDialog key={setupUnit} unitId={setupUnit} onClose={() => setSetupUnit(null)} onComplete={() => detailsDone(setupUnit)} />}
      {open === "decide" && approval && <DecideDialog requestId={approval.id} company={lead.company_name} onClose={() => setOpen(null)} />}
    </div>
  );
}

const STEP_BUTTON: Record<NextStep["action"], string> = {
  review: "Write the answer", proposal: "Contract and rates", send: "Send to client", response: "Client's answer", draft: "Add the client", finish: "Fill client details",
  submit: "Send to leadership", decide: "Approve or send back", wait: "Remind leadership", reopen: "Reopen", none: "",
};

type RateCardAsk = { asked_at: string; people: string[]; already?: boolean };

function NextStepCard({ step, busy, onRun, extra, approvalWaitingOn, canRemind, asked }: {
  asked?: RateCardAsk | null;
  step: NextStep; busy: boolean; onRun: () => void; extra: React.ReactNode; approvalWaitingOn: string[] | null; canRemind: boolean;
}) {
  const Icon = step.tone === "done" ? CheckCircle2 : step.tone === "wait" ? Hourglass : step.tone === "bad" ? RotateCcw : BellRing;
  const label = step.title === "Rate card needed" ? "Add the rates" : STEP_BUTTON[step.action];
  const at = journeyAt(step);
  const showButton = step.action !== "none" && (step.action !== "wait" || canRemind);
  return (
    <section data-panel className={cn("rounded-3xl border p-4 sm:p-5",
      step.tone === "act" ? "border-primary/40 bg-primary/5" : step.tone === "done" ? "border-emerald-500/40 bg-emerald-500/5" : step.tone === "bad" ? "border-destructive/30 bg-destructive/5" : "border-amber-500/40 bg-amber-500/5")}>
      {at != null ? <div className="mb-4 border-b border-border/60 pb-4"><DealSteps at={at} /></div> : null}
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-card"><Icon className="h-5 w-5 text-primary" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-foreground">{step.title}</h2>
          <p className="text-sm text-muted-foreground">{step.hint}</p>
          {asked && <p className="text-xs text-muted-foreground">Asked {asked.people.join(", ")} on {fmtDate(asked.asked_at)}. You can ask again if they close the task.</p>}
          {approvalWaitingOn && approvalWaitingOn.length > 0 && <p className="text-xs text-muted-foreground">Waiting on: {approvalWaitingOn.join(", ")}</p>}
        </div>
        {showButton && <Button size="lg" className="w-full sm:w-auto" disabled={busy} onClick={onRun}>{label}</Button>}
      </div>
      <div className="mt-3 border-t border-border/60 pt-3">{extra}</div>
    </section>
  );
}

function ProposalCard({ lead, quotes, repName }: { lead: CrmLead; quotes: CrmQuote[]; repName: string }) {
  const download = async (q: CrmQuote) => {
    try { await saveFile(await proposalPdf(proposalDoc(lead, q, await fetchQuoteLines(q.id), repName)), `Proposal ${q.quote_no} v${q.version}.pdf`); }
    catch (e) { toast.error(errorText(e, "Could not make the PDF")); }
  };
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">Proposal</h2>
      {quotes.length === 0 ? <p className="text-sm text-muted-foreground">No proposal yet.</p> : (
        <ul className="divide-y divide-border">
          {quotes.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="font-medium">Version {q.version}</span>
              <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", QUOTE_TONE[q.status])}>{QUOTE_LABEL[q.status]}</span>
              <span className="tabular-nums">{inr(q.total_monthly)} / month</span>
              <span className="text-xs text-muted-foreground">
                {q.sent_at ? `Sent ${fmtDate(q.sent_at)}${q.sent_to ? ` to ${q.sent_to}` : ""}` : `Made ${fmtDate(q.created_at)}`}
                {q.client_response_note ? ` · “${q.client_response_note}”` : ""}
              </span>
              {q.sent_files?.length ? <Button asChild size="sm" variant="ghost" className="ml-auto"><Link to="/admin/proposal/$quoteId" params={{ quoteId: q.id }}><FileText className="mr-1 h-4 w-4" /> What was sent</Link></Button> : null}
              {q.total_monthly > 0 ? <Button size="sm" variant="ghost" className={q.sent_files?.length ? "" : "ml-auto"} onClick={() => void download(q)}><Download className="mr-1 h-4 w-4" /> PDF</Button> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Contract drafts with each line's saved rate card totalled by the contract helper. */
function DraftCard({ drafts, cur, curLines, onFill }: { drafts: DealDraft[]; cur: CrmQuote | null; curLines: { designation_label: string; site_name: string; billing_rate: number }[]; onFill?: (unitId: string) => void }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">Contract</h2>
      <div className="space-y-3">
        {drafts.map((d) => {
          const live = d.record_type === "client" && d.status === "active";
          return (
            <div key={d.contract_id} className="rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{d.contract_code || d.prospect_code}</span>
                <span className="font-medium">{d.unit_name}</span>
                <span className="text-xs text-muted-foreground">{d.unit_code} · {d.customer_name}</span>
                <span className={cn("ml-auto rounded-full px-2 py-0.5 text-xs font-medium", live ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : d.approval_status === "pending" ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-muted text-muted-foreground")}>
                  {live ? "Live" : d.approval_status === "pending" ? (d.quote_id === cur?.id ? "Draft" : "Old draft — build again") : d.approval_status}
                </span>
              </div>
              <ul className="mt-2 space-y-1">
                {d.lines.map((l) => {
                  const billing = l.has_rate_card ? contractMonthlyBilling({ components: l.components, benefits: l.benefits, employerContributions: l.employer_contributions, roundOffFinal: l.round_off_final, roundOffTotals: l.round_off_totals }) : null;
                  const quoted = curLines.find((q) => q.designation_label === l.designation && q.site_name.trim().toLowerCase() === d.site_name.trim().toLowerCase())?.billing_rate;
                  const differs = billing != null && quoted != null && Math.abs(billing - Number(quoted)) >= 0.01;
                  return (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-2 text-xs">
                      <span>{l.quantity} × {l.designation} · {l.shift_hours} h</span>
                      {billing != null
                        ? <span className={cn("tabular-nums", differs ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>rate card {inr(billing)} / person{differs ? ` (proposal ${inr(Number(quoted))})` : ""}</span>
                        : <span className="font-medium text-destructive">Rate card missing</span>}
                    </li>
                  );
                })}
              </ul>
              {d.unit_id && (live ? (d.setup_missing?.length ?? 0) > 0 : d.approval_status === "pending" && d.quote_id === cur?.id && d.unit_status !== "active") ? (
                <ClientSetupChecklist missing={d.setup_missing ?? []} onFill={onFill ? () => onFill(d.unit_id!) : undefined} />
              ) : null}
              {live || d.quote_id === cur?.id ? (
                <div className="mt-3 border-t border-border pt-3">
                  <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Signed agreement (sent by us, signed by the client)</div>
                  <ContractCopySection contractId={d.contract_id} kind="agreement" />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** New client site of a draft: what the client form still needs before the deal can go to leadership. */
function ClientSetupChecklist({ missing, onFill }: { missing: string[]; onFill?: () => void }) {
  const done = missing.length === 0;
  return (
    <div className={cn("mt-3 rounded-xl border p-3", done ? "border-emerald-500/30 bg-emerald-500/5" : "border-amber-500/40 bg-amber-500/5")}>
      <div className="flex flex-wrap items-center gap-2">
        {done ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <ClipboardList className="h-4 w-4 text-amber-600" />}
        <span className="text-xs font-semibold">{done ? "Client details complete" : `Client details — ${missing.length} still to fill in`}</span>
        {onFill ? (
          <Button size="sm" variant={done ? "outline" : "default"} className="ml-auto h-8" onClick={onFill}>
            {done ? "Review client details" : "Fill client details"}
          </Button>
        ) : null}
      </div>
      {!done ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {missing.map((m) => <span key={m} className="rounded-full border border-amber-500/40 bg-card px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">{m}</span>)}
        </div>
      ) : null}
    </div>
  );
}

function DetailsCard({ lead, canAssign, locked }: { lead: CrmLead; canAssign: boolean; locked: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = useState(lead);
  useEffect(() => setF(lead), [lead]);
  const set = (k: keyof CrmLead) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => crmRpc("crm_update_lead", {
      _lead: lead.id,
      _patch: {
        company_name: f.company_name, contact_name: f.contact_name, contact_title: f.contact_title, contact_phone: f.contact_phone,
        contact_email: f.contact_email, source: f.source, industry: f.industry, address: f.address, city: f.city, state: f.state,
        pincode: f.pincode, gstin: f.gstin, notes: f.notes, expected_close_date: f.expected_close_date ?? "",
        ...(canAssign && f.owner_id !== lead.owner_id ? { owner_id: f.owner_id } : {}),
      },
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Saved"); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const dirty = JSON.stringify(f) !== JSON.stringify(lead);
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">Client details</h2>
      <fieldset disabled={locked} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Company" required className="sm:col-span-2" error={f.company_name.trim().length < 2 && "Enter the company name"}><Input value={f.company_name} onChange={set("company_name")} /></FormField>
        <FormField label="Contact person"><Input value={f.contact_name} onChange={set("contact_name")} /></FormField>
        <FormField label="Their designation"><Input value={f.contact_title} onChange={set("contact_title")} /></FormField>
        <FormField label="Phone"><Input inputMode="tel" value={f.contact_phone} onChange={set("contact_phone")} /></FormField>
        <FormField label="Email"><Input type="email" value={f.contact_email} onChange={set("contact_email")} /></FormField>
        <FormField label="Address" className="sm:col-span-2"><Input value={f.address} onChange={set("address")} /></FormField>
        <FormField label="City"><Input value={f.city} onChange={set("city")} /></FormField>
        <FormField label="State"><StateSelect value={f.state ?? ""} onChange={(state) => setF({ ...f, state })} disabled={locked} /></FormField>
        <FormField label="Pincode"><Input inputMode="numeric" value={f.pincode} onChange={set("pincode")} /></FormField>
        <FormField label="GSTIN"><Input value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></FormField>
        <FormField label="Source">
          <Select value={f.source || undefined} onValueChange={(v) => setF({ ...f, source: v })}>
            <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
            <SelectContent>{LEAD_SOURCES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label="Industry"><Input value={f.industry} onChange={set("industry")} /></FormField>
        <FormField label="Expected closing"><Input type="date" value={f.expected_close_date ?? ""} onChange={(e) => setF({ ...f, expected_close_date: e.target.value || null })} /></FormField>
        <FormField label="Owner"><OwnerSelect value={f.owner_id} onChange={(id) => setF({ ...f, owner_id: id })} disabled={!canAssign} /></FormField>
        <FormField label="Notes / special asks" className="sm:col-span-2"><Textarea rows={3} value={f.notes} onChange={set("notes")} /></FormField>
      </fieldset>
      {!locked && (
        <div className="mt-3 flex justify-end">
          <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending || f.company_name.trim().length < 2}>{save.isPending ? "Saving…" : "Save details"}</Button>
        </div>
      )}
    </section>
  );
}

type ReqRow = { key: number; designation_id: string; quantity: string; shift_hours: string; site_name: string; notes: string };
let reqKey = 1;

function RequirementsCard({ leadId, locked }: { leadId: string; locked: boolean }) {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const reqQ = useQuery({ queryKey: QK.requirements(leadId), queryFn: () => fetchRequirements(leadId), enabled: session });
  const desQ = useQuery({ queryKey: QK.designations, queryFn: fetchDesignations, enabled: session, staleTime: 10 * 60_000 });
  const [rows, setRows] = useState<ReqRow[] | null>(null);
  const saved = useMemo(() => (reqQ.data ?? []).map((r) => ({ key: reqKey++, designation_id: r.designation_id ?? "", quantity: String(r.quantity), shift_hours: String(r.shift_hours), site_name: r.site_name, notes: r.notes })), [reqQ.data]);
  const list = rows ?? saved;
  const upd = (k: number, p: Partial<ReqRow>) => setRows(list.map((r) => (r.key === k ? { ...r, ...p } : r)));
  const save = useMutation({
    mutationFn: () => crmRpc("crm_save_requirements", { _lead: leadId, _rows: list.filter((r) => r.designation_id).map((r) => ({ ...r, quantity: Number(r.quantity) || 1, shift_hours: Number(r.shift_hours) || 8 })) }),
    onSuccess: () => { setRows(null); qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Requirement saved"); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="mb-1 text-sm font-semibold">What the client needs</h2>
      <p className="mb-3 text-xs text-muted-foreground">Designations, people and shift per site. The proposal starts from these lines.</p>
      <div className="space-y-2">
        {list.map((r) => (
          <div key={r.key} className="grid grid-cols-2 gap-2 rounded-xl border border-border p-2 sm:grid-cols-[1.4fr_1fr_70px_90px_auto]">
            <Select disabled={locked} value={r.designation_id || undefined} onValueChange={(v) => upd(r.key, { designation_id: v })}>
              <SelectTrigger className="col-span-2 sm:col-span-1" aria-label="Designation"><SelectValue placeholder="Designation" /></SelectTrigger>
              <SelectContent className="max-h-72">{(desQ.data ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
            </Select>
            <Input disabled={locked} aria-label="Site" placeholder="Site" value={r.site_name} onChange={(e) => upd(r.key, { site_name: e.target.value })} />
            <Input disabled={locked} aria-label="People" inputMode="numeric" value={r.quantity} onChange={(e) => upd(r.key, { quantity: e.target.value.replace(/\D/g, "") })} />
            <Select disabled={locked} value={r.shift_hours} onValueChange={(v) => upd(r.key, { shift_hours: v })}>
              <SelectTrigger aria-label="Shift"><SelectValue /></SelectTrigger>
              <SelectContent><DutyHoursSelectItems current={r.shift_hours} unit=" h" /></SelectContent>
            </Select>
            {!locked && <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => setRows(list.filter((x) => x.key !== r.key))}><Trash2 className="h-4 w-4" /></Button>}
            <Input disabled={locked} className="col-span-2 sm:col-span-5" placeholder="Special asks (optional)" value={r.notes} onChange={(e) => upd(r.key, { notes: e.target.value })} />
          </div>
        ))}
        {list.length === 0 && <p className="text-sm text-muted-foreground">Nothing written down yet.</p>}
      </div>
      {!locked && (
        <div className="mt-3 flex flex-wrap justify-between gap-2">
          <Button variant="outline" size="sm" data-no-confirm="true" onClick={() => setRows([...list, { key: reqKey++, designation_id: "", quantity: "1", shift_hours: "8", site_name: list.at(-1)?.site_name ?? "", notes: "" }])}><Plus className="mr-1 h-4 w-4" /> Add designation</Button>
          {rows && <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>Save requirement</Button>}
        </div>
      )}
    </section>
  );
}

const KIND_LABEL: Record<string, string> = {
  call: "Call", meeting: "Meeting", site_visit: "Site visit", whatsapp: "WhatsApp", email: "Email", note: "Note",
  stage_change: "Stage", proposal: "Proposal", contract: "Contract", approval: "Approval",
};

function TimelineCard({ leadId }: { leadId: string }) {
  const session = useHasSupabaseSession();
  const q = useQuery({ queryKey: QK.activities(leadId), queryFn: () => fetchActivities(leadId), enabled: session });
  const { all: alerts } = useMyOpenAlerts(leadId);
  const items = useMemo(() => [
    ...(q.data ?? []).map((a) => ({ id: a.id, at: a.created_at, kind: KIND_LABEL[a.activity_type] ?? a.activity_type, title: a.subject, text: a.details, who: a.created_by_name, next: a.next_follow_up_at, alert: false })),
    ...alerts.map((a) => ({ id: a.id, at: a.created_at, kind: "Alert", title: a.message || "Alert from leadership", text: a.acknowledged_at ? `Acknowledged ${fmtDate(a.acknowledged_at, true)}${a.ack_note ? ` — ${a.ack_note}` : ""}` : "Not acknowledged yet", who: "", next: null, alert: true })),
  ].sort((a, b) => b.at.localeCompare(a.at)), [q.data, alerts]);
  return (
    <section className="min-w-0 rounded-2xl border border-border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">Timeline</h2>
      <ol className="space-y-3 border-l border-border pl-4">
        {items.map((a) => (
          <li key={a.id} className="relative">
            <span className={cn("absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full", a.alert ? "bg-amber-500" : "bg-primary")} />
            <div className="text-xs text-muted-foreground">{a.kind} · {fmtDate(a.at, true)}{a.who ? ` · ${a.who}` : ""}</div>
            <div className="text-sm font-medium">{a.title}</div>
            {a.text && <div className="whitespace-pre-wrap text-sm text-muted-foreground">{a.text}</div>}
            {a.next && <div className="text-xs text-primary">Next: {fmtDate(a.next, true)}</div>}
          </li>
        ))}
        {items.length === 0 && <li className="text-sm text-muted-foreground">Nothing yet.</li>}
      </ol>
    </section>
  );
}
