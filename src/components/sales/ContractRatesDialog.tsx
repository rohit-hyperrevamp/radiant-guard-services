import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FormField } from "@/components/FormField";
import { GuidedForm, useGuidedFormCloseGuard, type GuidedFormStep } from "@/components/GuidedForm";
import { StateSelect } from "@/components/StateSelect";
import { fetchOpts, fetchBranches, OptSelect, useOfficePeople } from "@/components/sales/deal-options";
import { linesFromNeeds, linesFromQuote, linesMissing, linesPayload, RatesEditor, type EditLine } from "@/components/sales/RatesEditor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { crmRpc, inr, type CrmLead, type CrmQuote, type CrmQuoteLine, type CrmRequirement, type DealDraft } from "@/lib/crm";
import { proposalTotal } from "@/lib/crm-proposal";
import { clientSetupMissing } from "@/lib/deal-client-setup";
import { pickEsicBranchId } from "@/lib/esic-auto-map";
import { errorText } from "@/lib/form-copy";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

type Office = {
  billing_name: string; billing_address1: string; billing_city: string; billing_state: string; billing_pincode: string; gst_number: string; gst_type: string;
  branch_id: string; esic_branch_id: string; client_type: string; hr_executive_id: string; payroll_manager_id: string; salary_slip_required: boolean | null;
};
type UnitRow = Partial<Record<keyof Office, unknown>> & { name?: string; code?: string };
const officeOf = (r: UnitRow | undefined): Office => {
  const t = (k: keyof Office) => String(r?.[k] ?? "");
  return {
    billing_name: t("billing_name"), billing_address1: t("billing_address1"), billing_city: t("billing_city"), billing_state: t("billing_state"), billing_pincode: t("billing_pincode"),
    gst_number: t("gst_number"), gst_type: t("gst_type"), branch_id: t("branch_id"), esic_branch_id: t("esic_branch_id"), client_type: t("client_type"), hr_executive_id: t("hr_executive_id"),
    payroll_manager_id: t("payroll_manager_id"), salary_slip_required: (r?.salary_slip_required as boolean | null | undefined) ?? null,
  };
};
const CLIENT_TYPES = ["Unit", "Bank", "Miscellaneous"];

/**
 * Step 3 of a deal in one window: contract dates → what the office needs → people and rates. Each page is saved when you move on,
 * and the next page opens only when this one is complete.
 */
export function ContractRatesDialog({ lead, quote, quoteLines, needs, drafts, onClose, onSaved, onFullForm }: {
  lead: CrmLead; quote: CrmQuote | null; quoteLines: CrmQuoteLine[]; needs: CrmRequirement[];
  /** This deal's contracts, one per site. */
  drafts: DealDraft[]; onClose: () => void; /** `same` = nothing the client sees changed, so the client's answer stays. */ onSaved: (same: boolean) => void; onFullForm: (unitId: string) => void;
}) {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const first = drafts[0]!;
  const windows = useQuery({ queryKey: ["crm", "payroll-windows"], queryFn: () => fetchOpts("payroll_windows", "label"), enabled: session });
  const branches = useQuery({ queryKey: ["crm", "branches"], queryFn: fetchBranches, enabled: session });
  const esic = useQuery({
    queryKey: ["admin", "esic-branches", "enabled"], enabled: session,
    queryFn: async () => {
      const { data, error } = await supabase.from("esic_branches").select("id, location, esic_code, enabled").order("location");
      if (error) throw error;
      return (data ?? []).filter((b) => b.enabled !== false);
    },
  });

  const who = useOfficePeople();

  const [terms, setTerms] = useState({ start: first.start_date ?? "", end: first.end_date ?? "", window: first.payroll_window_id ?? "", gst: first.gst_option || "csgst" });
  const gstNeeded = terms.gst !== "none";
  // Only clients that are not live yet; a site that already works with us keeps its own details.
  const units = useMemo(() => drafts.filter((d) => d.unit_id && d.unit_status !== "active").map((d) => ({ id: d.unit_id!, name: d.unit_name ?? "", code: d.unit_code ?? "" })), [drafts]);
  const saved = useQuery({
    queryKey: ["crm", "setup-units", units.map((u) => u.id).join()], enabled: session && units.length > 0, staleTime: 0,
    queryFn: () => Promise.all(units.map((u) => crmRpc<UnitRow>("crm_setup_unit", { _unit: u.id }))),
  });
  const [edits, setEdits] = useState<Record<string, Partial<Office>>>({});
  const office = units.map((u, i) => {
    const o = { ...officeOf(saved.data?.[i]), ...edits[u.id] };
    if (!o.esic_branch_id && edits[u.id]?.esic_branch_id === undefined) o.esic_branch_id = pickEsicBranchId(esic.data ?? [], o.billing_city, o.billing_state) ?? "";
    return o;
  }).map((o, _i, all) => {
    // Our office is asked once for every site: a site still blank takes what the box shows.
    const a = all[0]!;
    return { ...o, branch_id: o.branch_id || a.branch_id, client_type: o.client_type || a.client_type, hr_executive_id: o.hr_executive_id || a.hr_executive_id, payroll_manager_id: o.payroll_manager_id || a.payroll_manager_id, salary_slip_required: o.salary_slip_required ?? a.salary_slip_required };
  });
  // The people looking after the client are chosen once, for every site of the deal.
  const setOffice = (id: string, p: Partial<Office>) => setEdits((all) => ({ ...all, [id]: { ...all[id], ...p } }));
  const setAll = (p: Partial<Office>) => units.forEach((u) => setOffice(u.id, p));
  const officeMissing = [...new Set(office.flatMap((o) => clientSetupMissing({
    branchId: o.branch_id, billingName: o.billing_name, billingAddress1: o.billing_address1, billingPincode: o.billing_pincode, billingState: o.billing_state, gstPayable: !!o.gst_number || o.gst_type === "Unregistered", gstType: o.gst_type,
    gstNumber: o.gst_number, esicBranchId: o.esic_branch_id, clientType: o.client_type, hrExecutiveId: o.hr_executive_id, payrollManagerId: o.payroll_manager_id, salarySlipRequired: o.salary_slip_required,
  }, gstNeeded)))];

  const [rows, setRows] = useState<EditLine[]>(() => (quoteLines.length ? linesFromQuote(quoteLines) : linesFromNeeds(needs, first.site_name)));
  const sites = drafts.map((d) => ({ site_name: d.site_name, label: d.unit_name || d.site_name || lead.company_name }));
  // One site: every role belongs to it, whatever an older note said.
  const lines = sites.length === 1 ? rows.map((r) => ({ ...r, site_name: sites[0]!.site_name })) : rows;
  const [validUntil, setValidUntil] = useState(quote?.valid_until ?? "");
  const [notes, setNotes] = useState(quote?.notes ?? "");
  const total = proposalTotal(lines.map((l) => ({ designation_label: "", site_name: "", shift_hours: 0, quantity: Number(l.quantity) || 0, billing_rate: Number(l.billing_rate) || 0 })));

  const missing: Record<string, string> = {
    contract: !terms.start ? "Choose the start date" : terms.end && terms.end < terms.start ? "The end date is before the start date" : !terms.window ? "Choose the payroll window" : "",
    office: !units.length ? "" : saved.isLoading ? "Loading the client" : officeMissing.length ? `Still needed: ${officeMissing.join(", ")}` : "",
    rates: linesMissing(lines) || (sites.length > 1 && sites.some((s) => !lines.some((l) => l.site_name.trim().toLowerCase() === s.site_name.trim().toLowerCase())) ? "Add a role for every site" : ""),
  };
  const steps: GuidedFormStep[] = [
    { key: "contract", label: "Contract", caption: "Dates, payroll window and GST" },
    ...(units.length ? [{ key: "office", label: "Billing and office", caption: "Where the bill goes, and who looks after it" }] : []),
    { key: "rates", label: "People and rates", caption: "How many people, and the rate of each role" },
  ];
  const [step, setStep] = useState(() => (missing.contract ? "contract" : units.length && drafts.some((d) => d.setup_missing?.length) ? "office" : "rates"));
  const at = steps.findIndex((s) => s.key === step);

  const savePage = useMutation({
    mutationFn: async (key: string) => {
      if (key === "contract") await crmRpc("crm_save_deal_contract", { _lead: lead.id, _terms: { start_date: terms.start, end_date: terms.end || null, payroll_window_id: terms.window, gst_option: terms.gst } });
      if (key === "office") await crmRpc("crm_save_deal_contract", { _lead: lead.id, _terms: {}, _units: units.map((u, i) => ({ unit_id: u.id, ...office[i] })), _checked: true });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["crm"] }),
    onError: (e) => toast.error(errorText(e, "Could not save")),
  });
  const save = useMutation({
    mutationFn: () => crmRpc<string>("crm_save_proposal", { _lead: lead.id, _quote: quote?.status === "draft" ? quote.id : null, _lines: linesPayload(lines), _valid_until: validUntil || null, _notes: notes }),
    onSuccess: async (id) => {
      const same = !!quote && quote.status !== "draft" && id === quote.id;
      await qc.invalidateQueries({ queryKey: ["crm"] });
      toast.success(same ? "Saved. The price for the client is the same" : "Contract and rates saved");
      onSaved(same);
    },
    onError: (e) => toast.error(errorText(e, "Could not save the rates")),
  });
  /** Forward only through complete pages; back is always free. */
  const go = async (key: string) => {
    const to = steps.findIndex((s) => s.key === key);
    if (to <= at) return setStep(key);
    const stop = steps.slice(at, to).find((s) => missing[s.key]);
    if (stop) { if (stop.key !== step) setStep(stop.key); toast.warning(missing[stop.key]!); return; }
    try { await savePage.mutateAsync(step); setStep(key); } catch { /* told above */ }
  };
  const closeGuard = useGuidedFormCloseGuard(onClose);
  useEffect(() => { if (saved.error) toast.error(errorText(saved.error, "Could not open the client details")); }, [saved.error]);

  return (
    <Dialog open onOpenChange={closeGuard.onOpenChange}>
      <DialogContent className="p-0">
        <DialogHeader className="sr-only">
          <DialogTitle>Contract and rates</DialogTitle>
          <DialogDescription>{lead.company_name}: contract dates, billing and office details, people and rates.</DialogDescription>
        </DialogHeader>
        <GuidedForm closeGuardRef={closeGuard.ref} title="Contract and rates" steps={steps} stepKey={step} onStepChange={(k) => void go(k)} isStepComplete={(k) => !missing[k]}
          onCancel={onClose} entityLabel="contract and rates" saving={save.isPending || savePage.isPending} submitLabel="Save and continue" submitConfirms
          onSubmit={() => { const stop = steps.find((s) => missing[s.key]); if (stop) { setStep(stop.key); toast.warning(missing[stop.key]!); } else save.mutate(); }}>
          {step === "contract" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Contract start" required><Input type="date" value={terms.start} onChange={(e) => setTerms({ ...terms, start: e.target.value })} /></FormField>
              <FormField label="Contract end" optional><Input type="date" min={terms.start || undefined} value={terms.end} onChange={(e) => setTerms({ ...terms, end: e.target.value })} /></FormField>
              <FormField label="Payroll window" required hint="The days each month is counted from and to."><OptSelect value={terms.window} onChange={(window) => setTerms({ ...terms, window })} opts={windows.data ?? []} placeholder="Choose" /></FormField>
              <FormField label="GST" required>
                <Select value={terms.gst} onValueChange={(gst) => setTerms({ ...terms, gst })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="csgst">By state (CGST + SGST or IGST)</SelectItem>
                    {terms.gst === "igst" ? <SelectItem value="igst">By state (saved earlier)</SelectItem> : null}
                    <SelectItem value="igst_always">Always IGST</SelectItem><SelectItem value="none">No GST</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            </div>
          ) : null}

          {step === "office" ? (
            saved.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
              <div className="space-y-6">
                {units.map((u, i) => {
                  const o = office[i]!;
                  const set = (k: keyof Office) => (e: React.ChangeEvent<HTMLInputElement>) => setOffice(u.id, { [k]: e.target.value });
                  return (
                    <section key={u.id} aria-label={u.name} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                        <h4 className="text-sm font-semibold">Bill to{units.length > 1 ? ` (${u.name})` : ""}</h4>
                        <Button type="button" size="sm" variant="ghost" data-no-confirm="true" onClick={() => onFullForm(u.id)}>{u.code}: open the full client form</Button>
                      </div>
                      <FormField label="Name on the bill" required className="sm:col-span-2"><Input value={o.billing_name} onChange={set("billing_name")} /></FormField>
                      <FormField label="Billing address" required className="sm:col-span-2"><Input value={o.billing_address1} onChange={set("billing_address1")} /></FormField>
                      <FormField label="City"><Input value={o.billing_city} onChange={set("billing_city")} /></FormField>
                      <FormField label="State" required><StateSelect value={o.billing_state} onChange={(billing_state) => setOffice(u.id, { billing_state })} /></FormField>
                      <FormField label="Pincode" required><Input inputMode="numeric" maxLength={6} value={o.billing_pincode} onChange={(e) => setOffice(u.id, { billing_pincode: e.target.value.replace(/\D/g, "") })} /></FormField>
                      <div className="space-y-2">
                        <FormField label="GSTIN" required={gstNeeded && o.gst_type !== "Unregistered"} optional={!gstNeeded}><Input maxLength={15} disabled={o.gst_type === "Unregistered"} value={o.gst_number} onChange={(e) => setOffice(u.id, { gst_number: e.target.value.toUpperCase().replace(/\s/g, "") })} /></FormField>
                        {gstNeeded ? (
                          <label className="flex min-h-8 items-center gap-2 text-sm">
                            <Checkbox checked={o.gst_type === "Unregistered"} onCheckedChange={(v) => setOffice(u.id, v === true ? { gst_type: "Unregistered", gst_number: "" } : { gst_type: "Regular" })} />
                            Client has no GST number
                          </label>
                        ) : null}
                      </div>
                      <FormField label="ESIC branch" required><OptSelect value={o.esic_branch_id} onChange={(esic_branch_id) => setOffice(u.id, { esic_branch_id })} placeholder="Choose" opts={(esic.data ?? []).map((b) => ({ id: b.id, label: [b.location, b.esic_code].filter(Boolean).join(" · ") }))} /></FormField>
                    </section>
                  );
                })}
                <section aria-label="Our office" className="grid grid-cols-1 gap-4 border-t border-border pt-5 sm:grid-cols-2">
                  <h4 className="text-sm font-semibold sm:col-span-2">Our office{units.length > 1 ? " (for all sites)" : ""}</h4>
                  <FormField label="Our branch" required><OptSelect value={office[0]!.branch_id} onChange={(branch_id) => setAll({ branch_id })} opts={(branches.data ?? []).map((b) => ({ id: b.id, label: b.name }))} placeholder="Choose" /></FormField>
                  <FormField label="Client type" required><OptSelect value={office[0]!.client_type} onChange={(client_type) => setAll({ client_type })} opts={[...new Set([...CLIENT_TYPES, office[0]!.client_type].filter(Boolean))].map((t) => ({ id: t, label: t }))} placeholder="Choose" /></FormField>
                  <FormField label="HR executive" required><OptSelect value={office[0]!.hr_executive_id} onChange={(hr_executive_id) => setAll({ hr_executive_id })} opts={who(["hr", "hr_executive"])} placeholder="Choose" /></FormField>
                  <FormField label="Payroll manager" required><OptSelect value={office[0]!.payroll_manager_id} onChange={(payroll_manager_id) => setAll({ payroll_manager_id })} opts={who(["hr", "payroll"])} placeholder="Choose" /></FormField>
                  <FormField label="Give salary slips?" required>
                    <OptSelect value={office[0]!.salary_slip_required == null ? "" : office[0]!.salary_slip_required ? "yes" : "no"} onChange={(v) => setAll({ salary_slip_required: v === "yes" })} opts={[{ id: "yes", label: "Yes" }, { id: "no", label: "No" }]} placeholder="Choose" />
                  </FormField>
                  <p className="text-[13px] text-muted-foreground sm:col-span-2">PF, ESIC, PT, LWF and paid holidays start with the normal settings. To change them, open the full client form.</p>
                </section>
              </div>
            )
          ) : null}

          {step === "rates" ? (
            <div className="space-y-5">
              {quote?.status === "changes" && quote.client_response_note ? <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm"><b>The client asked:</b> {quote.client_response_note}</p> : null}
              <RatesEditor rows={lines} onChange={setRows} sites={sites} />
              <div className="flex items-baseline justify-between rounded-2xl bg-secondary/60 px-4 py-3 text-sm"><span>Total per month, before GST</span><b className="text-lg tabular-nums">{inr(total)}</b></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Valid until" optional><Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></FormField>
                <FormField label="Note on the proposal" optional><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
              </div>
            </div>
          ) : null}
        </GuidedForm>
      </DialogContent>
    </Dialog>
  );
}
