import { FormField } from "@/components/FormField";
import { celebrateApproval } from "@/components/celebration/ApprovalCelebration";
import { DutyHoursSelectItems } from "@/components/DutyHoursSelectItems";
// Deal-page dialogs. Each one is a single step of the deal with one obvious button; every save is
// one crm_* database call so nothing is left half done.
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, Download, Handshake, Mail, MessageCircle, Plus, Send, Trash2, Warehouse, X, XCircle } from "lucide-react";
import { GuidedForm, useGuidedFormCloseGuard, type GuidedFormStep } from "@/components/GuidedForm";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Picker } from "@/components/OrgUnitChain";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import {
  crmRpc, fetchDesignations, fetchQuoteLines, fmtDate, inr, QK, structureRates, templateStructure,
  type CrmLead, type CrmQuote, type CrmQuoteLine, type DealDraft, type CrmRequirement, type RateStructure, type RateTemplate,
} from "@/lib/crm";
import { printProposal, proposalMailto, proposalTotal, proposalWhatsApp, type ProposalDoc } from "@/lib/crm-proposal";

import { cn } from "@/lib/utils";
import { ResourceFormDialog } from "@/components/contracts/ResourceFormDialog";
import { contractResourceToRow, mapContractResourceRow, settleSalaryLines, type ContractResource } from "@/lib/contract-lines";
import { useAllowanceTypes } from "@/lib/contract-masters";
import { errorMessage, errorText } from "@/lib/form-copy";
import { rowToUnit, unitToRow, type Unit, type UnitRow } from "@/lib/admin-data";
import { UnitFormDialog } from "@/components/clients/UnitFormDialog";
import { ContractOverview, approvalContractIds } from "@/components/sales/ContractOverview";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { from: (t: string) => any };

type EditLine = {
  key: number;
  designation_id: string;
  site_name: string;
  quantity: string;
  shift_hours: string;
  paid_days: string;
  gross_salary: string;
  billing_rate: string;
  notes: string;
  structure: RateStructure | null;
  source_resource_id: string | null;
};

let keySeq = 1;
const blankLine = (site = ""): EditLine => ({
  key: keySeq++, designation_id: "", site_name: site, quantity: "1", shift_hours: "8", paid_days: "26", gross_salary: "",
  billing_rate: "", notes: "", structure: null, source_resource_id: null,
});

function useDesignations() {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: QK.designations, queryFn: fetchDesignations, enabled: session, staleTime: 10 * 60_000 });
}

/** Build or change the proposal. A sent / answered version is never edited: saving makes the next version. */
export function ProposalEditorDialog({
  lead, base, draftId, requirements, onClose,
}: { lead: CrmLead; base: CrmQuote | null; /** The open draft version, when its lines are still empty. */ draftId?: string | null; requirements: CrmRequirement[]; onClose: () => void }) {
  const qc = useQueryClient();
  const designations = useDesignations();
  const linesQ = useQuery({ queryKey: QK.quoteLines(base?.id ?? "none"), queryFn: () => fetchQuoteLines(base!.id), enabled: !!base });
  const [lines, setLines] = useState<EditLine[] | null>(null);
  const [validUntil, setValidUntil] = useState(base?.valid_until ?? "");
  const [building, setBuilding] = useState<EditLine | null>(null);
  const allowanceTypes = useAllowanceTypes();
  // Same default earnings a new contract role starts with (master defaults).
  const defaultComponents = () => allowanceTypes.filter((a) => a.isDefault).map((a) => ({
    allowanceId: a.id, name: a.shortName || a.displayName, amount: 0, includeInOt: a.includeInOt !== false,
    formulaMode: a.formulaMode ?? null, formulaExpression: a.formulaExpression ?? null, formulaVersion: a.formulaVersion ?? null,
    fixedCalcMethod: a.fixedCalcMethod ?? "flat", fixedDutyComponents: a.fixedDutyComponents ?? [], fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
  }));
  const [notes, setNotes] = useState(base?.notes ?? "");
  const [pick, setPick] = useState<EditLine | null>(null);

  useEffect(() => {
    if (lines) return;
    if (base && linesQ.data) {
      setLines(linesQ.data.map((l: CrmQuoteLine) => ({
        key: keySeq++, designation_id: l.designation_id ?? "", site_name: l.site_name ?? "", quantity: String(l.quantity),
        shift_hours: String(l.shift_hours), paid_days: String(l.paid_days), gross_salary: l.gross_salary ? String(l.gross_salary) : "",
        billing_rate: String(l.billing_rate), notes: l.notes ?? "", structure: l.structure, source_resource_id: l.source_resource_id,
      })));
    } else if (!base) {
      setLines(requirements.length
        ? requirements.map((r) => ({ ...blankLine(r.site_name), designation_id: r.designation_id ?? "", quantity: String(r.quantity), shift_hours: String(r.shift_hours), notes: r.notes }))
        : [blankLine()]);
    }
  }, [base, linesQ.data, requirements, lines]);

  const rows = lines ?? [];
  const upd = (key: number, patch: Partial<EditLine>) => setLines(rows.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const total = proposalTotal(rows.map((l) => ({ designation_label: "", site_name: "", quantity: Number(l.quantity) || 0, shift_hours: 0, billing_rate: Number(l.billing_rate) || 0 })));
  const editingDraft = base?.status === "draft";

  const save = useMutation({
    mutationFn: () => crmRpc<string>("crm_save_proposal", {
      _lead: lead.id,
      _quote: editingDraft ? base!.id : draftId ?? null,
      _lines: rows.map((l) => ({
        designation_id: l.designation_id, site_name: l.site_name, quantity: Number(l.quantity) || 0, shift_hours: Number(l.shift_hours) || 8,
        paid_days: Number(l.paid_days) || 26, gross_salary: Number(l.gross_salary) || 0, billing_rate: Number(l.billing_rate) || 0,
        notes: l.notes, structure: l.structure, source_resource_id: l.source_resource_id,
      })),
      _valid_until: validUntil || null,
      _notes: notes,
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["crm"] }); toast.success(editingDraft || !base ? "Proposal saved" : "New version saved"); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const ready = rows.length > 0 && rows.every((l) => l.designation_id && Number(l.quantity) >= 1 && Number(l.billing_rate) > 0);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{base && !editingDraft ? `New version of the proposal (v${base.version + 1})` : "Proposal"}</DialogTitle>
          <DialogDescription>
            For each designation: how many people, the shift, and its full Billing (what the client pays) and Salary (what payroll pays)
            structure — press “Build billing & salary”. The client sees only the price per person per month.
            {base?.status === "changes" && base.client_response_note ? ` Client asked: “${base.client_response_note}”.` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {rows.map((l, i) => {
            const fromCard = !!l.structure;
            const built = !!l.structure?.resource;
            return (
              <div key={l.key} className="rounded-2xl border border-border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-muted-foreground">Line {i + 1}</span>
                  {rows.length > 1 && (
                    <Button size="icon" variant="ghost" aria-label="Remove line" onClick={() => setLines(rows.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></Button>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-6">
                  <FormField label="Designation" className="sm:col-span-3">
                    <Select value={l.designation_id || undefined} onValueChange={(v) => upd(l.key, { designation_id: v, structure: null, source_resource_id: null })}>
                      <SelectTrigger><SelectValue placeholder="Choose designation" /></SelectTrigger>
                      <SelectContent className="max-h-72">{(designations.data ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Site (if more than one)" className="sm:col-span-3"><Input value={l.site_name} placeholder="e.g. Main gate, Warehouse 2" onChange={(e) => upd(l.key, { site_name: e.target.value })} /></FormField>
                  <FormField label="People"><Input inputMode="numeric" value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value.replace(/\D/g, "") })} /></FormField>
                  <FormField label="Shift">
                    <Select value={l.shift_hours} onValueChange={(v) => upd(l.key, { shift_hours: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent><DutyHoursSelectItems current={l.shift_hours} /></SelectContent>
                    </Select>
                  </FormField>
                  {/* One number for the client: the monthly price per person. Salary and the pay
                      breakdown are worked out later by the contracts team in the rate card. */}
                  <FormField label="Price per person / month (₹)" className="sm:col-span-4">
                    <Input inputMode="decimal" placeholder="What we charge the client for one person" value={l.billing_rate} disabled={fromCard} onChange={(e) => upd(l.key, { billing_rate: e.target.value.replace(/[^\d.]/g, "") })} />
                  </FormField>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <Button type="button" size="sm" variant={built ? "outline" : "default"} className="h-8 rounded-full" onClick={() => setBuilding(l)}>
                    {built ? "Edit billing & salary" : "Build billing & salary"}
                  </Button>
                  {built ? (
                    <>
                      <span className="rounded-full bg-blue-500/10 px-2 py-1 text-blue-700 dark:text-blue-300">Billing</span>
                      <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-emerald-700 dark:text-emerald-300">Salary {inr(Number(l.gross_salary) || 0)} gross</span>
                      <button type="button" className="text-muted-foreground underline" onClick={() => upd(l.key, { structure: null, source_resource_id: null })}>Remove</button>
                    </>
                  ) : fromCard ? (
                    <>
                      <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-emerald-700 dark:text-emerald-300">Rate card from {l.structure?.sourceLabel || "an existing contract"}</span>
                      <button type="button" className="text-muted-foreground underline" onClick={() => upd(l.key, { structure: null, source_resource_id: null })}>Type my own rate</button>
                    </>
                  ) : (
                    <button type="button" disabled={!l.designation_id} className="font-medium text-primary underline disabled:opacity-40" onClick={() => setPick(l)}>
                      Or copy from an existing contract
                    </button>
                  )}
                  <span className="ml-auto tabular-nums text-muted-foreground">= {inr((Number(l.quantity) || 0) * (Number(l.billing_rate) || 0))} / month</span>
                </div>
              </div>
            );
          })}
          <Button variant="outline" size="sm" data-no-confirm="true" onClick={() => setLines([...rows, blankLine(rows.at(-1)?.site_name ?? "")])}><Plus className="mr-1 h-4 w-4" /> Add line</Button>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Valid until" optional><Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></FormField>
            <FormField label="Note on the proposal" optional><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
          </div>
          <p className="text-xs text-muted-foreground">
            What you build here (or copy from an existing contract) goes onto the new contract exactly as saved, billing and salary.
            A typed price alone is not enough: build billing & salary for every role before sending it to the client.
          </p>
        </div>
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <div className="text-sm font-semibold tabular-nums">Total {inr(total)} / month</div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={!ready || save.isPending}>{save.isPending ? "Saving…" : "Save proposal"}</Button>
          </div>
        </DialogFooter>
        {building ? (
          <ResourceFormDialog
            open
            variant="proposal"
            onOpenChange={(o) => { if (!o) setBuilding(null); }}
            initial={building.structure?.resource
              ? { ...mapContractResourceRow({ ...building.structure.resource, id: undefined } as Record<string, unknown>), id: undefined }
              : building.designation_id
                ? ({ designationId: building.designation_id, serviceTypeId: "", quantity: Number(building.quantity) || 1, shiftHours: Number(building.shift_hours) || 8,
                     components: defaultComponents() as ContractResource["components"], benefits: [], deductions: [], employerContributions: [], payrollDayBaseId: null, billingDayBaseId: null } as ContractResource)
                : null}
            onSubmit={(r: ContractResource) => {
              const row = contractResourceToRow(r) as unknown as Record<string, unknown>;
              const structure: RateStructure = {
                components: r.components as never, benefits: r.benefits as never, employerContributions: r.employerContributions as never,
                roundOffFinal: r.roundOffFinal === true, roundOffTotals: r.roundOffTotals ?? {}, sourceLabel: "Built in this proposal", resource: row,
              };
              const rates = structureRates(structure);
              // "Salary … gross" is the SALARY structure's gross (what payroll pays), not billing's.
              const salaryGross = r.salaryStructure ? settleSalaryLines(r.salaryStructure, allowanceTypes).gross : rates.gross;
              upd(building.key, {
                designation_id: r.designationId || building.designation_id, quantity: String(r.quantity || building.quantity),
                shift_hours: String(r.shiftHours || building.shift_hours), structure, source_resource_id: null,
                billing_rate: String(rates.billing), gross_salary: String(Math.round(salaryGross * 100) / 100),
              });
              setBuilding(null);
            }}
          />
        ) : null}
        {pick && (
          <RateTemplateDialog
            designationId={pick.designation_id}
            onClose={() => setPick(null)}
            onPick={(t) => {
              const s = templateStructure(t);
              const r = structureRates(s);
              upd(pick.key, { structure: s, source_resource_id: t.resource_id, billing_rate: String(r.billing), gross_salary: String(r.gross), shift_hours: String(t.shift_hours || pick.shift_hours) });
              setPick(null);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RateTemplateDialog({ designationId, onClose, onPick }: { designationId: string; onClose: () => void; onPick: (t: RateTemplate) => void }) {
  const [s, setS] = useState("");
  // Search runs on the server across every live contract (not just the first 40 loaded).
  const search = useDeferredValue(s.trim());
  const q = useQuery({ queryKey: ["crm", "rate-templates", designationId, search], queryFn: () => crmRpc<RateTemplate[]>("crm_rate_templates", { _designation: designationId, _search: search }) });
  const rows = q.data ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader><DialogTitle>Choose a rate card</DialogTitle><DialogDescription>Live contracts with this designation. The rate is worked out from the saved card.</DialogDescription></DialogHeader>
        <Input placeholder="Search client or code" value={s} onChange={(e) => setS(e.target.value)} />
        <ul className="divide-y divide-border">
          {rows.map((t) => {
            const r = structureRates(templateStructure(t));
            return (
              <li key={t.resource_id}>
                <button type="button" className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:text-primary" onClick={() => onPick(t)}>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{t.unit_name}</span>
                    <span className="block text-xs text-muted-foreground">{t.contract_code} · {t.unit_code} · {t.shift_hours} h · {t.billing_day_base ?? t.payroll_day_base ?? ""}</span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums"><b>{inr(r.billing)}</b><span className="block text-xs text-muted-foreground">salary {inr(r.gross)}</span></span>
                </button>
              </li>
            );
          })}
          {!q.isLoading && rows.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">No live contract has this designation yet.</li>}
          {q.isLoading && <li className="py-6 text-center text-sm text-muted-foreground">Loading…</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function proposalDoc(lead: CrmLead, quote: CrmQuote, lines: CrmQuoteLine[], repName: string): ProposalDoc {
  return {
    quoteNo: quote.quote_no, version: quote.version, date: (quote.sent_at ?? quote.updated_at ?? quote.created_at).slice(0, 10),
    validUntil: quote.valid_until, company: lead.company_name, contactName: lead.contact_name, city: [lead.city, lead.state].filter(Boolean).join(", "),
    notes: quote.notes, repName,
    lines: lines.map((l) => ({ designation_label: l.designation_label, site_name: l.site_name, quantity: l.quantity, shift_hours: l.shift_hours, billing_rate: Number(l.billing_rate), notes: l.notes })),
  };
}

/** 1 Download PDF · 2 Email it · 3 "I sent it". */
export function SendProposalDialog({ lead, quote, repName, onClose }: { lead: CrmLead; quote: CrmQuote; repName: string; onClose: () => void }) {
  const qc = useQueryClient();
  const linesQ = useQuery({ queryKey: QK.quoteLines(quote.id), queryFn: () => fetchQuoteLines(quote.id) });
  const [via, setVia] = useState<"email" | "whatsapp" | "by hand">("email");
  const [email, setEmail] = useState(lead.contact_email ?? "");
  const [phone, setPhone] = useState(lead.contact_phone ?? "");
  const doc = linesQ.data ? proposalDoc(lead, quote, linesQ.data, repName) : null;
  const waLink = doc && phone.trim() ? proposalWhatsApp(doc, phone) : null;
  // What the timeline records: the email for email, the phone number for WhatsApp, nothing for in person.
  const sentTo = via === "email" ? email.trim() : via === "whatsapp" ? phone.trim() : "";
  const sent = useMutation({
    mutationFn: () => crmRpc("crm_mark_proposal_sent", { _quote: quote.id, _sent_to: sentTo, _via: via }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Marked as sent"); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const how: { v: typeof via; label: string; icon: typeof Mail }[] = [
    { v: "email", label: "Email", icon: Mail },
    { v: "whatsapp", label: "WhatsApp", icon: MessageCircle },
    { v: "by hand", label: "In person", icon: Handshake },
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* One width whatever tab is picked (a text box otherwise makes the global form rule widen it). */}
      <DialogContent className="w-full max-w-lg sm:max-w-lg" style={{ width: "min(calc(100vw - 2rem), 34rem)", maxWidth: "min(calc(100vw - 2rem), 34rem)" }}>
        <DialogHeader><DialogTitle>Send the proposal</DialogTitle><DialogDescription>{quote.quote_no} v{quote.version} · {inr(quote.total_monthly)} / month</DialogDescription></DialogHeader>
        <ol className="space-y-3 text-sm">
          <li className="rounded-2xl border border-border p-3">
            <div className="mb-2 font-medium">1. Download the PDF</div>
            <Button variant="outline" className="w-full" disabled={!doc} onClick={() => doc && void printProposal(doc)}><Download className="mr-1.5 h-4 w-4" /> Download PDF</Button>
            <p className="mt-1 text-xs text-muted-foreground">In the print window choose “Save as PDF”.</p>
          </li>
          <li className="rounded-2xl border border-border p-3">
            <div className="mb-2 font-medium">2. Send it to the client</div>
            <div className="mb-2 grid grid-cols-3 gap-1 rounded-full border border-border bg-muted/40 p-1" role="radiogroup" aria-label="How it was sent">
              {how.map((h) => (
                <button key={h.v} type="button" role="radio" aria-checked={via === h.v} onClick={() => setVia(h.v)}
                  className={cn("flex items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-xs font-medium transition-colors",
                    via === h.v ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                  <h.icon className="h-3.5 w-3.5" /> {h.label}
                </button>
              ))}
            </div>
            {via === "email" ? (
              <>
                <Input type="email" value={email} placeholder="Client email" onChange={(e) => setEmail(e.target.value)} />
                <Button asChild variant="outline" className="mt-2 w-full" disabled={!doc || !email.trim()}>
                  <a href={doc && email.trim() ? proposalMailto(doc, email) : undefined}><Mail className="mr-1.5 h-4 w-4" /> Open email (attach the PDF)</a>
                </Button>
              </>
            ) : via === "whatsapp" ? (
              <>
                <Input inputMode="tel" value={phone} placeholder="Client WhatsApp number" onChange={(e) => setPhone(e.target.value)} />
                <Button asChild variant="outline" className="mt-2 w-full" disabled={!waLink}>
                  <a href={waLink ?? undefined} target="_blank" rel="noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" /> Open WhatsApp (attach the PDF)</a>
                </Button>
                {!waLink && phone.trim() ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Enter a 10-digit mobile number.</p> : null}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">Hand the printed proposal to the client, then press “I sent it”.</p>
            )}
          </li>
        </ol>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Not yet</Button>
          <Button onClick={() => sent.mutate()} disabled={sent.isPending || (via !== "by hand" && !sentTo)}><Send className="mr-1.5 h-4 w-4" /> 3. I sent it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The client's answer. "Accepted" sends one request to leadership at once (owner 30-Dec): client, details and rates were
 * made before the proposal went out. Only a proposal sent before that order (no client yet) still asks for start date,
 * payroll window and GST, and makes the client here.
 */
export function ClientAnswerDialog({ quote, lead, clientMade, onClose, onOwnSetup, onFill }: { clientMade: boolean; quote: CrmQuote; lead: CrmLead; onClose: () => void; onOwnSetup: () => void; onFill: (unitId: string) => void }) {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const already = quote.status === "signed";
  const [answer, setAnswer] = useState<"accepted" | "changes" | "">(already ? "accepted" : "");
  const [note, setNote] = useState("");
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // India date
  const [c, setC] = useState({ start: today, end: "", window: "", gst: "csgst", gstin: lead.gstin ?? "" });
  const [customerId, setCustomerId] = useState<string | null>(lead.customer_id ?? null);
  const windows = useQuery({ queryKey: ["crm", "payroll-windows"], queryFn: () => fetchOpts("payroll_windows", "label"), enabled: session });
  const orgs = useQuery({ queryKey: ["crm", "org-options"], queryFn: () => crmRpc<OrgOpt[]>("crm_org_options"), enabled: session });
  const similar = useMemo(() => similarOrgs(lead.company_name, orgs.data ?? []), [lead.company_name, orgs.data]);
  const accepted = answer === "accepted";
  const save = useMutation({
    mutationFn: async () => {
      if (!accepted) return crmRpc<null>("crm_client_response", { _quote: quote.id, _response: answer, _note: note.trim() });
      return crmRpc<{ submitted: boolean; rates_missing?: string; details_missing?: string; unit_id?: string }>("crm_client_accepted", {
        _quote: quote.id, _note: note.trim(),
        _contract: clientMade ? {} : { start_date: c.start, end_date: c.end || null, payroll_window_id: c.window, gst_option: c.gst },
        _org: customerId ? { customer_id: customerId } : {}, _gstin: c.gst === "none" ? "" : c.gstin.trim(),
      });
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["crm"] });
      if (!accepted) toast.success("Saved — change the proposal and send it again");
      else if (r?.submitted) toast.success("Sent to leadership for approval.");
      else if (r?.unit_id) { toast.success("Saved. Now fill the client details."); onClose(); onFill(r.unit_id); return; }
      else toast.warning(`Saved. Rate card still missing for ${r?.rates_missing ?? "a role"} — then send it to leadership.`);
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not save the answer")),
  });
  const missing = !answer ? "Choose the client's answer" : accepted && clientMade ? "" : accepted
    ? (!c.start ? "Choose the start date" : !c.window ? "Choose the payroll window" : "")
    : !note.trim() ? "Write what they want changed" : "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{already ? "Set up the client" : "What did the client say?"}</DialogTitle>
          <DialogDescription>Proposal v{quote.version} · {inr(quote.total_monthly)} / month</DialogDescription>
        </DialogHeader>
        {already ? null : (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-pressed={accepted} onClick={() => setAnswer("accepted")} className={cn("rounded-2xl border p-4 text-left", accepted ? "border-emerald-500 bg-emerald-500/10" : "border-border")}>
              <CheckCircle2 className="mb-1 h-5 w-5 text-emerald-600" /><div className="font-medium">Client accepted</div>
            </button>
            <button type="button" aria-pressed={answer === "changes"} onClick={() => setAnswer("changes")} className={cn("rounded-2xl border p-4 text-left", answer === "changes" ? "border-amber-500 bg-amber-500/10" : "border-border")}>
              <XCircle className="mb-1 h-5 w-5 text-amber-600" /><div className="font-medium">Asked for changes</div>
            </button>
          </div>
        )}
        {accepted && !clientMade ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Contract start" required><Input type="date" value={c.start} onChange={(e) => setC({ ...c, start: e.target.value })} /></FormField>
              <FormField label="Contract end" optional><Input type="date" min={c.start || undefined} value={c.end} onChange={(e) => setC({ ...c, end: e.target.value })} /></FormField>
              <FormField label="Payroll window" required><OptSelect value={c.window} onChange={(v) => setC({ ...c, window: v })} opts={windows.data ?? []} placeholder="Choose" /></FormField>
              <FormField label="GST">
                <Select value={c.gst} onValueChange={(v) => setC({ ...c, gst: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="csgst">By state (CGST + SGST or IGST)</SelectItem><SelectItem value="igst_always">Always IGST</SelectItem><SelectItem value="none">No GST</SelectItem></SelectContent>
                </Select>
              </FormField>
              {c.gst !== "none" ? (
                <FormField label="Client GSTIN" optional className="sm:col-span-2"><Input value={c.gstin} maxLength={15} onChange={(e) => setC({ ...c, gstin: e.target.value.toUpperCase().replace(/\s/g, "") })} /></FormField>
              ) : null}
            </div>
            {similar.length ? (
              <div className="rounded-xl bg-muted/50 p-3 text-xs">
                <p className="font-medium">Is it one of these companies we already work with?</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {similar.map((o) => (
                    <button key={o.id} type="button" aria-pressed={customerId === o.id} onClick={() => setCustomerId(customerId === o.id ? null : o.id)}
                      className={cn("rounded-full border px-2.5 py-1", customerId === o.id ? "border-emerald-500 bg-emerald-500/15 font-semibold" : "border-border bg-card")}>
                      {customerId === o.id ? "✓ " : ""}{o.name}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-muted-foreground">{customerId ? "The new client goes under this company." : "Nothing chosen = a new company."}</p>
              </div>
            ) : null}
          </>
        ) : null}
        <FormField label={answer === "changes" ? "What do they want changed?" : "Note"} required={answer === "changes"} optional>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </FormField>
        {accepted && clientMade ? <p className="text-xs text-muted-foreground">The deal goes to leadership now. When they approve, this prospect becomes a client by itself.</p> : null}
        {accepted && !clientMade ? (
          <p className="text-xs text-muted-foreground">
            Radiant makes the client and the contract from the proposal. Next you fill the client details; when all are filled, the deal goes to leadership.{" "}
            <button type="button" className="underline" onClick={onOwnSetup}>Use a site that already exists</button>
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button data-no-confirm="true" onClick={() => (missing ? toast.warning(missing) : save.mutate())} disabled={!answer || save.isPending}>
            {save.isPending ? "Saving…" : accepted ? (clientMade ? "Send to leadership" : "Next: client details") : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Opt = { id: string; label: string };
async function fetchOpts(table: string, labelCol: string): Promise<Opt[]> {
  const { data, error } = await db.from(table).select(`id,${labelCol}`).eq("enabled", true).order(labelCol);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, string>[]).map((r) => ({ id: r.id, label: r[labelCol] }));
}
type SiteChoice = { site_name: string; mode: "new" | "existing"; unit_id: string | null; name: string; address: string; city: string; state: string; pincode: string; branch_id: string };
type OrgOpt = { id: string; code: string; name: string };
type UnitOpt = { id: string; code: string; name: string; status: string; has_active_contract: boolean };

/** Organisation + client site(s) + contract basics → one pending contract per site, made before the proposal is sent. */
export function ContractDraftDialog({
  lead, quote, lines, previous, onClose, onFill,
}: {
  lead: CrmLead; quote: CrmQuote | null;
  /** Roles of the proposal; before there is one, what the prospect said they need. */
  lines: Pick<CrmQuoteLine, "site_name" | "quantity" | "designation_label" | "billing_rate">[];
  previous: Pick<DealDraft, "unit_id" | "site_name" | "customer_id" | "start_date" | "end_date" | "payroll_window_id" | "gst_option" | "billing_type_id" | "service_type_id">[];
  onClose: () => void; onFill: (unitId: string) => void;
}) {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const windows = useQuery({ queryKey: ["crm", "payroll-windows"], queryFn: () => fetchOpts("payroll_windows", "label"), enabled: session });
  const billing = useQuery({ queryKey: ["crm", "billing-types"], queryFn: () => fetchOpts("billing_types", "name"), enabled: session });
  const services = useQuery({ queryKey: ["crm", "service-types"], queryFn: () => fetchOpts("service_types", "name"), enabled: session });
  const branches = useQuery({ queryKey: ["crm", "branches"], queryFn: async () => {
    const { data, error } = await db.from("branches").select("id,name").order("name");
    if (error) throw new Error(error.message);
    return (data ?? []) as { id: string; name: string }[];
  }, enabled: session });
  const orgs = useQuery({ queryKey: ["crm", "org-options"], queryFn: () => crmRpc<OrgOpt[]>("crm_org_options"), enabled: session });
  const prevCustomer = lead.customer_id ?? previous.find((p) => p.customer_id)?.customer_id ?? null;
  const [orgMode, setOrgMode] = useState<"new" | "existing">(prevCustomer ? "existing" : "new");
  const [customerId, setCustomerId] = useState<string | null>(prevCustomer);
  const [org, setOrg] = useState({ name: lead.company_name, address: lead.address, city: lead.city, state: lead.state, pincode: lead.pincode, gstin: lead.gstin, pan: "" });
  const units = useQuery({ queryKey: ["crm", "unit-options", customerId], queryFn: () => crmRpc<UnitOpt[]>("crm_unit_options", { _customer: customerId }), enabled: session && orgMode === "existing" && !!customerId });
  const siteNames = useMemo(() => {
    const seen = new Map<string, string>();
    for (const l of lines) { const k = l.site_name.trim().toLowerCase(); if (!seen.has(k)) seen.set(k, l.site_name.trim()); }
    return seen.size ? [...seen.values()] : [""];
  }, [lines]);
  const [sites, setSites] = useState<SiteChoice[]>(() => siteNames.map((s) => {
    const prev = previous.find((p) => p.site_name.trim().toLowerCase() === s.toLowerCase());
    return {
      site_name: s, mode: prev?.unit_id ? "existing" : "new", unit_id: prev?.unit_id ?? null,
      name: s ? `${lead.company_name} — ${s}` : lead.company_name, address: lead.address, city: lead.city, state: lead.state, pincode: lead.pincode, branch_id: "",
    };
  }));
  // Picking an existing organisation: a site name still on its automatic "<prospect> — <site>" text follows
  // the organisation's real name ("TEST Smooth Flow Pvt Ltd — Site Two"); a name the rep typed is kept.
  const pickOrg = (id: string | null) => {
    setCustomerId(id);
    const orgName = (orgs.data ?? []).find((o) => o.id === id)?.name;
    setSites(sites.map((x) => {
      const auto = x.site_name ? `${lead.company_name} — ${x.site_name}` : lead.company_name;
      const name = orgName && x.name === auto ? (x.site_name ? `${orgName} — ${x.site_name}` : orgName) : x.name;
      return { ...x, unit_id: null, name };
    }));
  };
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // India date
  const [c, setC] = useState({ start: previous[0]?.start_date ?? today, end: previous[0]?.end_date ?? "", window: previous[0]?.payroll_window_id ?? "", billing: previous[0]?.billing_type_id ?? "", service: previous[0]?.service_type_id ?? "", gst: previous[0]?.gst_option || "csgst" });
  useEffect(() => { if (!c.window && windows.data?.length === 1) setC((x) => ({ ...x, window: windows.data![0].id })); }, [windows.data, c.window]);
  const updSite = (i: number, p: Partial<SiteChoice>) => setSites(sites.map((s, j) => (j === i ? { ...s, ...p } : s)));
  // Sites made for an earlier draft of this deal are inactive; they are offered under "Existing".
  const unitOpts = (units.data ?? []).filter((u) => !u.has_active_contract);

  const build = useMutation({
    mutationFn: () => crmRpc<{ unit_id: string }[]>(quote ? "crm_build_contract_draft" : "crm_start_client", {
      _lead: lead.id, ...(quote ? { _quote: quote.id } : {}),
      _contract: { start_date: c.start, end_date: c.end || null, payroll_window_id: c.window, billing_type_id: c.billing || null, service_type_id: c.service || null, gst_option: c.gst },
      _org: orgMode === "existing" ? { customer_id: customerId } : { new: org },
      _sites: sites.map((s) => s.mode === "existing" && orgMode === "existing"
        ? { site_name: s.site_name, unit_id: s.unit_id }
        : { site_name: s.site_name, new: { name: s.name, address: s.address, city: s.city, state: s.state, pincode: s.pincode, branch_id: s.branch_id || null } }),
    }),
    onSuccess: (made) => { void qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Client made. Now fill its details."); onClose(); if (made?.[0]?.unit_id) onFill(made[0].unit_id); },
    onError: (e) => toast.error(errorText(e, "Could not build the draft")),
  });
  const missing = [
    orgMode === "existing" ? (!customerId ? "client" : "") : org.name.trim().length > 1 ? "" : "client name",
    sites.every((s) => (s.mode === "existing" && orgMode === "existing" ? !!s.unit_id : s.name.trim().length > 1)) ? "" : orgMode === "existing" ? "site" : "site name",
    c.start ? "" : "start date",
    c.window ? "" : "payroll window",
  ].filter(Boolean);
  const ready = missing.length === 0;

  // Step by step (owner 15-Dec): 1 organisation (pick or create, code shown) → 2 client site(s) (a site of that
  // organisation, or a new one with its CLI code) → 3 contract → 4 review. Same rules and RPC as before.
  const codes = useQuery({ queryKey: ["crm", "next-codes"], queryFn: () => crmRpc<{ org_next: number; client_next: number }>("crm_next_codes"), enabled: session, staleTime: 30_000 });
  const [stepKey, setStepKey] = useState("org");
  const closeGuard = useGuidedFormCloseGuard(onClose);
  const pickedOrg = (orgs.data ?? []).find((o) => o.id === customerId) ?? null;
  const orgLabel = orgMode === "existing" ? (pickedOrg ? `${pickedOrg.code} · ${pickedOrg.name}` : "") : org.name.trim();
  const similar = useMemo(() => similarOrgs(orgMode === "new" ? org.name : lead.company_name, orgs.data ?? []), [orgMode, org.name, lead.company_name, orgs.data]);
  let newSiteNo = 0;
  const siteCode = (s: SiteChoice) => {
    if (s.mode === "existing" && orgMode === "existing") return unitOpts.find((u) => u.id === s.unit_id)?.code ?? "";
    newSiteNo += 1;
    return codes.data ? `CLI${codes.data.client_next + newSiteNo - 1}` : "CLI…";
  };
  const siteCodes = sites.map(siteCode);
  const stepDone: Record<string, boolean> = {
    org: orgMode === "existing" ? !!customerId : org.name.trim().length > 1,
    sites: sites.every((s) => (s.mode === "existing" && orgMode === "existing" ? !!s.unit_id : s.name.trim().length > 1)),
    contract: !!c.start && !!c.window,
  };
  stepDone.review = stepDone.org && stepDone.sites && stepDone.contract;
  const steps: GuidedFormStep[] = [
    { key: "org", label: "Organisation", caption: "Pick the company, or create it" },
    { key: "sites", label: sites.length > 1 ? "Client sites" : "Client site", caption: "Its branch / location we will guard" },
    { key: "contract", label: "Contract", caption: "Start, end, payroll and GST" },
    { key: "review", label: "Review", caption: "Check, then create" },
  ];
  // Choice cards are plain (unbordered) buttons so the card-normalising CSS can't flatten them; the picked one
  // gets an inline blue outline + tint and a tick, so it is obvious which option is chosen (live check 15-Dec).
  const choice = (on: boolean) => cn(
    "relative flex w-full items-start gap-3 rounded-xl p-3.5 pr-9 text-left transition-all disabled:cursor-not-allowed disabled:opacity-45",
    on ? "" : "hover:brightness-[0.98]");
  const choiceStyle = (on: boolean): React.CSSProperties => on
    ? { background: "color-mix(in oklab, var(--accent) 10%, var(--card))", boxShadow: "inset 0 0 0 2px var(--accent)" }
    : { background: "var(--muted)", boxShadow: "inset 0 0 0 1px color-mix(in oklab, var(--border) 80%, transparent)" };
  const tick = (on: boolean) => on ? <CheckCircle2 aria-hidden className="absolute right-3 top-3 h-5 w-5 text-accent" /> : null;

  return (
    <Dialog open onOpenChange={closeGuard.onOpenChange}>
      <DialogContent className="p-0">
        <DialogHeader className="sr-only">
          <DialogTitle>New client from this deal</DialogTitle>
          <DialogDescription>The new organisation, client and contract stay switched off until leadership approves.</DialogDescription>
        </DialogHeader>
        <GuidedForm closeGuardRef={closeGuard.ref} title={previous.length ? "Change the client set-up" : "Create the client"} steps={steps} stepKey={stepKey}
          onStepChange={setStepKey} isStepComplete={(k) => !!stepDone[k]} onCancel={onClose} entityLabel="contract draft"
          onSubmit={() => { if (!ready) { toast.warning(`Still needed: ${missing.join(", ")}`); return; } build.mutate(); }}
          saving={build.isPending} submitLabel={previous.length ? "Save set-up" : "Create client"} submitConfirms>
          {stepKey === "org" ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <button type="button" className={choice(orgMode === "existing")} style={choiceStyle(orgMode === "existing")} aria-pressed={orgMode === "existing"} onClick={() => setOrgMode("existing")}>{tick(orgMode === "existing")}
                  <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                  <span><span className="block text-sm font-semibold">Existing organisation</span>
                    <span className="block text-xs text-muted-foreground">The company already works with us (e.g. SBI) — this is a new site of it.</span></span>
                </button>
                <button type="button" className={choice(orgMode === "new")} style={choiceStyle(orgMode === "new")} aria-pressed={orgMode === "new"} onClick={() => setOrgMode("new")}>{tick(orgMode === "new")}
                  <Plus className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                  <span><span className="block text-sm font-semibold">New organisation</span>
                    <span className="block text-xs text-muted-foreground">A brand-new company. Its code is given automatically.</span></span>
                </button>
              </div>
              {similar.length && !(orgMode === "existing" && customerId) ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                  <div className="text-xs font-semibold text-amber-800 dark:text-amber-200">Already with us? These organisations have a similar name — pick one instead of making a duplicate:</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {similar.map((o) => (
                      <button key={o.id} type="button" onClick={() => { setOrgMode("existing"); pickOrg(o.id); }}
                        className="rounded-full border border-amber-500/40 bg-card px-2.5 py-1 text-xs hover:bg-amber-500/15">
                        <span className="font-mono text-muted-foreground">{o.code}</span> {o.name} · Use this
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {orgMode === "existing" ? (
                <FormField label="Organisation" required>
                  <Picker items={orgs.data ?? []} value={customerId} onChange={(id) => { pickOrg(id); }} placeholder={orgs.isLoading ? "Loading…" : "Search by name or ORG code"} />
                </FormField>
              ) : (
                <div className="space-y-3">
                  <CodeBadge label="Organisation code" code={codes.data ? `ORG${codes.data.org_next}` : "ORG…"} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Organisation name" required className="sm:col-span-2"><Input value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} /></FormField>
                    <FormField label="GSTIN"><Input value={org.gstin} onChange={(e) => setOrg({ ...org, gstin: e.target.value.toUpperCase() })} /></FormField>
                    <FormField label="PAN"><Input value={org.pan} onChange={(e) => setOrg({ ...org, pan: e.target.value.toUpperCase() })} /></FormField>
                    <FormField label="Billing address" className="sm:col-span-2"><Input value={org.address} onChange={(e) => setOrg({ ...org, address: e.target.value })} /></FormField>
                    <FormField label="City"><Input value={org.city} onChange={(e) => setOrg({ ...org, city: e.target.value })} /></FormField>
                    <FormField label="State"><Input value={org.state} onChange={(e) => setOrg({ ...org, state: e.target.value })} /></FormField>
                    <FormField label="Pincode"><Input inputMode="numeric" value={org.pincode} onChange={(e) => setOrg({ ...org, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })} /></FormField>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {stepKey === "sites" ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">Organisation: <span className="font-medium text-foreground">{orgLabel || "not chosen yet"}</span></p>
              {sites.map((s, i) => {
                const existing = s.mode === "existing" && orgMode === "existing";
                return (
                  <section key={i} className="space-y-3 rounded-2xl border border-border/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-semibold">{sites.length > 1 ? `Site ${i + 1}${s.site_name ? ` — ${s.site_name}` : ""}` : "Client site"}</div>
                      <span className="text-xs text-muted-foreground">{lines.filter((l) => l.site_name.trim().toLowerCase() === s.site_name.toLowerCase()).map((l) => `${l.quantity} × ${l.designation_label}`).join(", ")}</span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <button type="button" disabled={orgMode === "new"} className={choice(existing)} style={choiceStyle(existing)} aria-pressed={existing} onClick={() => updSite(i, { mode: "existing" })}>{tick(existing)}
                        <Warehouse className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                        <span><span className="block text-sm font-semibold">Existing site</span>
                          <span className="block text-xs text-muted-foreground">{orgMode === "new" ? "A new organisation has no sites yet." : "A site of this organisation that has no live contract."}</span></span>
                      </button>
                      <button type="button" className={choice(!existing)} style={choiceStyle(!existing)} aria-pressed={!existing} onClick={() => updSite(i, { mode: "new" })}>{tick(!existing)}
                        <Plus className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                        <span><span className="block text-sm font-semibold">New site</span>
                          <span className="block text-xs text-muted-foreground">A new branch / location (e.g. “SBI Pune”). Client ID given automatically; you can change it in the next form.</span></span>
                      </button>
                    </div>
                    {existing ? (
                      <FormField label="Site" required>
                        <Picker items={unitOpts} value={s.unit_id} onChange={(id) => updSite(i, { unit_id: id })} disabled={!customerId}
                          placeholder={customerId ? `Choose the site (${unitOpts.length} without a live contract)` : "Choose the organisation first"} />
                      </FormField>
                    ) : (
                      <div className="space-y-3">
                        <CodeBadge label="Client ID" code={siteCodes[i]} />
                        <div className="grid gap-3 sm:grid-cols-2">
                          <FormField label="Site name" required className="sm:col-span-2"><Input value={s.name} onChange={(e) => updSite(i, { name: e.target.value })} /></FormField>
                          <FormField label="Site address" className="sm:col-span-2"><Input value={s.address} onChange={(e) => updSite(i, { address: e.target.value })} /></FormField>
                          <FormField label="City"><Input value={s.city} onChange={(e) => updSite(i, { city: e.target.value })} /></FormField>
                          <FormField label="State"><Input value={s.state} onChange={(e) => updSite(i, { state: e.target.value })} /></FormField>
                          <FormField label="Pincode"><Input inputMode="numeric" value={s.pincode} onChange={(e) => updSite(i, { pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })} /></FormField>
                          <FormField label="Our branch">
                            <Select value={s.branch_id || undefined} onValueChange={(v) => updSite(i, { branch_id: v })}>
                              <SelectTrigger><SelectValue placeholder="Choose branch" /></SelectTrigger>
                              <SelectContent>{(branches.data ?? []).map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                            </Select>
                          </FormField>
                        </div>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : null}

          {stepKey === "contract" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Agreement / contract start" required><Input type="date" value={c.start} onChange={(e) => setC({ ...c, start: e.target.value })} /></FormField>
              <FormField label="Agreement / contract end"><Input type="date" value={c.end} onChange={(e) => setC({ ...c, end: e.target.value })} /></FormField>
              <FormField label="Payroll window" required><OptSelect value={c.window} onChange={(v) => setC({ ...c, window: v })} opts={windows.data ?? []} placeholder="Choose" /></FormField>
              <FormField label="GST">
                <Select value={c.gst} onValueChange={(v) => setC({ ...c, gst: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="csgst">CGST + SGST (same state)</SelectItem><SelectItem value="igst">IGST (other state)</SelectItem><SelectItem value="igst_always">Always IGST</SelectItem><SelectItem value="none">No GST</SelectItem></SelectContent>
                </Select>
              </FormField>
              <FormField label="Billing type" optional><OptSelect value={c.billing} onChange={(v) => setC({ ...c, billing: v })} opts={billing.data ?? []} placeholder="Choose" /></FormField>
              <FormField label="Service" optional><OptSelect value={c.service} onChange={(v) => setC({ ...c, service: v })} opts={services.data ?? []} placeholder="Choose" /></FormField>
              <p className="text-xs text-muted-foreground sm:col-span-2">The rates come next, after the client details.</p>
            </div>
          ) : null}

          {stepKey === "review" ? (
            <div className="space-y-4">
              <dl className="divide-y divide-border/60 rounded-2xl border border-border/70">
                <ReviewRow label="Organisation" value={orgLabel} badge={orgMode === "new" ? `New · ${codes.data ? `ORG${codes.data.org_next}` : "ORG…"}` : "Existing"} />
                {sites.map((s, i) => {
                  const existing = s.mode === "existing" && orgMode === "existing";
                  const name = existing ? unitOpts.find((u) => u.id === s.unit_id)?.name ?? "" : s.name;
                  return <ReviewRow key={i} label={sites.length > 1 ? `Site ${i + 1}` : "Client site"} value={name} badge={`${existing ? "Existing" : "New"} · ${siteCodes[i] || "—"}`} />;
                })}
                <ReviewRow label="Start → end" value={`${c.start ? fmtDate(c.start) : "—"} → ${c.end ? fmtDate(c.end) : "no end date"}`} />
                <ReviewRow label="Payroll window" value={(windows.data ?? []).find((w) => w.id === c.window)?.label ?? ""} />
                <ReviewRow label="Designations" value={lines.map((l) => `${l.quantity} × ${l.designation_label}`).join(", ")} />
                <ReviewRow label="Agreed value" value={quote && lines.length ? `${inr(lines.reduce((t, l) => t + (Number(l.quantity) || 0) * (Number(l.billing_rate) || 0), 0))} / month · proposal v${quote.version}` : "Rates come next"} />
              </dl>
              <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                Next, fill the client details. Everything stays switched off until leadership approves; then the organisation, client and contract go live together. You can change the client ID in the client details.
              </p>
              {missing.length ? <p className="text-xs font-medium text-amber-700 dark:text-amber-300">Still needed: {missing.join(", ")}</p> : null}
            </div>
          ) : null}
        </GuidedForm>
      </DialogContent>
    </Dialog>
  );
}

const ORG_STOP = new Set(["pvt", "private", "ltd", "limited", "llp", "india", "the", "and", "co", "company", "corporation", "services", "service", "group", "inc"]);
/** Existing organisations whose name shares a meaningful word with the typed one (e.g. "SBI Pune" → "State Bank of India" won't, "SBI" will). */
function similarOrgs(name: string, orgs: OrgOpt[]): OrgOpt[] {
  const words = (name ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !ORG_STOP.has(w));
  if (!words.length) return [];
  return orgs
    .map((o) => ({ o, n: words.filter((w) => o.name.toLowerCase().includes(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.o.name.localeCompare(b.o.name))
    .slice(0, 5)
    .map((x) => x.o);
}

function CodeBadge({ label, code }: { label: string; code: string }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono font-semibold text-accent">{code}</span>
      <span className="text-muted-foreground">· given automatically</span>
    </div>
  );
}

function ReviewRow({ label, value, badge }: { label: string; value: string; badge?: string }) {
  return (
    <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-center sm:gap-3">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-words text-[13px] font-medium", !value && "text-muted-foreground/60")}>{value || "—"}</dd>
      {badge ? <span className="w-fit rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{badge}</span> : null}
    </div>
  );
}

function OptSelect({ value, onChange, opts, placeholder }: { value: string; onChange: (v: string) => void; opts: Opt[]; placeholder: string }) {
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent className="max-h-72">{opts.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export function SubmitDialog({ lead, onClose }: { lead: CrmLead; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const send = useMutation({
    mutationFn: () => crmRpc("crm_submit_for_approval", { _lead: lead.id, _note: note.trim() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["crm"] }); toast.success("Sent to leadership"); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not send")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Send to leadership</DialogTitle><DialogDescription>They will see the accepted proposal and the contract draft.</DialogDescription></DialogHeader>
        <FormField label="Message" optional><Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything leadership should know" /></FormField>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => send.mutate()} disabled={send.isPending}><Send className="mr-1.5 h-4 w-4" /> Send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Leadership decision on the deal (the approval engine applies it). Full screen (owner 15-Dec): the whole deal in
 *  one view — who sent it and why, proposal and value, then per site the client overview with the billing-vs-salary
 *  table per role and the margin — and Approve / Send back fixed at the bottom. */
export function DecideDialog({ requestId, company, onClose }: { requestId: string; company: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const reqQ = useQuery({
    queryKey: ["crm", "deal-approval", requestId],
    queryFn: async () => {
      const { data, error } = await db.from("approval_requests").select("id, workflow_key, entity_id, reason, payload, requested_by, created_at").eq("id", requestId).maybeSingle();
      if (error) throw new Error(error.message);
      let by: string | null = null;
      if (data?.requested_by) by = (await db.from("candidates").select("full_name").eq("id", data.requested_by).maybeSingle()).data?.full_name ?? null;
      return data ? { ...data, by } : null;
    },
  });
  const decide = useMutation({
    mutationFn: async (d: "approve" | "reject") => {
      const { data, error } = await supabase.rpc("approval_decide" as never, { _id: requestId, _decision: d, _note: note.trim() } as never);
      if (error) throw new Error(error.message);
      return String(data);
    },
    onSuccess: (res) => {
      // The deal page first (stage, contract card, next step), then everything else the approval switched on.
      void qc.invalidateQueries({ queryKey: ["crm"] }).then(() => qc.invalidateQueries());
      if (res === "approved" || res === "next_step") celebrateApproval("request");
      toast.success(res === "approved" ? "Approved — the contract is live and recruitment has the openings" : res === "next_step" ? "Approved — sent to the next approver" : "Sent back to the rep");
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const r = reqQ.data;
  const p = (r?.payload ?? {}) as { quote_no?: string; version?: number; monthly_total?: number; lines?: { quantity: number }[]; lead_from?: string; contracts?: { site?: string; details_missing?: string[] }[] };
  const people = (p.lines ?? []).reduce((t, l) => t + (Number(l.quantity) || 0), 0);
  const overview = r ? approvalContractIds(r) : null;
  const toFill = [...new Set((p.contracts ?? []).flatMap((x) => x.details_missing ?? []))];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-workspace="" className="max-h-[94vh] overflow-y-auto">
        <DialogHeader>
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Approve this deal</div>
          <DialogTitle className="text-2xl">{company}</DialogTitle>
          <DialogDescription>Approving makes the client, the site and the contract live, marks the deal Won (recorded against the sales person who closed it) and sends the job openings to recruitment.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            ["Lead from", p.lead_from || r?.by || "…"],
            ["Proposal", p.quote_no ? `${p.quote_no}${p.version ? ` · v${p.version}` : ""}` : "—"],
            ["Agreed value", p.monthly_total != null ? `${inr(Number(p.monthly_total) || 0)} / month` : "—"],
            ["People", people ? String(people) : "—"],
          ].map(([k, v]) => (
            <div key={k} className="rounded-[var(--r-inner)] bg-secondary/60 px-4 py-3">
              <div className="text-xs text-muted-foreground">{k}</div>
              <div className="mt-0.5 truncate text-sm font-semibold">{v}</div>
            </div>
          ))}
        </div>
        {r?.reason ? <p className="rounded-[var(--r-inner)] border border-border px-4 py-2 text-sm"><span className="text-muted-foreground">Message: </span>{r.reason}</p> : null}
        {toFill.length ? <p className="rounded-[var(--r-inner)] bg-secondary/60 px-4 py-2 text-xs text-muted-foreground">Client details still missing: {toFill.join(", ")}</p> : null}
        {overview ? <ContractOverview ids={overview.ids} /> : <div className="h-40 animate-pulse rounded-[var(--r-card)] bg-muted/40" />}
        <div className="sticky -bottom-6 z-20 -mx-6 -mb-6 mt-2 flex flex-wrap items-center gap-3 border-t border-border px-6 py-3 shadow-[0_-12px_30px_-18px_rgb(0_0_0_/_0.35)]" style={{ background: "var(--card)" }}>
          <div className="min-w-[16rem] flex-1">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Message — needed to send back (what should the rep change?)" aria-label="Message" className="h-10 rounded-full" />
          </div>
          <Button variant="outline" data-no-confirm="true" onClick={() => decide.mutate("reject")} disabled={!note.trim() || decide.isPending}><X className="mr-1 h-4 w-4" /> Send back</Button>
          <Button onClick={() => decide.mutate("approve")} disabled={decide.isPending || !r}><CheckCircle2 className="mr-1 h-4 w-4" /> Approve deal</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Finish a new client site of a deal (owner 15-Dec): the same 8-step client form as the Clients page, opened from
 * the deal. Saved through `crm_save_client_setup` (organisation, code and status stay fixed — approval switches the
 * site on). Every detail is needed before the deal can go to leadership (owner 30-Dec); `onComplete` runs when none is left.
 */
export function DealClientSetupDialog({ unitId, onClose, onComplete }: { unitId: string; onClose: () => void; onComplete?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["crm", "setup-unit", unitId],
    queryFn: () => crmRpc<UnitRow & { _gst_option?: string | null }>("crm_setup_unit", { _unit: unitId }),
    staleTime: 0,
  });
  useEffect(() => { if (q.error) { toast.error(errorText(q.error, "Could not open the client")); onClose(); } }, [q.error, onClose]);
  const unit = useMemo<Unit | null>(() => (q.data ? rowToUnit(q.data) : null), [q.data]);
  if (!unit) return null;
  return (
    <UnitFormDialog
      open
      dealSetup
      dealGstRequired={(q.data?._gst_option ?? "csgst") !== "none"}
      editing={unit}
      units={[]}
      onOpenChange={(o) => { if (!o) onClose(); }}
      onSubmit={async (data) => {
        try {
          const missing = await crmRpc<string[]>("crm_save_client_setup", { _unit: unitId, _row: unitToRow(data) });
          void qc.invalidateQueries({ queryKey: ["crm"] });
          if (missing?.length) toast.warning(`Saved. Still needed: ${missing.join(", ")}`);
          else { toast.success("Client details complete"); onComplete?.(); }
          return { error: null, id: null };
        } catch (e) {
          return { error: errorText(e, "Could not save the client details"), id: null };
        }
      }}
    />
  );
}
