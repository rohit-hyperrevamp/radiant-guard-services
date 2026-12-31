// New prospect on one page: company, site and contact together, one button. The organisation and client are made
// switched off (crm_create_prospect); leadership's approval switches them on.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/FormField";
import { Picker } from "@/components/OrgUnitChain";
import { StateSelect } from "@/components/StateSelect";
import { fetchBranches, OptSelect } from "@/components/sales/deal-options";
import { OwnerSelect } from "@/components/sales/sales-ui";
import { crmRpc, LEAD_SOURCES } from "@/lib/crm";
import { similarOrgs, type OrgOpt, type UnitOpt } from "@/lib/crm-orgs";
import { errorText } from "@/lib/form-copy";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

const NEW_SITE = "";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const pin = (v: string) => v.replace(/\D/g, "").slice(0, 6);

export function NewProspectDialog({ viewAll, meId, onClose, onSaved }: { viewAll: boolean; meId: string | null; onClose: () => void; onSaved: (leadId: string) => void }) {
  const qc = useQueryClient();
  const session = useHasSupabaseSession();
  const orgs = useQuery({ queryKey: ["crm", "org-options"], queryFn: () => crmRpc<OrgOpt[]>("crm_org_options"), enabled: session });
  const branches = useQuery({ queryKey: ["crm", "branches"], queryFn: fetchBranches, enabled: session });
  const [isNew, setIsNew] = useState(true);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [org, setOrg] = useState({ name: "", gstin: "", pan: "", address: "", city: "", state: "", pincode: "" });
  const units = useQuery({ queryKey: ["crm", "unit-options", customerId], queryFn: () => crmRpc<UnitOpt[]>("crm_unit_options", { _customer: customerId }), enabled: session && !isNew && !!customerId });
  const freeSites = (units.data ?? []).filter((u) => !u.has_active_contract);
  const [unitId, setUnitId] = useState<string>(NEW_SITE);
  const [site, setSite] = useState({ name: "", address: "", city: "", state: "", pincode: "", branch_id: "" });
  const [sameAddress, setSameAddress] = useState(true);
  const [contact, setContact] = useState({ contact_name: "", contact_title: "", contact_phone: "", contact_email: "", source: "", notes: "" });
  const [ownerPick, setOwner] = useState<string | null>(null);
  const owner = ownerPick ?? meId;
  const [interested, setInterested] = useState(false);

  const picked = (orgs.data ?? []).find((o) => o.id === customerId) ?? null;
  const similar = useMemo(() => (isNew ? similarOrgs(org.name, orgs.data ?? []) : []), [isNew, org.name, orgs.data]);
  const existingSite = !isNew && unitId ? freeSites.find((u) => u.id === unitId) ?? null : null;
  const siteName = existingSite?.name ?? (site.name.trim() || (isNew ? org.name.trim() : ""));
  const place = isNew && sameAddress ? org : site;
  const email = contact.contact_email.trim();
  const missing = [
    isNew ? (org.name.trim().length > 1 ? "" : "company name") : customerId ? "" : "company",
    siteName.length > 1 ? "" : "site name",
    contact.contact_name.trim() ? "" : "contact person",
    contact.contact_phone.trim() || email ? "" : "phone or email",
    email && !EMAIL.test(email) ? "a correct email" : "",
  ].filter(Boolean);

  const save = useMutation({
    mutationFn: async () => {
      const at = existingSite ? { address: "", city: "", state: "", pincode: "" } : { address: place.address, city: place.city, state: place.state, pincode: place.pincode };
      const id = String(await crmRpc<string>("crm_create_prospect", {
        _lead: { ...contact, company_name: siteName, ...at, gstin: isNew ? org.gstin : "", owner_id: owner ?? "" },
        _org: isNew ? { new: org } : { customer_id: customerId },
        _sites: [existingSite ? { site_name: "", unit_id: existingSite.id } : { site_name: "", new: { name: siteName, ...at, branch_id: site.branch_id || null } }],
      }));
      // The prospect is saved; if only the answer fails it is asked again on its page.
      const answered = interested ? await crmRpc("crm_review_lead", { _lead: id, _accepted: true, _reason: "" }).then(() => true, () => false) : false;
      return { id, answered };
    },
    onSuccess: async ({ id, answered }) => {
      await qc.invalidateQueries({ queryKey: ["crm"] });
      toast.success(answered ? "Prospect added. Next: contract and rates." : "Prospect added");
      onSaved(id);
    },
    onError: (e) => toast.error(errorText(e, "Could not save the prospect")),
  });

  const twoWay = (on: boolean) => cn("h-11 flex-1 rounded-full px-4 text-sm font-medium transition-colors", on ? "bg-card text-foreground shadow-sm" : "text-muted-foreground");
  const section = "space-y-3 rounded-2xl border border-border/70 p-4";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-workspace="" className="overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New prospect</DialogTitle>
          <DialogDescription>Company, site and contact on one page.</DialogDescription>
        </DialogHeader>
        <form id="new-prospect" className="grid grid-cols-1 gap-4 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (missing.length) toast.warning(`Still needed: ${missing.join(", ")}`); else if (!save.isPending) save.mutate(); }}>
          <div className="min-w-0 space-y-4">
          <section className={section} aria-label="Company">
            <h3 className="text-base font-semibold">1. Company</h3>
            <div className="flex rounded-full bg-muted p-1">
              <button type="button" data-no-pill aria-pressed={isNew} className={twoWay(isNew)} onClick={() => { setIsNew(true); setUnitId(NEW_SITE); }}>New company</button>
              <button type="button" data-no-pill aria-pressed={!isNew} className={twoWay(!isNew)} onClick={() => setIsNew(false)}>Works with us already</button>
            </div>
            {isNew ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="Company name" required className="sm:col-span-2"><Input value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} /></FormField>
                {similar.length ? (
                  <div className="rounded-xl bg-amber-500/10 p-3 text-xs sm:col-span-2">
                    <p className="font-medium">Is it one of these? Then tap it.</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {similar.map((o) => (
                        <button key={o.id} type="button" className="min-h-9 rounded-full border border-border bg-card px-3 text-left" onClick={() => { setIsNew(false); setCustomerId(o.id); setUnitId(NEW_SITE); }}>{o.name}</button>
                      ))}
                    </div>
                  </div>
                ) : null}
                <FormField label="Address" optional className="sm:col-span-2"><Input value={org.address} onChange={(e) => setOrg({ ...org, address: e.target.value })} /></FormField>
                <FormField label="City" optional><Input value={org.city} onChange={(e) => setOrg({ ...org, city: e.target.value })} /></FormField>
                <FormField label="State" optional><StateSelect value={org.state} onChange={(state) => setOrg({ ...org, state })} /></FormField>
                <FormField label="Pincode" optional><Input inputMode="numeric" value={org.pincode} onChange={(e) => setOrg({ ...org, pincode: pin(e.target.value) })} /></FormField>
                <FormField label="GSTIN" optional><Input value={org.gstin} maxLength={15} onChange={(e) => setOrg({ ...org, gstin: e.target.value.toUpperCase().replace(/\s/g, "") })} /></FormField>
              </div>
            ) : (
              <FormField label="Company" required>
                <Picker items={orgs.data ?? []} value={customerId} onChange={(id) => { setCustomerId(id); setUnitId(NEW_SITE); }} placeholder={orgs.isLoading ? "Loading…" : "Search by name or code"} />
              </FormField>
            )}
          </section>
          <section className={section} aria-label="Site">
            <h3 className="text-base font-semibold">2. Site we will guard</h3>
            {!isNew && freeSites.length ? (
              <FormField label="Site">
                <OptSelect value={unitId || "new"} onChange={(v) => setUnitId(v === "new" ? NEW_SITE : v)} opts={[{ id: "new", label: "New site" }, ...freeSites.map((u) => ({ id: u.id, label: `${u.code} · ${u.name}` }))]} placeholder="Choose" />
              </FormField>
            ) : null}
            {existingSite ? null : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="Site name" required={!isNew} hint={isNew ? "Empty = the company name." : undefined}><Input value={site.name} placeholder={isNew ? org.name || undefined : picked ? `${picked.name} Pune` : undefined} onChange={(e) => setSite({ ...site, name: e.target.value })} /></FormField>
                <FormField label="Our branch" optional><OptSelect value={site.branch_id} onChange={(branch_id) => setSite({ ...site, branch_id })} opts={(branches.data ?? []).map((b) => ({ id: b.id, label: b.name }))} placeholder="Choose" /></FormField>
                {isNew ? (
                  <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2">
                    <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={sameAddress} onChange={(e) => setSameAddress(e.target.checked)} /> Same address as the company
                  </label>
                ) : null}
                {isNew && sameAddress ? null : (
                  <>
                    <FormField label="Site address" optional className="sm:col-span-2"><Input value={site.address} onChange={(e) => setSite({ ...site, address: e.target.value })} /></FormField>
                    <FormField label="City" optional><Input value={site.city} onChange={(e) => setSite({ ...site, city: e.target.value })} /></FormField>
                    <FormField label="State" optional><StateSelect value={site.state} onChange={(state) => setSite({ ...site, state })} /></FormField>
                    <FormField label="Pincode" optional><Input inputMode="numeric" value={site.pincode} onChange={(e) => setSite({ ...site, pincode: pin(e.target.value) })} /></FormField>
                  </>
                )}
              </div>
            )}
          </section>
          </div>
          <div className="min-w-0 space-y-4">
          <section className={section} aria-label="Contact">
            <h3 className="text-base font-semibold">3. Who we talk to</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="Contact person" required><Input value={contact.contact_name} onChange={(e) => setContact({ ...contact, contact_name: e.target.value })} /></FormField>
              <FormField label="Their post" optional><Input value={contact.contact_title} onChange={(e) => setContact({ ...contact, contact_title: e.target.value })} /></FormField>
              <FormField label="Phone" hint="Phone or email is needed."><Input inputMode="tel" value={contact.contact_phone} onChange={(e) => setContact({ ...contact, contact_phone: e.target.value })} /></FormField>
              <FormField label="Email" hint="The proposal goes here." error={email !== "" && !EMAIL.test(email) && "Check the email"}><Input type="email" value={contact.contact_email} onChange={(e) => setContact({ ...contact, contact_email: e.target.value })} /></FormField>
              <FormField label="Where did it come from?" optional><OptSelect value={contact.source} onChange={(source) => setContact({ ...contact, source })} opts={LEAD_SOURCES.map((x) => ({ id: x, label: x }))} placeholder="Choose" /></FormField>
              <FormField label="Sales person"><OwnerSelect value={owner} onChange={setOwner} disabled={!viewAll} /></FormField>
            </div>
          </section>
          <section className={section} aria-label="Interest">
            <h3 className="text-base font-semibold">4. Is the client interested?</h3>
            <div className="flex rounded-full bg-muted p-1">
              <button type="button" data-no-pill aria-pressed={interested} className={twoWay(interested)} onClick={() => setInterested(true)}>Yes, interested</button>
              <button type="button" data-no-pill aria-pressed={!interested} className={twoWay(!interested)} onClick={() => setInterested(false)}>Not asked yet</button>
            </div>
            <FormField label="Notes" optional><Textarea rows={3} value={contact.notes} onChange={(e) => setContact({ ...contact, notes: e.target.value })} /></FormField>
          </section>
          </div>
        </form>
        <div className="sticky -bottom-6 z-20 -mx-6 -mb-6 mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-card px-6 py-3 shadow-[0_16px_0_var(--card)]">
          <p className="mr-auto min-w-0 text-sm text-muted-foreground" aria-live="polite">{missing.length ? `Still needed: ${missing.join(", ")}` : "Ready to save"}</p>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-prospect" data-no-confirm="true" disabled={save.isPending}>{save.isPending ? "Saving…" : "Add prospect"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
