import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Receipt, Star, Trash2 } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/FormField";
import { confirmAction } from "@/components/ConfirmProvider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/form-copy";
import { gstinStateCode, gstinStateName, isValidGstin } from "@/lib/gstin";
import { logActivity } from "@/lib/activity-log";

/**
 * Radiant's own GST numbers, one per state. They live on the GST billing branches — the rows every
 * invoice reads (`resolveGstBillingBranch`: the client's state, else the default) — so a change here
 * reaches invoices, arrears invoices and prints at once. The default one is also the company GSTIN.
 */
type Row = {
  id: string; code: string; name: string; gstin: string; stateName: string;
  registeredAddress: string; corporateAddress: string; isBilling: boolean; isDefault: boolean;
};
type Draft = { branchId: string; gstin: string; registeredAddress: string; corporateAddress: string; isDefault: boolean };

const QK = ["company-gst-registrations"];

async function loadRows(): Promise<Row[]> {
  const { data, error } = await supabase
    .from("branches")
    .select("id, code, name, gstin, gst_state_name, registered_address, corporate_address, is_gst_billing_branch, is_gst_default" as never)
    .order("name");
  if (error) throw error;
  return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => ({
    id: String(r.id), code: String(r.code ?? ""), name: String(r.name ?? ""), gstin: String(r.gstin ?? ""),
    stateName: String(r.gst_state_name ?? ""), registeredAddress: String(r.registered_address ?? ""),
    corporateAddress: String(r.corporate_address ?? ""), isBilling: !!r.is_gst_billing_branch, isDefault: !!r.is_gst_default,
  }));
}

export function CompanyGstRegistrations({ companyPan }: { companyPan?: string | null }) {
  const qc = useQueryClient();
  const { data: rows = [], isLoading } = useQuery({ queryKey: QK, queryFn: loadRows });
  const registrations = useMemo(
    () => rows.filter((r) => r.isBilling).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.stateName.localeCompare(b.stateName)),
    [rows],
  );
  const otherBranches = rows.filter((r) => !r.isBilling);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [adding, setAdding] = useState(false);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: QK });
    void qc.invalidateQueries({ queryKey: ["gst-billing-branches"] });
    void qc.invalidateQueries({ queryKey: ["org_settings"] });
    void qc.invalidateQueries({ queryKey: ["branches"] });
  };

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      const state = gstinStateName(d.gstin);
      const { error } = await supabase.rpc("company_gst_registration_save" as never, {
        _branch_id: d.branchId, _gstin: d.gstin.trim().toUpperCase(), _state_name: state,
        _registered_address: d.registeredAddress, _corporate_address: d.corporateAddress, _is_default: d.isDefault,
      } as never);
      if (error) throw error;
      void logActivity({ module: "Company Settings", action: "update", entityType: "gst_registration", entityId: d.branchId, entityLabel: `${state} ${d.gstin}`, details: { gstin: d.gstin, state, isDefault: d.isDefault } });
    },
    onSuccess: () => { toast.success("GST number saved — invoices use it from now on"); setDraft(null); setAdding(false); refresh(); },
    onError: (e) => toast.error(errorText(e, "Could not save the GST number")),
  });
  const remove = useMutation({
    mutationFn: async (r: Row) => {
      const { error } = await supabase.rpc("company_gst_registration_remove" as never, { _branch_id: r.id } as never);
      if (error) throw error;
      void logActivity({ module: "Company Settings", action: "delete", entityType: "gst_registration", entityId: r.id, entityLabel: `${r.stateName} ${r.gstin}` });
    },
    onSuccess: () => { toast.success("GST number removed — that state now bills under the default"); setDraft(null); refresh(); },
    onError: (e) => toast.error(errorText(e, "Could not remove the GST number")),
  });

  const askRemove = async (r: Row) => {
    const ok = await confirmAction({
      title: `Remove the ${r.stateName} GST number?`,
      description: `${r.gstin} is no longer used. Clients in ${r.stateName} are billed under the default GST number from now on.`,
      confirmText: `Remove ${r.stateName}`,
      destructive: true,
    });
    if (ok) remove.mutate(r);
  };

  const problem = (d: Draft): string | null => {
    const g = d.gstin.trim().toUpperCase();
    if (!d.branchId) return "Choose the branch this GST number bills from.";
    if (!isValidGstin(g)) return "Enter the 15-character GST number (e.g. 27AAECR2832A1ZT).";
    if (!gstinStateName(g)) return `State code ${gstinStateCode(g)} is not a GST state.`;
    if (companyPan && g.slice(2, 12) !== companyPan.trim().toUpperCase()) return `This GST number does not carry the company PAN ${companyPan}.`;
    const clash = registrations.find((r) => r.id !== d.branchId && r.stateName.toLowerCase() === gstinStateName(g).toLowerCase());
    if (clash) return `There is already a GST number for ${clash.stateName} (${clash.gstin}).`;
    return null;
  };

  const editor = (d: Draft, isNew: boolean) => {
    const err = d.gstin ? problem(d) : null;
    const current = rows.find((r) => r.id === d.branchId);
    return (
      <div className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3">
        {isNew ? (
          <FormField label="Branch it bills from" required>
            <Select value={d.branchId || undefined} onValueChange={(branchId) => setDraft({ ...d, branchId })}>
              <SelectTrigger><SelectValue placeholder="Choose a branch…" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {otherBranches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} ({b.code})</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="GST number" required error={err}>
            <Input value={d.gstin} maxLength={15} onChange={(e) => setDraft({ ...d, gstin: e.target.value.toUpperCase().replace(/\s/g, "") })} placeholder="27AAECR2832A1ZT" />
          </FormField>
          <FormField label="State (from the GST number)">
            <Input value={gstinStateName(d.gstin) ? `${gstinStateName(d.gstin)} · ${gstinStateCode(d.gstin)}` : ""} readOnly placeholder="Fills in from the first two digits" />
          </FormField>
        </div>
        <FormField label="Registered address for this GST number">
          <Textarea rows={2} value={d.registeredAddress} onChange={(e) => setDraft({ ...d, registeredAddress: e.target.value })} />
        </FormField>
        <FormField label="Corporate address" optional>
          <Textarea rows={2} value={d.corporateAddress} onChange={(e) => setDraft({ ...d, corporateAddress: e.target.value })} />
        </FormField>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={d.isDefault} disabled={!!current?.isDefault} onChange={(e) => setDraft({ ...d, isDefault: e.target.checked })} />
          Default — used for clients in states with no GST number of ours, and shown as the company GSTIN
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          {!isNew && current && !current.isDefault ? (
            <Button type="button" variant="ghost" className="mr-auto text-destructive" disabled={remove.isPending} onClick={() => void askRemove(current)}>
              <Trash2 className="mr-1 h-4 w-4" /> Remove
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => { setDraft(null); setAdding(false); }}>Cancel</Button>
          <Button type="button" disabled={!!problem(d) || save.isPending} onClick={() => save.mutate(d)}>
            {save.isPending ? "Saving…" : isNew ? "Add GST number" : "Save changes"}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <section className="modern-form-section">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/15 text-accent">
          <Receipt className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-base font-semibold">GST numbers ({registrations.length})</div>
          <div className="text-sm text-muted-foreground">
            One per state. An invoice uses the GST number of the client's state, else the default — change one here and every invoice follows.
          </div>
        </div>
        {!adding && !draft ? (
          <Button type="button" size="sm" variant="outline" onClick={() => { setAdding(true); setDraft({ branchId: "", gstin: "", registeredAddress: "", corporateAddress: "", isDefault: false }); }}>
            <Plus className="mr-1 h-4 w-4" /> Add GST number
          </Button>
        ) : null}
      </div>

      {adding && draft ? <div className="mb-3">{editor(draft, true)}</div> : null}

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : registrations.length === 0 ? (
        <p className="text-sm text-muted-foreground">No GST numbers yet.</p>
      ) : (
        <div className="grid gap-2">
          {registrations.map((r) => (
            <div key={r.id}>
              {draft && !adding && draft.branchId === r.id ? editor(draft, false) : (
                <div className="flex items-center gap-3 rounded-xl border border-border px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {r.stateName}
                      <span className="text-xs text-muted-foreground">· {gstinStateCode(r.gstin)} · {r.name}</span>
                      {r.isDefault ? <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] text-accent"><Star className="h-3 w-3" /> Default</span> : null}
                    </div>
                    <div className="font-mono text-sm">{r.gstin}</div>
                    {r.registeredAddress ? <div className="truncate text-xs text-muted-foreground" title={r.registeredAddress}>{r.registeredAddress}</div> : null}
                  </div>
                  <Button type="button" size="sm" variant="outline" aria-label={`Edit ${r.stateName} GST number`} disabled={!!draft} onClick={() => setDraft({ branchId: r.id, gstin: r.gstin, registeredAddress: r.registeredAddress, corporateAddress: r.corporateAddress, isDefault: r.isDefault })}>
                    Edit
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
