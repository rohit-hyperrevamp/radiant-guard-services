import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, Link } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useMemo, useState } from "react";
import { Download, Edit2, Plus, Search, Trash2, ShoppingBag, Package, Truck, CheckCircle2, MapPin } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSessionState } from "@/lib/use-session-state";
import { DataPagination, usePagination } from "@/components/DataPagination";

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

function VendorsPage() {
  const qc = useQueryClient();
  const { data: vendors = [] } = useQuery({
    queryKey: QK,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_vendors" as never).select("*").order("name");
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToVendor);
    },
  });
  const [query, setQuery] = useSessionState("admin.inventory.vendors:query", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Vendor | null>(null);
  const [deleting, setDeleting] = useState<Vendor | null>(null);
  const [capVendor, setCapVendor] = useState<Vendor | null>(null);

  const capsQ = useQuery({
    queryKey: ["inv", "vendor-capabilities"],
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
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,item_code,name").order("name");
      if (error) throw error;
      return (data as unknown as Array<{ id: string; item_code: string; name: string }>) ?? [];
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter((v) => matchesSearch(q, [v.name, v.vendor_code, v.gstin]) || v.phone.includes(q));
  }, [vendors, query]);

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
  const cityCount = useMemo(() => new Set(vendors.map((v) => v.city).filter(Boolean)).size, [vendors]);
  const mappedItems = useMemo(() => new Set((capsQ.data ?? []).map((c) => c.item_id)).size, [capsQ.data]);
  const pg = usePagination(filtered);

  return (
    <div className="page-enter">
      <PageHeader
        title="Vendors"
        description="Suppliers that fulfil warehouse purchase orders."
        icon={Truck}
        eyebrow="Inventory"
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }, { label: "Vendors" }]}
        actions={
          <>
            <Button
              variant="outline"
              disabled={!filtered.length}
              onClick={() => downloadCsv("inventory-vendors", filtered.map((v) => ({ code: v.vendor_code, name: v.name, contact: v.contact_person, phone: v.phone, email: v.email, gstin: v.gstin, city: v.city, state: v.state, enabled: v.enabled ? "Yes" : "No" })))}
              className="h-10 rounded-xl"
            >
              <Download className="mr-1.5 h-4 w-4" />Export
            </Button>
            <Button
              onClick={() => setAddOpen(true)}
              className="h-10 rounded-xl bg-foreground font-semibold text-background shadow-sm hover:bg-foreground/90"
            >
              <Plus className="mr-1.5 h-4 w-4" />Add Vendor
            </Button>
          </>
        }
      />

      {/* KPI strip */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Total vendors", value: vendors.length, icon: Truck, tint: "from-accent/15 to-accent/0 text-accent" },
          { label: "Active", value: enabledCount, icon: CheckCircle2, tint: "from-emerald-500/15 to-emerald-500/0 text-emerald-600" },
          { label: "Cities", value: cityCount, icon: MapPin, tint: "from-violet-500/15 to-violet-500/0 text-violet-600" },
          { label: "Mapped items", value: mappedItems, icon: Package, tint: "from-amber-500/15 to-amber-500/0 text-amber-600" },
        ].map((k) => (
          <div key={k.label} className="group relative overflow-hidden rounded-2xl border border-border/70 bg-card p-4 transition-shadow hover:shadow-md">
            <div className={`absolute inset-0 -z-0 bg-gradient-to-br ${k.tint} opacity-60`} />
            <div className="relative flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">{k.label}</div>
                <div className="mt-1 font-display text-2xl font-bold tabular-nums text-foreground">{k.value}</div>
              </div>
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-card/70 ring-1 ring-border/60 backdrop-blur">
                <k.icon className="h-4 w-4" />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
        {/* Toolbar */}
        <div className="flex flex-col gap-3 border-b border-border/60 bg-gradient-to-r from-secondary/40 via-white to-secondary/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-white px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground shadow-sm">
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-foreground px-1.5 text-[10px] font-bold text-background tabular-nums">{filtered.length}</span>
              {filtered.length === 1 ? "vendor" : "vendors"}
              {query && <span className="text-muted-foreground/60">of {vendors.length}</span>}
            </span>
          </div>
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, code, GSTIN, phone…"
              className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-sm">
            <thead>
              <tr>
                <th>Code</th>
                <th>Vendor</th>
                <th>Products</th>
                <th>Contact</th>
                <th>Phone</th>
                <th>GSTIN</th>
                <th>City</th>
                <th>Status</th>
                <th data-col="actions" className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pg.pageRows.map((v) => {
                const caps = capsByVendor.get(v.id) ?? [];
                const distinctItems = new Set(caps.map((c) => c.item_id)).size;
                return (
                <tr key={v.id} className="group transition-colors hover:bg-accent/[0.04]">
                  <td className="font-mono text-[11px] font-semibold tracking-wide text-muted-foreground">{v.vendor_code}</td>
                  <td>
                    <div className="flex items-center gap-2.5">
                      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-accent/15 to-accent/0 text-accent ring-1 ring-accent/15">
                        <ShoppingBag className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-foreground">{v.name}</div>
                        {v.payment_terms && <div className="text-[11px] text-muted-foreground">{v.payment_terms}</div>}
                      </div>
                    </div>
                  </td>
                  <td>
                    <button
                      onClick={() => setCapVendor(v)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-all ${distinctItems ? "border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20" : "border border-border/70 bg-secondary text-muted-foreground hover:bg-secondary/80"}`}
                    >
                      <Package className="h-3 w-3" />{distinctItems} item{distinctItems === 1 ? "" : "s"}
                    </button>
                  </td>
                  <td className="text-foreground/90">{v.contact_person || <span className="text-muted-foreground/60">—</span>}</td>
                  <td className="font-mono text-[12px] text-foreground/80">{v.phone || <span className="text-muted-foreground/60">—</span>}</td>
                  <td className="font-mono text-[11px] uppercase text-foreground/80">{v.gstin || <span className="text-muted-foreground/60">—</span>}</td>
                  <td>{v.city ? <span className="inline-flex items-center gap-1.5 text-foreground/90"><MapPin className="h-3 w-3 text-muted-foreground" />{v.city}</span> : <span className="text-muted-foreground/60">—</span>}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <Switch checked={v.enabled} onCheckedChange={(val) => toggleMut.mutate({ id: v.id, enabled: val }, { onSuccess: () => toast.success(val ? "Enabled" : "Disabled") })} />
                      <span className={`text-[11px] font-semibold ${v.enabled ? "text-emerald-600" : "text-muted-foreground"}`}>{v.enabled ? "Active" : "Off"}</span>
                    </div>
                  </td>
                  <td data-col="actions" className="text-right">
                    <div className="inline-flex gap-1">
                      <RecordViewButton
                        record={v}
                        title="Vendor details"
                        onEdit={() => setEditing(v)}
                      />
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => setEditing(v)}><Edit2 className="h-4 w-4" /></Button>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 hover:text-destructive" onClick={() => setDeleting(v)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </td>
                </tr>
                );
              })}
              {!filtered.length && (
                <tr>
                  <td colSpan={9} className="py-16 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-3 text-muted-foreground">
                      <div className="grid h-12 w-12 place-items-center rounded-2xl bg-accent/10 text-accent">
                        <Truck className="h-5 w-5" />
                      </div>
                      <div className="font-display text-base font-semibold text-foreground">No vendors {query ? "match your search" : "yet"}</div>
                      <p className="text-xs">{query ? "Try a different name, code, or GSTIN." : "Add your first supplier to start raising purchase orders."}</p>
                      {!query && <Button onClick={() => setAddOpen(true)} className="mt-1 h-9 rounded-lg"><Plus className="mr-1.5 h-3.5 w-3.5" />Add Vendor</Button>}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </div>


      <VendorFormDialog open={addOpen} onOpenChange={setAddOpen} title="Add Vendor" onSubmit={async (p) => { try { await addMut.mutateAsync(p); toast.success("Vendor added"); return null; } catch (e) { return e instanceof Error ? e.message : "Failed"; } }} />
      <VendorFormDialog open={!!editing} initial={editing} onOpenChange={(o) => !o && setEditing(null)} title="Edit Vendor" onSubmit={async (p) => { if (!editing) return null; try { await updateMut.mutateAsync({ id: editing.id, p }); toast.success("Updated"); setEditing(null); return null; } catch (e) { return e instanceof Error ? e.message : "Failed"; } }} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete vendor?</AlertDialogTitle><AlertDialogDescription>{deleting && <span className="font-semibold">{deleting.name}</span>}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={async () => { if (!deleting) return; try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } }}>Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!capVendor} onOpenChange={(o) => !o && setCapVendor(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Products supplied by {capVendor?.name}</DialogTitle>
            <DialogDescription>Active rate cards define what this vendor can sell. Add or edit them in Rate Cards.</DialogDescription>
          </DialogHeader>
          {(() => {
            const caps = capVendor ? (capsByVendor.get(capVendor.id) ?? []) : [];
            if (!caps.length) {
              return (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  No products mapped yet. Open <Link to="/admin/inventory/rate-cards" className="font-semibold text-primary underline">Rate Cards</Link> to declare what this vendor can supply.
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
                          <td className="p-3 font-medium">{item ? `${item.name}` : itemId}<div className="text-[10px] text-muted-foreground">{item?.item_code}</div></td>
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
            <Link to="/admin/inventory/rate-cards"><Button variant="outline">Manage in Rate Cards</Button></Link>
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
            <div className="grid gap-2"><Label>Name *</Label><Input value={p.name} onChange={(e) => set("name", e.target.value)} /></div>
            <div className="grid gap-2"><Label>Contact Person</Label><Input value={p.contact_person} onChange={(e) => set("contact_person", e.target.value)} /></div>
            <div className="grid gap-2"><Label>Phone</Label><Input format="mobile" value={p.phone} onChange={(e) => set("phone", e.target.value)} /></div>
            <div className="grid gap-2"><Label>Email</Label><Input value={p.email} onChange={(e) => set("email", e.target.value)} /></div>
            <div className="grid gap-2"><Label>GSTIN <span className="text-destructive">*</span></Label><Input format="gstin" value={p.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} placeholder="27ABCDE1234F1Z5" /></div>
            <div className="grid gap-2"><Label>PAN <span className="text-destructive">*</span></Label><Input format="pan" value={p.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} placeholder="ABCDE1234F" /></div>
          </div>
          <div className="grid gap-2"><Label>Address</Label><Input value={p.address1} onChange={(e) => set("address1", e.target.value)} /></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-2"><Label>City</Label><Input value={p.city} onChange={(e) => set("city", e.target.value)} /></div>
            <div className="grid gap-2"><Label>State</Label><Input value={p.state} onChange={(e) => set("state", e.target.value)} /></div>
            <div className="grid gap-2"><Label>Pincode</Label><Input format="pincode" value={p.pincode} onChange={(e) => set("pincode", e.target.value)} /></div>
          </div>
          <PaymentTermsField value={p.payment_terms} onChange={(v) => set("payment_terms", v)} />
          <div className="grid gap-2"><Label>Notes</Label><Textarea rows={2} value={p.notes} onChange={(e) => set("notes", e.target.value)} /></div>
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
        <div className="grid gap-1">
          <Label className="text-xs text-muted-foreground">Net days</Label>
          <Select value={from} onValueChange={(v) => apply("single", v, v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {NET_DAY_OPTIONS.map((d) => <SelectItem key={d} value={d}>{d === "0" ? "Due on receipt" : `Net ${d}`}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">From (days)</Label>
            <Select value={from} onValueChange={(v) => apply("window", v, to)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {NET_DAY_OPTIONS.filter((d) => d !== "0").map((d) => <SelectItem key={d} value={d}>Net {d}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">To (days)</Label>
            <Select value={to} onValueChange={(v) => apply("window", from, v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {NET_DAY_OPTIONS.filter((d) => d !== "0" && Number(d) > Number(from)).map((d) => <SelectItem key={d} value={d}>Net {d}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      <div className="text-[11px] text-muted-foreground">Stored as: <span className="font-mono text-foreground">{formatPaymentTerms(mode, from, to)}</span></div>
    </div>
  );
}
