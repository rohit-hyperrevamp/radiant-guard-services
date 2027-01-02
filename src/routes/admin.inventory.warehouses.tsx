import { FormField } from "@/components/FormField";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useMemo, useState } from "react";
import { Download, Edit2, Plus, Search, Trash2, Warehouse, Star } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { useCurrentPermissions } from "@/lib/rbac";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/inventory/warehouses")({ component: WarehousesPage });

type WH = {
  id: string;
  warehouse_code: string;
  name: string;
  phone: string;
  address1: string;
  city: string;
  state: string;
  pincode: string;
  notes: string;
  is_default: boolean;
  enabled: boolean;
};
type Payload = Omit<WH, "id" | "warehouse_code">;

const MODULE = "Inventory Warehouses";
const ENTITY = "inv_warehouses";
const QK = ["inv", "warehouses"] as const;

function rowToWH(r: Record<string, unknown>): WH {
  return {
    id: String(r.id), warehouse_code: String(r.warehouse_code ?? ""), name: String(r.name ?? ""),
    phone: String(r.phone ?? ""), address1: String(r.address1 ?? ""), city: String(r.city ?? ""),
    state: String(r.state ?? ""), pincode: String(r.pincode ?? ""), notes: String(r.notes ?? ""),
    is_default: Boolean(r.is_default), enabled: Boolean(r.enabled ?? true),
  };
}

function WarehousesPage() {
  const qc = useQueryClient();
  const canEdit = useCurrentPermissions().canSub("inventory", "warehouses", "edit");
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_warehouses" as never).select("*").order("name");
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToWH);
    },
  });
  const [query, setQuery] = useSessionState("admin.inventory.warehouses:query", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<WH | null>(null);
  const [deleting, setDeleting] = useState<WH | null>(null);

  const [statusTab, setStatusTab] = useSessionState<"enabled" | "disabled" | "all">("admin.inventory.warehouses:status", "enabled");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = statusTab === "all" ? items : items.filter((w) => w.enabled === (statusTab === "enabled"));
    return rankBySearch(list, q, (i) => [i.name, i.warehouse_code, i.city], (i) => (i.enabled ? 0 : 1));
  }, [items, query, statusTab]);

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  const pg = usePagination(filtered);

  const clearOtherDefaults = async (keep: string) => {
    const { error } = await supabase.from("inv_warehouses" as never).update({ is_default: false } as never).eq("is_default", true).neq("id", keep);
    if (error) throw error;
  };
  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.name.trim()) throw new Error("Name is required");
      const { data: seq } = await supabase.rpc("nextval" as never, { sequence_name: "inv_warehouse_code_seq" } as never);
      const code = `WH-${String(Number(seq ?? 0) || items.length + 1).padStart(3, "0")}`;
      if (p.is_default && !p.enabled) throw new Error("The default warehouse must be in use");
      const { data: made, error } = await supabase.from("inv_warehouses" as never).insert({ ...p, warehouse_code: code } as never).select("id").single();
      if (error) throw error;
      // The old default is let go only once the new one is saved: there is always an HQ store.
      if (p.is_default) await clearOtherDefaults((made as unknown as { id: string }).id);
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.name });
    },
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      if (p.is_default && !p.enabled) throw new Error("The default warehouse must be in use");
      if (!p.is_default && items.find((w) => w.id === id)?.is_default) throw new Error("This is the default warehouse. Open another warehouse and make that one the default instead.");
      const { error } = await supabase.from("inv_warehouses" as never).update(p as never).eq("id", id).select("id").single();
      if (error) throw error;
      if (p.is_default) await clearOtherDefaults(id);
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.name });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      if (!enabled && items.find((w) => w.id === id)?.is_default) throw new Error("This is the default warehouse. Make another one the default first.");
      const { error } = await supabase.from("inv_warehouses" as never).update({ enabled } as never).eq("id", id).select("id").single();
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      if (items.find((w) => w.id === id)?.is_default) throw new Error("This is the default warehouse. Make another one the default first.");
      const { error } = await supabase.from("inv_warehouses" as never).delete().eq("id", id).select("id").single();
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Warehouses"
        kpis={
          <>
            <PageStat label="Warehouses" value={items.length.toLocaleString("en-IN")} sub={`${new Set(items.map((w) => w.state).filter(Boolean)).size} states`} />
            <PageStat label="Enabled" value={items.filter((w) => w.enabled).length.toLocaleString("en-IN")} />
            <PageStat label="Disabled" value={items.filter((w) => !w.enabled).length.toLocaleString("en-IN")} />
          </>
        }
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        actions={
          <>
            <Button variant="outline" className="rounded-full" disabled={!filtered.length} onClick={() => downloadCsv("warehouses", filtered.map((w) => ({ code: w.warehouse_code, name: w.name, city: w.city, state: w.state, default: w.is_default ? "Yes" : "No", enabled: w.enabled ? "Yes" : "No" })))}><Download className="h-4 w-4" />Export</Button>
            <Button className="rounded-full" hidden={!canEdit} onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" />Add Warehouse</Button>
          </>
        }
      />

      <RegisterCard
        title="Warehouse register"
        subtitle={`Storage for deliveries and branch dispatches · ${items.length} warehouses · ${items.filter((w) => w.enabled).length} enabled`}
        tabs={<RegisterTabs label="Warehouse status" value={statusTab} onChange={(v) => setStatusTab(v as "enabled" | "disabled" | "all")} items={[{ value: "enabled", label: "Enabled", count: items.filter((x) => x.enabled).length }, { value: "disabled", label: "Disabled", count: items.filter((x) => !x.enabled).length }, { value: "all", label: "All", count: items.length }]} />}
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search warehouse, code or city…" />}
        count={`${filtered.length.toLocaleString("en-IN")} warehouse${filtered.length === 1 ? "" : "s"}`}
      >
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="text-left text-[12px] text-muted-foreground">
              <tr className="border-b border-border"><th className="px-5 py-3.5 font-medium">Warehouse</th><th className="px-5 py-3.5 font-medium">Address</th><th className="px-5 py-3.5 font-medium">Enabled</th><th className="px-5 py-3.5" data-col="actions" /></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((w) => (
                <tr key={w.id} className="hover:bg-secondary/70">
                  <td className="px-5 py-3" data-label="Warehouse">
                    <RegisterNameCell
                      name={<span className="inline-flex items-center gap-2">{w.name}{w.is_default && <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-accent"><Star className="h-3 w-3" />Default</span>}</span>}
                      avatarText={w.name}
                      secondary={w.warehouse_code}
                    />
                  </td>
                  <td className="px-5 py-3 text-[13px]" data-label="Address">{[w.address1, w.city].filter(Boolean).join(", ") || "—"}</td>
                  <td className="px-5 py-3" data-label="Enabled"><Switch aria-label={`${w.name} in use`} checked={w.enabled} disabled={!canEdit} onCheckedChange={(v) => toggleMut.mutate({ id: w.id, enabled: v }, { onSuccess: () => toast.success(v ? "Enabled" : "Disabled"), onError: (e) => toast.error(errorText(e, "Could not update the warehouse")) })} /></td>
                  <td className="px-5 py-3 text-right" data-col="actions"><div className="inline-flex items-center gap-1"><RecordViewButton
                    record={w}
                    title="Warehouse details"
                    onEdit={canEdit ? () => setEditing(w) : undefined}
                  />
                  <RowActionsMenu
                    label={`More actions for ${w.name}`}
                    actions={[
                      { label: "Edit", icon: Edit2, hidden: !canEdit, onClick: () => setEditing(w) },
                      { label: "Delete", icon: Trash2, hidden: !canEdit, destructive: true, onClick: () => setDeleting(w) },
                    ]}
                  /></div></td>
                </tr>
              ))}
              {!filtered.length && <tr><td colSpan={4} className="px-5 py-8 text-center text-sm text-muted-foreground">No warehouses yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <WHFormDialog open={addOpen} onOpenChange={setAddOpen} title="Add Warehouse" onSubmit={async (p) => { try { await addMut.mutateAsync(p); toast.success("Warehouse added"); return null; } catch (e) { return errorText(e, "Failed"); } }} />
      <WHFormDialog open={!!editing} initial={editing} onOpenChange={(o) => !o && setEditing(null)} title="Edit Warehouse" onSubmit={async (p) => { if (!editing) return null; try { await updateMut.mutateAsync({ id: editing.id, p }); toast.success("Updated"); setEditing(null); return null; } catch (e) { return errorText(e, "Failed"); } }} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete warehouse?</AlertDialogTitle><AlertDialogDescription>{deleting && <span className="font-semibold">{deleting.name}</span>}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={async () => { if (!deleting) return; try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); } catch (e) { toast.error(errorText(e, "Failed")); } }}>Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function WHFormDialog({ open, onOpenChange, title, initial, onSubmit }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; initial?: WH | null; onSubmit: (p: Payload) => Promise<string | null> }) {
  const [p, setP] = useState<Payload>({ name: "", phone: "", address1: "", city: "", state: "", pincode: "", notes: "", is_default: false, enabled: true });
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState(false);
  if (open !== last) { setLast(open); if (open) setP({ name: initial?.name ?? "", phone: initial?.phone ?? "", address1: initial?.address1 ?? "", city: initial?.city ?? "", state: initial?.state ?? "", pincode: initial?.pincode ?? "", notes: initial?.notes ?? "", is_default: initial?.is_default ?? false, enabled: initial?.enabled ?? true }); }
  const set = <K extends keyof Payload>(k: K, v: Payload[K]) => setP((s) => ({ ...s, [k]: v }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>Storage location.</DialogDescription></DialogHeader>
        <div className="modern-form-section">
          <FormField label="Name" required><Input value={p.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Main Warehouse" /></FormField>
          <FormField label="Phone"><Input value={p.phone} onChange={(e) => set("phone", e.target.value)} /></FormField>
          <FormField label="Address"><Input value={p.address1} onChange={(e) => set("address1", e.target.value)} /></FormField>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="City"><Input value={p.city} onChange={(e) => set("city", e.target.value)} /></FormField>
            <FormField label="State"><Input value={p.state} onChange={(e) => set("state", e.target.value)} /></FormField>
            <FormField label="Pincode"><Input value={p.pincode} onChange={(e) => set("pincode", e.target.value)} /></FormField>
          </div>
          <FormField label="Notes"><Textarea rows={2} value={p.notes} onChange={(e) => set("notes", e.target.value)} /></FormField>
          <div className="modern-form-toggle"><div><div className="text-sm font-medium">Default warehouse</div><div className="text-xs text-muted-foreground">Used by default in POs and transfers</div></div><Switch checked={p.is_default} onCheckedChange={(v) => set("is_default", v)} /></div>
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
