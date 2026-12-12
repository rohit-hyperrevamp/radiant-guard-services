import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useMemo, useState } from "react";
import { Download, Edit2, Plus, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { topBreakdown } from "@/lib/insight-parts";
import { RegisterCard, RegisterNameCell, RegisterSearch, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtDate } from "@/lib/vehicle-helpers";
import { useSessionState } from "@/lib/use-session-state";
import { DataPagination, usePagination } from "@/components/DataPagination";

export const Route = createFileRoute("/admin/assets/inventory")({
  component: AssetInventoryPage,
});

type Property = {
  id: string;
  house_number: string;
  name: string;
  owner: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  pincode: string;
  configuration: string;
  carpet_area_sqft: number | null;
  purchase_date: string | null;
  purchase_value: number | null;
  current_value: number | null;
  property_tax_id: string;
  notes: string;
  enabled: boolean;
};

const QK = ["admin", "properties"] as const;
const MODULE = "Asset Inventory";
const ENTITY = "properties";
const CONFIGS = ["1BHK", "2BHK", "3BHK", "4BHK", "Studio", "Other"];

const empty: Omit<Property, "id"> = {
  house_number: "",
  name: "",
  owner: "",
  address1: "",
  address2: "",
  city: "",
  state: "",
  pincode: "",
  configuration: "2BHK",
  carpet_area_sqft: null,
  purchase_date: null,
  purchase_value: null,
  current_value: null,
  property_tax_id: "",
  notes: "",
  enabled: true,
};

function rowToItem(r: Record<string, unknown>): Property {
  return {
    id: String(r.id),
    house_number: String(r.house_number ?? ""),
    name: String(r.name ?? ""),
    owner: String(r.owner ?? ""),
    address1: String(r.address1 ?? ""),
    address2: String(r.address2 ?? ""),
    city: String(r.city ?? ""),
    state: String(r.state ?? ""),
    pincode: String(r.pincode ?? ""),
    configuration: String(r.configuration ?? ""),
    carpet_area_sqft: r.carpet_area_sqft == null ? null : Number(r.carpet_area_sqft),
    purchase_date: (r.purchase_date as string) ?? null,
    purchase_value: r.purchase_value == null ? null : Number(r.purchase_value),
    current_value: r.current_value == null ? null : Number(r.current_value),
    property_tax_id: String(r.property_tax_id ?? ""),
    notes: String(r.notes ?? ""),
    enabled: Boolean(r.enabled ?? true),
  };
}

function useProperties() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<Property[]> => {
      const { data, error } = await supabase
        .from("properties" as never)
        .select("*")
        .order("house_number", { ascending: true });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  type Payload = Omit<Property, "id">;
  const toRow = (p: Payload) => ({
    ...p,
    house_number: p.house_number.trim(),
    owner: p.owner.trim(),
    city: p.city.trim(),
    state: p.state.trim(),
  });

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.house_number.trim()) throw new Error("House number is required");
      const { error } = await supabase.from("properties" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.house_number });
    },
    onSuccess: invalidate,
  });

  const editMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase.from("properties" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.house_number });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled, label }: { id: string; enabled: boolean; label: string }) => {
      const { error } = await supabase.from("properties" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  const delMut = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => {
      const { error } = await supabase.from("properties" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  return { items, addMut, editMut, toggleMut, delMut };
}

function AssetInventoryPage() {
  const { items, addMut, editMut, toggleMut, delMut } = useProperties();
  const [q, setQ] = useSessionState("admin.assets.inventory:q", "");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Property | null>(null);
  const [form, setForm] = useState<Omit<Property, "id">>(empty);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return items;
    return items.filter((it) =>
      matchesSearch(s, [it.house_number, it.name, it.owner, it.city, it.state, it.address1, it.configuration]),
    );
  }, [items, q]);

  function openAdd() {
    setEditing(null); setForm(empty); setOpen(true);
  }
  function openEdit(it: Property) {
    setEditing(it);
    const { id: _id, ...rest } = it; void _id;
    setForm(rest); setOpen(true);
  }
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editing) await editMut.mutateAsync({ id: editing.id, p: form });
      else await addMut.mutateAsync(form);
      toast.success(editing ? "Property updated" : "Property added");
      setOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function onDelete(it: Property) {
    const ok = await confirmAction({
      title: "Delete property?",
      description: `This permanently removes "${it.house_number}" along with its loans and expenses.`,
      confirmText: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await delMut.mutateAsync({ id: it.id, label: it.house_number });
      toast.success("Property deleted");
    } catch (err) { toast.error((err as Error).message); }
  }

  function exportCsv() {
    downloadCsv("properties.csv", filtered.map((it) => ({
      "House #": it.house_number,
      Name: it.name,
      Owner: it.owner,
      Configuration: it.configuration,
      "Area (sqft)": it.carpet_area_sqft ?? "",
      City: it.city,
      State: it.state,
      Pincode: it.pincode,
      "Purchase Date": it.purchase_date ?? "",
      "Purchase Value": it.purchase_value ?? "",
      "Current Value": it.current_value ?? "",
      Enabled: it.enabled ? "Yes" : "No",
    })));
  }

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        title="Asset Inventory"
        description="Houses and immovable assets owned by the company."
        crumbs={[{ label: "Assets", to: "/admin/assets" }, { label: "Asset Inventory" }]}
        kpis={
          <>
            <PageStat
              label="Properties"
              value={items.length.toLocaleString("en-IN")}
              sub={`₹${items.reduce((t, it) => t + Number(it.current_value ?? 0), 0).toLocaleString("en-IN")} current value`}
            />
            {topBreakdown(items, (it) => it.city, 3, "Other cities").map((p) => (
              <PageStat key={p.key} label={p.label} value={p.count.toLocaleString("en-IN")} />
            ))}
          </>
        }
        actions={
          <>
            <Button variant="outline" className="rounded-full" onClick={exportCsv}><Download className="h-4 w-4" /> Export</Button>
            <Button className="rounded-full" onClick={openAdd}><Plus className="h-4 w-4" /> Add Property</Button>
          </>
        }
      />

      <RegisterCard
        title="Property register"
        subtitle={`${items.length.toLocaleString("en-IN")} properties · ${items.filter((it) => it.enabled).length.toLocaleString("en-IN")} enabled`}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search by house #, owner, city…" />}
        count={`${filtered.length.toLocaleString("en-IN")} of ${items.length.toLocaleString("en-IN")}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Property", "Config · area", "City", "Purchased", "Purchase value", "Enabled", ""].map((h, idx) => (
                  <th key={h || idx} className="px-4 py-3 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">
                  No properties yet. Add the first one to get started.
                </td></tr>
              )}
              {pg.pageRows.map((it) => (
                <tr key={it.id} className="border-t border-border transition-colors hover:bg-secondary/60">
                  <td data-label="Property" className="px-4 py-3">
                    <RegisterNameCell
                      name={it.house_number}
                      secondary={[it.name, it.owner].filter(Boolean).join(" · ") || undefined}
                      avatarText={it.name || it.house_number}
                    />
                  </td>
                  <td data-label="Config · area" className="px-4 py-3 whitespace-nowrap">
                    {it.configuration || "—"}
                    <span className="block text-[12px] tabular-nums text-muted-foreground">{it.carpet_area_sqft ? `${it.carpet_area_sqft} sqft` : "—"}</span>
                  </td>
                  <td data-label="City" className="px-4 py-3">
                    {it.city || "—"}
                    {(it.state || it.pincode) && <span className="block text-[12px] text-muted-foreground">{[it.state, it.pincode].filter(Boolean).join(" · ")}</span>}
                  </td>
                  <td data-label="Purchased" className="px-4 py-3 whitespace-nowrap tabular-nums">{fmtDate(it.purchase_date)}</td>
                  <td data-label="Purchase value" className="px-4 py-3 whitespace-nowrap tabular-nums">{it.purchase_value ? `₹${Math.round(it.purchase_value).toLocaleString("en-IN")}` : "—"}</td>
                  <td data-label="Enabled" className="px-4 py-3">
                    <Switch checked={it.enabled} aria-label={it.enabled ? "Disable property" : "Enable property"} onCheckedChange={(v) => toggleMut.mutate({ id: it.id, enabled: v, label: it.house_number })} />
                  </td>
                  <td data-label="Actions" data-col="actions" className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <RecordViewButton
                        record={it}
                        title="Inventory details"
                        onEdit={() => openEdit(it)}
                      />
                      <RowActionsMenu
                        actions={[
                          { label: "Edit", icon: Edit2, onClick: () => openEdit(it) },
                          { label: "Delete", icon: Trash2, destructive: true, onClick: () => { void onDelete(it); } },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Property" : "Add Property"}</DialogTitle>
            <DialogDescription>Capture the immovable asset details.</DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="modern-form-section grid gap-4 sm:grid-cols-2">
            <Field label="House Number *"><Input value={form.house_number} onChange={(e) => setForm({ ...form, house_number: e.target.value })} required /></Field>
            <Field label="Name / Nickname"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Riverside Villa" /></Field>
            <Field label="Owner"><Input value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} placeholder="Owning entity" /></Field>
            <Field label="Configuration">
              <Select value={form.configuration} onValueChange={(v) => setForm({ ...form, configuration: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CONFIGS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Carpet Area (sqft)"><Input type="number" value={form.carpet_area_sqft ?? ""} onChange={(e) => setForm({ ...form, carpet_area_sqft: e.target.value ? Number(e.target.value) : null })} /></Field>
            <Field label="Property Tax ID"><Input value={form.property_tax_id} onChange={(e) => setForm({ ...form, property_tax_id: e.target.value })} /></Field>

            <Field label="Address line 1" className="sm:col-span-2"><Input value={form.address1} onChange={(e) => setForm({ ...form, address1: e.target.value })} /></Field>
            <Field label="Address line 2" className="sm:col-span-2"><Input value={form.address2} onChange={(e) => setForm({ ...form, address2: e.target.value })} /></Field>
            <Field label="City"><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
            <Field label="State"><Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></Field>
            <Field label="Pincode"><Input value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></Field>

            <Field label="Purchase Date"><Input type="date" value={form.purchase_date ?? ""} onChange={(e) => setForm({ ...form, purchase_date: e.target.value || null })} /></Field>
            <Field label="Purchase Value (₹)"><Input type="number" value={form.purchase_value ?? ""} onChange={(e) => setForm({ ...form, purchase_value: e.target.value ? Number(e.target.value) : null })} /></Field>
            <Field label="Current Value (₹)"><Input type="number" value={form.current_value ?? ""} onChange={(e) => setForm({ ...form, current_value: e.target.value ? Number(e.target.value) : null })} /></Field>

            <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>

            <div className="flex items-center gap-3 sm:col-span-2">
              <Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} />
              <Label className="text-sm">Enabled</Label>
            </div>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={addMut.isPending || editMut.isPending}>{editing ? "Save changes" : "Add property"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`modern-form-field ${className ?? ""}`}>
      <Label className="font-medium text-foreground">{label}</Label>
      {children}
    </div>
  );
}
