import { FormField } from "@/components/FormField";
import { rankBySearch } from "@/lib/search-match";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useDeferredValue, useMemo, useState } from "react";
import { Download, Edit2, Plus, Search, Trash2, ShoppingBag, Package, Truck, CheckCircle2, MapPin } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { ReadFailed } from "@/components/ReadFailed";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCurrentPermissions } from "@/lib/rbac";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSessionState } from "@/lib/use-session-state";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { productName, useCanViewCosts } from "@/lib/inventory-api";
import { INDIAN_STATES_AND_UTS } from "@/lib/org-wizard";
import { gstinStateName } from "@/lib/gstin";
import { errorText } from "@/lib/form-copy";

const NET_DAY_OPTIONS = ["0", "7", "15", "30", "45", "60", "75", "90", "120"];
function parsePaymentTerms(s: string): { mode: "single" | "window"; from: string; to: string } {
  const t = (s ?? "").trim();
  if (!t) return { mode: "single", from: "30", to: "45" };
  const win = t.match(/^Net\s+(\d+)\s*[-–to]+\s*(\d+)$/i);
  if (win) return { mode: "window", from: win[1], to: win[2] };
  const single = t.match(/^Net\s+(\d+)$/i);
  if (single) return { mode: "single", from: single[1], to: single[1] };
  if (/due\s*on\s*receipt/i.test(t)) return { mode: "single", from: "0", to: "0" };
  return { mode: "single", from: "30", to: "45" };
}
function formatPaymentTerms(mode: "single" | "window", from: string, to: string): string {
  if (mode === "single") return from === "0" ? "Due on receipt" : `Net ${from}`;
  return `Net ${from}-${to}`;
}
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[0-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

export const Route = createFileRoute("/admin/inventory/vendors")({ component: VendorsPage });

type Vendor = {
  id: string;
  vendor_code: string;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  gstin: string;
  pan: string;
  address1: string;
  city: string;
  state: string;
  pincode: string;
  payment_terms: string;
  notes: string;
  enabled: boolean;
};
type Payload = Omit<Vendor, "id" | "vendor_code">;

const MODULE = "Inventory Vendors";
const ENTITY = "inv_vendors";
const QK = ["inv", "vendors"] as const;

function rowToVendor(r: Record<string, unknown>): Vendor {
  return {
    id: String(r.id), vendor_code: String(r.vendor_code ?? ""), name: String(r.name ?? ""),
    contact_person: String(r.contact_person ?? ""), phone: String(r.phone ?? ""), email: String(r.email ?? ""),
    gstin: String(r.gstin ?? ""), pan: String(r.pan ?? ""), address1: String(r.address1 ?? ""),
    city: String(r.city ?? ""), state: String(r.state ?? ""), pincode: String(r.pincode ?? ""),
    payment_terms: String(r.payment_terms ?? ""), notes: String(r.notes ?? ""), enabled: Boolean(r.enabled ?? true),
  };
}

const NO_VENDORS: Vendor[] = [];

function VendorsPage() {
  const qc = useQueryClient();
  const sessionReady = useHasSupabaseSession();
  // Vendor price lists are purchase prices: only people with the Money switch can read them.
  const canCosts = useCanViewCosts();
  const canEdit = useCurrentPermissions().canSub("inventory", "vendors", "edit");
  const vendorsQ = useQuery({
    queryKey: QK,
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_vendors" as never).select("*").order("name");
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToVendor);
    },
  });
  const vendors = vendorsQ.data ?? NO_VENDORS;
  const [query, setQuery] = useSessionState("admin.inventory.vendors:query", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Vendor | null>(null);
  const [deleting, setDeleting] = useState<Vendor | null>(null);
  const [capVendor, setCapVendor] = useState<Vendor | null>(null);

  const capsQ = useQuery({
    queryKey: ["inv", "vendor-capabilities"],
    enabled: sessionReady && canCosts,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inv_vendor_rate_cards" as never)
        .select("vendor_id,item_id,size_value,unit_price,lead_time_days,min_order_qty,enabled")
        .eq("enabled", true);
      if (error) throw error;
      return (data as unknown as Array<{ vendor_id: string; item_id: string; size_value: string; unit_price: number; lead_time_days: number; min_order_qty: number; enabled: boolean }>) ?? [];
    },
  });
  const itemsQ = useQuery({
    queryKey: ["inv", "items-min"],
    enabled: sessionReady && canCosts,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,item_code,name,colour").order("name");
      if (error) throw error;
      return (data as unknown as Array<{ id: string; item_code: string; name: string; colour: string | null }>) ?? [];
    },
  });
  const itemMap = useMemo(() => new Map((itemsQ.data ?? []).map((i) => [i.id, i])), [itemsQ.data]);
  const capsByVendor = useMemo(() => {
    const m = new Map<string, typeof capsQ.data>();
    for (const c of capsQ.data ?? []) {
      const arr = m.get(c.vendor_id) ?? [];
      arr.push(c);
      m.set(c.vendor_id, arr);
    }
    return m;
  }, [capsQ.data]);

  const [statusTab, setStatusTab] = useSessionState<"enabled" | "disabled" | "all">("admin.inventory.vendors:status", "enabled");
  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = statusTab === "all" ? vendors : vendors.filter((v) => v.enabled === (statusTab === "enabled"));
    return rankBySearch(list, q, (v) => [v.name, v.vendor_code, v.gstin, v.phone, v.state, v.city], (v) => (v.enabled ? 0 : 1));
  }, [vendors, deferredQuery, statusTab]);

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  const validate = (p: Payload) => {
    if (!p.name.trim()) return "Name is required";
    const g = p.gstin.trim().toUpperCase();
    const pn = p.pan.trim().toUpperCase();
    if (!g) return "GSTIN is required";
    if (!GSTIN_RE.test(g)) return "GSTIN is invalid (15 chars, e.g. 27ABCDE1234F1Z5)";
    if (!pn) return "PAN is required";
    if (!PAN_RE.test(pn)) return "PAN is invalid (10 chars, e.g. ABCDE1234F)";
    return null;
  };
  const toRow = (p: Payload) => ({ ...p, name: p.name.trim(), gstin: p.gstin.trim().toUpperCase(), pan: p.pan.trim().toUpperCase() });

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      const v = validate(p); if (v) throw new Error(v);
      const { data: seq } = await supabase.rpc("nextval" as never, { sequence_name: "inv_vendor_code_seq" } as never);
      const code = `VEN-${String(Number(seq ?? 0) || vendors.length + 1).padStart(3, "0")}`;
      const { error } = await supabase.from("inv_vendors" as never).insert({ ...toRow(p), vendor_code: code } as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.name });
    },
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const v = validate(p); if (v) throw new Error(v);
      const { error } = await supabase.from("inv_vendors" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.name });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from("inv_vendors" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("inv_vendors" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  const enabledCount = useMemo(() => vendors.filter((v) => v.enabled).length, [vendors]);
  const stateCount = useMemo(() => new Set(vendors.map((v) => v.state.trim()).filter(Boolean)).size, [vendors]);
  const mappedItems = useMemo(() => new Set((capsQ.data ?? []).map((c) => c.item_id)).size, [capsQ.data]);
  const pg = usePagination(filtered);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vendors"
        icon={Truck}
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        actions={
          <>
            <Button
              variant="outline"
              disabled={!filtered.length}
              onClick={() => downloadCsv("inventory-vendors", filtered.map((v) => ({ code: v.vendor_code, name: v.name, contact: v.contact_person, phone: v.phone, email: v.email, gstin: v.gstin, city: v.city, state: v.state, enabled: v.enabled ? "Yes" : "No" })))}
              className="rounded-full"
            >
              <Download className="h-4 w-4" />Export
            </Button>
            <Button hidden={!canEdit} onClick={() => setAddOpen(true)} className="rounded-full">
              <Plus className="h-4 w-4" />Add Vendor
            </Button>
          </>
        }
        kpis={
          <>
            <PageStat label="Total vendors" value={vendors.length.toLocaleString("en-IN")} icon={Truck} />
            <PageStat label="Active" value={enabledCount.toLocaleString("en-IN")} icon={CheckCircle2} />
            <PageStat label="States" value={stateCount.toLocaleString("en-IN")} icon={MapPin} />
            {canCosts && <PageStat label="Products with prices" value={mappedItems.toLocaleString("en-IN")} icon={Package} />}
          </>
        }
      />

      <RegisterCard
        title="Vendor register"
        subtitle="Suppliers that fulfil warehouse purchase orders."
        tabs={<RegisterTabs label="Vendor status" value={statusTab} onChange={(v) => setStatusTab(v as "enabled" | "disabled" | "all")} items={[{ value: "enabled", label: "Enabled", count: vendors.filter((x) => x.enabled).length }, { value: "disabled", label: "Disabled", count: vendors.filter((x) => !x.enabled).length }, { value: "all", label: "All", count: vendors.length }]} />}
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search by name, code, GSTIN, phone…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "vendor" : "vendors"}${query ? ` of ${vendors.length}` : ""}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-sm">
            <thead>
              <tr>
                <th>Vendor</th>
                <th>State</th>
                {canCosts && <th>Products</th>}
                <th>Contact</th>
                <th>GSTIN</th>
                <th>City</th>
                <th>Enabled</th>
                <th data-col="actions" />
              </tr>
            </thead>
            <tbody>
              {pg.pageRows.map((v) => {
                const caps = capsByVendor.get(v.id) ?? [];
                const distinctItems = new Set(caps.map((c) => c.item_id)).size;
                return (
                <tr key={v.id} className="group transition-colors hover:bg-secondary/70">
                  <td data-label="Vendor"><RegisterNameCell name={v.name} secondary={[v.vendor_code, v.payment_terms].filter(Boolean).join(" · ")} /></td>
                  <td data-label="State">{v.state || <span className="text-muted-foreground">Not set</span>}</td>
                  {canCosts && <td data-label="Products">
                    <button
                      type="button"
                      onClick={() => setCapVendor(v)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] transition-colors ${distinctItems ? "bg-brand-soft text-accent hover:opacity-80" : "bg-secondary text-muted-foreground hover:bg-secondary/80"}`}
                    >
                      <Package className="h-3 w-3" />{distinctItems} item{distinctItems === 1 ? "" : "s"}
                    </button>
                  </td>}
                  <td data-label="Contact">
                    <div className="text-foreground">{v.contact_person || <span className="text-muted-foreground">—</span>}</div>
                    {v.phone && <div className="text-[12px] tabular-nums text-muted-foreground">{v.phone}</div>}
                  </td>
                  <td className="font-mono text-[12px] uppercase text-foreground/80" data-label="GSTIN">{v.gstin || <span className="text-muted-foreground">—</span>}</td>
                  <td data-label="City">{v.city || <span className="text-muted-foreground">—</span>}</td>
                  <td data-label="Enabled">
                    <Switch aria-label={`${v.name} in use`} checked={v.enabled} disabled={!canEdit} onCheckedChange={(val) => toggleMut.mutate({ id: v.id, enabled: val }, { onSuccess: () => toast.success(val ? "Enabled" : "Disabled"), onError: (e) => toast.error(errorText(e, "Could not update the vendor")) })} />
                  </td>
                  <td data-col="actions" className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <RecordViewButton
                        record={v}
                        title="Vendor details"
                        onEdit={canEdit ? () => setEditing(v) : undefined}
                      />
                      <RowActionsMenu
                        label={`More actions for ${v.name}`}
                        actions={[
                          { label: "Products supplied", icon: Package, hidden: !canCosts, onClick: () => setCapVendor(v) },
                          { label: "Edit", icon: Edit2, hidden: !canEdit, onClick: () => setEditing(v) },
                          { label: "Delete", icon: Trash2, hidden: !canEdit, destructive: true, onClick: () => setDeleting(v) },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
                );
              })}
              {!filtered.length && (
                <tr>
                  <td colSpan={canCosts ? 8 : 7} className="py-8 text-center text-sm text-muted-foreground">
                    {vendorsQ.error ? <ReadFailed what="The vendors" onRetry={() => void vendorsQ.refetch()} /> : vendorsQ.isLoading ? "Loading…" : query ? "No vendors match your search." : "No vendors yet — add your first supplier to start raising purchase orders."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <VendorFormDialog open={addOpen} onOpenChange={setAddOpen} title="Add Vendor" onSubmit={async (p) => { try { await addMut.mutateAsync(p); toast.success("Vendor added"); return null; } catch (e) { return errorText(e, "Failed"); } }} />
      <VendorFormDialog open={!!editing} initial={editing} onOpenChange={(o) => !o && setEditing(null)} title="Edit Vendor" onSubmit={async (p) => { if (!editing) return null; try { await updateMut.mutateAsync({ id: editing.id, p }); toast.success("Updated"); setEditing(null); return null; } catch (e) { return errorText(e, "Failed"); } }} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete vendor?</AlertDialogTitle><AlertDialogDescription>{deleting && <span className="font-semibold">{deleting.name}</span>}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={async () => { if (!deleting) return; try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); } catch (e) { toast.error(errorText(e, "Failed")); } }}>Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!capVendor} onOpenChange={(o) => !o && setCapVendor(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Products supplied by {capVendor?.name}</DialogTitle>
            <DialogDescription>What this vendor sells and at what price. Change prices in Vendor price lists.</DialogDescription>
          </DialogHeader>
          {(() => {
            const caps = capVendor ? (capsByVendor.get(capVendor.id) ?? []) : [];
            if (!caps.length) {
              return (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  No products mapped yet. Open <Link to="/admin/inventory/rate-cards" search={capVendor ? { vendor: capVendor.id } : {}} className="font-semibold text-primary underline">Vendor price lists</Link> to add what this vendor sells.
                </div>
              );
            }
            const byItem = new Map<string, typeof caps>();
            for (const c of caps) {
              const arr = byItem.get(c.item_id) ?? [];
              arr.push(c);
              byItem.set(c.item_id, arr);
            }
            return (
              <div className="max-h-[60vh] overflow-auto rounded-xl border border-border">
                <table className="ios-table w-full text-sm">
                  <thead className="bg-secondary/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr><th className="p-3 text-left">Item</th><th className="p-3 text-left">Sizes</th><th className="p-3 text-right">Price range</th><th className="p-3 text-right">Lead</th></tr>
                  </thead>
                  <tbody>
                    {Array.from(byItem.entries()).map(([itemId, list]) => {
                      const item = itemMap.get(itemId);
                      const prices = list.map((c) => c.unit_price);
                      const min = Math.min(...prices), max = Math.max(...prices);
                      const sizes = Array.from(new Set(list.map((c) => c.size_value).filter(Boolean)));
                      const lead = Math.max(...list.map((c) => c.lead_time_days));
                      return (
                        <tr key={itemId} className="border-t border-border/60">
                          <td className="p-3 font-medium">{item ? productName(item.name, item.colour) : itemId}<div className="text-[10px] text-muted-foreground">{item?.item_code}</div></td>
                          <td className="p-3 text-xs">{sizes.length ? sizes.join(", ") : "—"}</td>
                          <td className="p-3 text-right tabular-nums font-semibold">{min === max ? `₹${min}` : `₹${min} – ₹${max}`}</td>
                          <td className="p-3 text-right tabular-nums text-xs">{lead}d</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
          <DialogFooter>
            <Link to="/admin/inventory/rate-cards" search={capVendor ? { vendor: capVendor.id } : {}}><Button variant="outline">Open price list</Button></Link>
            <Button onClick={() => setCapVendor(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function VendorFormDialog({ open, onOpenChange, title, initial, onSubmit }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; initial?: Vendor | null; onSubmit: (p: Payload) => Promise<string | null> }) {
  const [p, setP] = useState<Payload>({ name: "", contact_person: "", phone: "", email: "", gstin: "", pan: "", address1: "", city: "", state: "", pincode: "", payment_terms: "", notes: "", enabled: true });
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState(false);
  if (open !== last) { setLast(open); if (open) setP({ name: initial?.name ?? "", contact_person: initial?.contact_person ?? "", phone: initial?.phone ?? "", email: initial?.email ?? "", gstin: initial?.gstin ?? "", pan: initial?.pan ?? "", address1: initial?.address1 ?? "", city: initial?.city ?? "", state: initial?.state ?? "", pincode: initial?.pincode ?? "", payment_terms: initial?.payment_terms ?? "", notes: initial?.notes ?? "", enabled: initial?.enabled ?? true }); }
  const set = <K extends keyof Payload>(k: K, v: Payload[K]) => setP((s) => ({ ...s, [k]: v }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>Vendor profile.</DialogDescription></DialogHeader>
        <div className="modern-form-section max-h-[60vh] overflow-y-auto">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Name" required><Input value={p.name} onChange={(e) => set("name", e.target.value)} /></FormField>
            <FormField label="Contact Person"><Input value={p.contact_person} onChange={(e) => set("contact_person", e.target.value)} /></FormField>
            <FormField label="Phone"><Input format="mobile" value={p.phone} onChange={(e) => set("phone", e.target.value)} /></FormField>
            <FormField label="Email"><Input value={p.email} onChange={(e) => set("email", e.target.value)} /></FormField>
            <FormField label="GSTIN" required><Input format="gstin" value={p.gstin} onChange={(e) => {
              const g = e.target.value.toUpperCase();
              set("gstin", g);
              // GSTIN starts with the state code — fill State when it is still empty.
              const st = gstinStateName(g);
              if (!p.state && st && INDIAN_STATES_AND_UTS.includes(st)) set("state", st);
            }} placeholder="27ABCDE1234F1Z5" /></FormField>
            <FormField label="PAN" required><Input format="pan" value={p.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} placeholder="ABCDE1234F" /></FormField>
          </div>
          <FormField label="Address"><Input value={p.address1} onChange={(e) => set("address1", e.target.value)} /></FormField>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="City"><Input value={p.city} onChange={(e) => set("city", e.target.value)} /></FormField>
            <FormField label="State">
              <Select value={p.state || undefined} onValueChange={(v) => set("state", v)}>
                <SelectTrigger aria-label="State"><SelectValue placeholder="Pick state" /></SelectTrigger>
                <SelectContent searchable searchPlaceholder="Search states…">
                  {p.state && !INDIAN_STATES_AND_UTS.includes(p.state) && <SelectItem value={p.state}>{p.state}</SelectItem>}
                  {INDIAN_STATES_AND_UTS.map((st) => <SelectItem key={st} value={st}>{st}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Pincode"><Input format="pincode" value={p.pincode} onChange={(e) => set("pincode", e.target.value)} /></FormField>
          </div>
          <PaymentTermsField value={p.payment_terms} onChange={(v) => set("payment_terms", v)} />
          <FormField label="Notes"><Textarea rows={2} value={p.notes} onChange={(e) => set("notes", e.target.value)} /></FormField>
          <div className="modern-form-toggle"><div className="text-sm font-medium">Enabled</div><Switch checked={p.enabled} onCheckedChange={(v) => set("enabled", v)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button disabled={saving} onClick={async () => {
            setSaving(true);
            const err = await onSubmit(p);
            setSaving(false);
            if (err) toast.error(err); else onOpenChange(false);
          }}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PaymentTermsField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const parsed = parsePaymentTerms(value);
  const [mode, setMode] = useState<"single" | "window">(parsed.mode);
  const [from, setFrom] = useState<string>(parsed.from);
  const [to, setTo] = useState<string>(parsed.to);
  const [lastValue, setLastValue] = useState<string>(value);
  if (value !== lastValue) {
    setLastValue(value);
    const p = parsePaymentTerms(value);
    setMode(p.mode); setFrom(p.from); setTo(p.to);
  }
  const apply = (m: "single" | "window", f: string, t: string) => {
    let nf = f, nt = t;
    if (m === "window" && Number(nt) <= Number(nf)) {
      const idx = NET_DAY_OPTIONS.indexOf(nf);
      nt = NET_DAY_OPTIONS[Math.min(idx + 1, NET_DAY_OPTIONS.length - 1)] ?? nf;
    }
    setMode(m); setFrom(nf); setTo(nt);
    const next = formatPaymentTerms(m, nf, nt);
    setLastValue(next);
    onChange(next);
  };
  return (
    <div className="grid gap-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between">
        <Label className="text-sm font-semibold">Payment Terms</Label>
        <div className="flex items-center gap-2 text-xs">
          <span className={mode === "single" ? "font-semibold text-foreground" : "text-muted-foreground"}>Single</span>
          <Switch checked={mode === "window"} onCheckedChange={(v) => apply(v ? "window" : "single", from, to)} />
          <span className={mode === "window" ? "font-semibold text-foreground" : "text-muted-foreground"}>Window</span>
        </div>
      </div>
      {mode === "single" ? (
        <FormField label="Net days">
          <Select value={from} onValueChange={(v) => apply("single", v, v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {NET_DAY_OPTIONS.map((d) => <SelectItem key={d} value={d}>{d === "0" ? "Due on receipt" : `Net ${d}`}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <FormField label="From (days)">
            <Select value={from} onValueChange={(v) => apply("window", v, to)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {NET_DAY_OPTIONS.filter((d) => d !== "0").map((d) => <SelectItem key={d} value={d}>Net {d}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="To (days)">
            <Select value={to} onValueChange={(v) => apply("window", from, v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {NET_DAY_OPTIONS.filter((d) => d !== "0" && Number(d) > Number(from)).map((d) => <SelectItem key={d} value={d}>Net {d}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
        </div>
      )}
      <div className="text-[11px] text-muted-foreground">Stored as: <span className="font-mono text-foreground">{formatPaymentTerms(mode, from, to)}</span></div>
    </div>
  );
}
