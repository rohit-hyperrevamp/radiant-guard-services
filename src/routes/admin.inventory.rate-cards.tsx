import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Plus, Trash2, Save, X, Pencil } from "lucide-react";
import { RecordViewButton } from "@/components/RecordViewButton";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { topBreakdown } from "@/lib/insight-parts";
import { RegisterNameCell, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { useSessionState } from "@/lib/use-session-state";
import { logInv } from "@/lib/inv-helpers";

export const Route = createFileRoute("/admin/inventory/rate-cards")({
  component: RateCardsPage,
});

type Vendor = { id: string; name: string; vendor_code: string };
type Item = { id: string; item_code: string; name: string };
type RateCard = {
  id: string;
  vendor_id: string;
  item_id: string;
  size_value: string;
  unit_price: number;
  tax_percent: number;
  min_order_qty: number;
  lead_time_days: number;
  enabled: boolean;
};

function RateCardsPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<RateCard | null>(null);
  const [vendorFilter, setVendorFilter] = useSessionState("admin.inventory.rate-cards:vendorFilter", "");
  const [itemFilter, setItemFilter] = useSessionState("admin.inventory.rate-cards:itemFilter", "");
  const [view, setView] = useSessionState<"matrix" | "list" | "compare">("admin.inventory.rate-cards:view", "matrix");

  const vendorsQ = useQuery({
    queryKey: ["rc", "vendors"],
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_vendors" as never).select("id,name,vendor_code").eq("enabled", true).order("name");
      if (error) throw error;
      return (data as unknown as Vendor[]) ?? [];
    },
  });
  const itemsQ = useQuery({
    queryKey: ["rc", "items"],
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,item_code,name").eq("enabled", true).order("name");
      if (error) throw error;
      return (data as unknown as Item[]) ?? [];
    },
  });
  const cardsQ = useQuery({
    queryKey: ["rc", "cards"],
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_vendor_rate_cards" as never).select("*").order("updated_at", { ascending: false });
      if (error) throw error;
      return (data as unknown as RateCard[]) ?? [];
    },
  });

  const vendorMap = useMemo(() => new Map((vendorsQ.data ?? []).map((v) => [v.id, v])), [vendorsQ.data]);
  const itemMap = useMemo(() => new Map((itemsQ.data ?? []).map((i) => [i.id, i])), [itemsQ.data]);

  const rows = (cardsQ.data ?? []).filter((c) => {
    if (vendorFilter && c.vendor_id !== vendorFilter) return false;
    if (itemFilter && c.item_id !== itemFilter) return false;
    return true;
  });

  const saveBulkMut = useMutation({
    mutationFn: async ({ vendor_id, item_id, rows: formRows, existing }: { vendor_id: string; item_id: string; rows: Partial<RateCard>[]; existing: RateCard[] }) => {
      const existingBySize = new Map(existing.map((r) => [r.size_value || "", r]));
      const seenSizes = new Set<string>();
      let inserts = 0, updates = 0, deletes = 0;
      for (const f of formRows) {
        const sv = f.size_value || "";
        seenSizes.add(sv);
        const ex = existingBySize.get(sv);
        const hasPrice = Number(f.unit_price ?? 0) > 0;
        if (ex && !hasPrice) {
          const { error } = await supabase.from("inv_vendor_rate_cards" as never).delete().eq("id", ex.id);
          if (error) throw error;
          deletes++;
        } else if (ex) {
          const payload = { unit_price: Number(f.unit_price ?? 0), tax_percent: Number(f.tax_percent ?? 0), min_order_qty: Number(f.min_order_qty ?? 0), lead_time_days: Number(f.lead_time_days ?? 0), enabled: f.enabled ?? true };
          const { error } = await supabase.from("inv_vendor_rate_cards" as never).update(payload as never).eq("id", ex.id);
          if (error) throw error;
          updates++;
        } else if (hasPrice) {
          const payload = { vendor_id, item_id, size_value: sv, unit_price: Number(f.unit_price), tax_percent: Number(f.tax_percent ?? 0), min_order_qty: Number(f.min_order_qty ?? 0), lead_time_days: Number(f.lead_time_days ?? 0), enabled: f.enabled ?? true };
          const { error } = await supabase.from("inv_vendor_rate_cards" as never).insert(payload as never);
          if (error) throw error;
          inserts++;
        }
      }
      for (const [sv, ex] of existingBySize) {
        if (!seenSizes.has(sv)) {
          const { error } = await supabase.from("inv_vendor_rate_cards" as never).delete().eq("id", ex.id);
          if (error) throw error;
          deletes++;
        }
      }
      return { vendor_id, item_id, inserts, updates, deletes };
    },
    onSuccess: (res) => {
      const v = vendorMap.get(res.vendor_id)?.name ?? "";
      const i = itemMap.get(res.item_id)?.name ?? "";
      logInv("Vendor Rate Cards", "update", "inv_vendor_rate_cards", res.item_id, `${v} → ${i}`, { inserts: res.inserts, updates: res.updates, deletes: res.deletes });
      qc.invalidateQueries({ queryKey: ["rc"] });
      setOpen(false);
      setEditing(null);
      toast.success(`Saved (${res.inserts} added, ${res.updates} updated, ${res.deletes} removed)`);
    },
    onError: (e) => toast.error("Save failed: " + String(e)),
  });

  const delMut = useMutation({
    mutationFn: async (rc: RateCard) => {
      const { error } = await supabase.from("inv_vendor_rate_cards" as never).delete().eq("id", rc.id);
      if (error) throw error;
      return rc;
    },
    onSuccess: (rc) => {
      const v = vendorMap.get(rc.vendor_id)?.name ?? "";
      const i = itemMap.get(rc.item_id)?.name ?? "";
      logInv("Vendor Rate Cards", "delete", "inv_vendor_rate_cards", rc.id, `${v} → ${i}`);
      qc.invalidateQueries({ queryKey: ["rc"] });
      toast.success("Rate card deleted");
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vendor Rate Cards"
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        kpis={
          <>
            <PageStat
              label="Rate cards"
              value={(cardsQ.data ?? []).length.toLocaleString("en-IN")}
              sub={`${new Set((cardsQ.data ?? []).map((c) => c.item_id)).size} items · ${new Set((cardsQ.data ?? []).map((c) => c.vendor_id)).size} vendors`}
              active={!vendorFilter}
              onClick={() => setVendorFilter("")}
            />
            {topBreakdown(cardsQ.data ?? [], (c) => c.vendor_id, 3, "Other vendors").map((p) => (
              <PageStat
                key={p.key}
                label={p.other ? p.label : vendorMap.get(p.key)?.name ?? "Vendor"}
                value={p.count.toLocaleString("en-IN")}
                active={!p.other && vendorFilter === p.key}
                onClick={p.other ? undefined : () => setVendorFilter(vendorFilter === p.key ? "" : p.key)}
              />
            ))}
          </>
        }
        actions={<Button className="rounded-full" onClick={() => { setEditing(null); setOpen(true); }}><Plus className="h-4 w-4" />New Rate Card</Button>}
      />
      <section className="min-w-0 space-y-4 rounded-[22px] bg-card p-4 sm:p-6">
        <div className="min-w-0">
          <h2 className="text-lg font-medium leading-tight text-foreground">Rate cards</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">Who can supply what, at what price, with what lead time · {(cardsQ.data ?? []).length.toLocaleString("en-IN")} rate cards</p>
        </div>
        <RegisterTabs
          label="Rate card view"
          value={view}
          onChange={(v) => setView(v as "matrix" | "list" | "compare")}
          items={[
            { value: "matrix", label: "Capability Matrix" },
            { value: "list", label: "List", count: rows.length },
            { value: "compare", label: "Compare by Item" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Select value={vendorFilter || "all"} onValueChange={(v) => setVendorFilter(v === "all" ? "" : v)}>
            <SelectTrigger aria-label="Vendor" className="w-full sm:w-64 [&>span]:truncate"><SelectValue placeholder="All vendors" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All vendors</SelectItem>
              {(vendorsQ.data ?? []).map((v) => <SelectItem key={v.id} value={v.id}>{v.vendor_code} — {v.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={itemFilter || "all"} onValueChange={(v) => setItemFilter(v === "all" ? "" : v)}>
            <SelectTrigger aria-label="Item" className="w-full sm:w-64 [&>span]:truncate"><SelectValue placeholder="All items" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All items</SelectItem>
              {(itemsQ.data ?? []).map((i) => <SelectItem key={i.id} value={i.id}>{i.item_code} — {i.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

      {view === "matrix" ? (
        <MatrixView
          rows={cardsQ.data ?? []}
          vendors={(vendorsQ.data ?? []).filter((v) => !vendorFilter || v.id === vendorFilter)}
          items={(itemsQ.data ?? []).filter((i) => !itemFilter || i.id === itemFilter)}
          onCellClick={(vendor_id, item_id, existing) => {
            setEditing(existing ?? ({ vendor_id, item_id, size_value: "", unit_price: 0, tax_percent: 0, min_order_qty: 0, lead_time_days: 0, enabled: true } as RateCard));
            setOpen(true);
          }}
        />
      ) : view === "list" ? (
      <div className="overflow-auto rounded-[20px] border border-border">
        <table className="ios-table w-full text-sm">
          <thead className="text-[12px] text-muted-foreground">
            <tr className="border-b border-border">
              <th className="p-3 text-left font-medium">Item</th>
              <th className="p-3 text-left font-medium">Vendor</th>
              <th className="p-3 text-left font-medium">Size</th>
              <th className="p-3 text-right font-medium">Client Price</th>
              <th className="p-3 text-right font-medium">Tax %</th>
              <th className="p-3 text-right font-medium">MOQ</th>
              <th className="p-3 text-right font-medium">Lead (days)</th>
              <th className="p-3 text-center font-medium">Active</th>
              <th className="p-3" data-col="actions" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={9} className="p-6 text-center text-sm text-muted-foreground">No rate cards yet.</td></tr>
            ) : rows.map((r) => {
              const v = vendorMap.get(r.vendor_id);
              const i = itemMap.get(r.item_id);
              return (
                <tr key={r.id} className="border-t border-border hover:bg-secondary/70">
                  <td className="p-3" data-label="Item"><RegisterNameCell name={i?.name ?? "—"} secondary={i?.item_code} /></td>
                  <td className="p-3" data-label="Vendor">{v ? v.name : "—"}{v && <div className="text-[12px] text-muted-foreground">{v.vendor_code}</div>}</td>
                  <td className="p-3 text-muted-foreground" data-label="Size">{r.size_value || "—"}</td>
                  <td className="p-3 text-right tabular-nums font-medium" data-label="Client Price">₹{Number(r.unit_price).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                  <td className="p-3 text-right tabular-nums" data-label="Tax %">{r.tax_percent}%</td>
                  <td className="p-3 text-right tabular-nums" data-label="MOQ">{r.min_order_qty}</td>
                  <td className="p-3 text-right tabular-nums" data-label="Lead (days)">{r.lead_time_days}</td>
                  <td className="p-3 text-center" data-label="Active">{r.enabled ? "✓" : "—"}</td>
                  <td className="p-3 text-right" data-col="actions"><div className="inline-flex items-center gap-1">
                    <RecordViewButton
                      record={{
                        vendor: v ? `${v.vendor_code} — ${v.name}` : "—",
                        item: i ? `${i.item_code} — ${i.name}` : "—",
                        size: r.size_value || "—",
                        unit_price: `₹${Number(r.unit_price).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`,
                        tax_percent: `${r.tax_percent}%`,
                        min_order_qty: r.min_order_qty,
                        lead_time_days: r.lead_time_days,
                        enabled: r.enabled,
                      }}
                      title="Rate card"
                      labels={{ unit_price: "Unit price", tax_percent: "Tax %", min_order_qty: "Minimum order qty", lead_time_days: "Lead time (days)" }}
                      onEdit={() => { setEditing(r); setOpen(true); }}
                    />
                    <RowActionsMenu
                      label="More actions for this rate card"
                      actions={[
                        { label: "Edit", icon: Pencil, onClick: () => { setEditing(r); setOpen(true); } },
                        { label: "Delete", icon: Trash2, destructive: true, onClick: () => { if (confirm("Delete rate card?")) delMut.mutate(r); } },
                      ]}
                    />
                  </div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      ) : (
        <CompareView rows={rows.filter((r) => r.enabled)} vendorMap={vendorMap} itemMap={itemMap} />
      )}
      </section>

      <RateCardDialog
        open={open}
        onOpenChange={(v) => { setOpen(v); if (!v) setEditing(null); }}
        editing={editing}
        vendors={vendorsQ.data ?? []}
        items={itemsQ.data ?? []}
        allCards={cardsQ.data ?? []}
        onSave={(p) => saveBulkMut.mutate(p)}
        saving={saveBulkMut.isPending}
      />
    </div>
  );
}

type SizeRow = { size_value: string; unit_price: number; tax_percent: number; min_order_qty: number; lead_time_days: number; enabled: boolean };

function RateCardDialog({
  open, onOpenChange, editing, vendors, items, allCards, onSave, saving,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: RateCard | null;
  vendors: Vendor[];
  items: Item[];
  allCards: RateCard[];
  onSave: (p: { vendor_id: string; item_id: string; rows: Partial<RateCard>[]; existing: RateCard[] }) => void;
  saving: boolean;
}) {
  const [vendorId, setVendorId] = useState("");
  const [itemId, setItemId] = useState("");
  const [rows, setRows] = useState<SizeRow[]>([]);

  // reset when dialog opens
  useMemo(() => {
    setVendorId(editing?.vendor_id ?? "");
    setItemId(editing?.item_id ?? "");
    setRows([]);
  }, [editing, open]);

  // load sizes defined for this item
  const sizesQ = useQuery({
    queryKey: ["rc", "sizes", itemId],
    enabled: !!itemId && open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inv_item_sizes" as never)
        .select("size_value,sort_order")
        .eq("item_id", itemId)
        .eq("enabled", true)
        .order("sort_order");
      if (error) throw error;
      return (data as unknown as { size_value: string; sort_order: number }[]) ?? [];
    },
  });

  const existingForPair = useMemo(
    () => (vendorId && itemId ? allCards.filter((c) => c.vendor_id === vendorId && c.item_id === itemId) : []),
    [allCards, vendorId, itemId],
  );

  // build rows when sizes or existing change
  useMemo(() => {
    if (!vendorId || !itemId) { setRows([]); return; }
    const sizeList = sizesQ.data ?? [];
    const exBySize = new Map(existingForPair.map((r) => [r.size_value || "", r]));
    const sizes: string[] = sizeList.length > 0
      ? sizeList.map((s) => s.size_value || "")
      : [""];
    // include any existing rows whose size_value isn't in current size catalog
    for (const ex of existingForPair) {
      const sv = ex.size_value || "";
      if (!sizes.includes(sv)) sizes.push(sv);
    }
    setRows(sizes.map((sv) => {
      const ex = exBySize.get(sv);
      return ex
        ? { size_value: sv, unit_price: Number(ex.unit_price), tax_percent: Number(ex.tax_percent), min_order_qty: Number(ex.min_order_qty), lead_time_days: Number(ex.lead_time_days), enabled: ex.enabled }
        : { size_value: sv, unit_price: 0, tax_percent: 0, min_order_qty: 0, lead_time_days: 0, enabled: true };
    }));
  }, [vendorId, itemId, sizesQ.data, existingForPair]);

  const copyFromFirst = () => {
    if (!rows.length) return;
    const f = rows[0];
    setRows(rows.map((r, i) => i === 0 ? r : { ...r, unit_price: f.unit_price, tax_percent: f.tax_percent, min_order_qty: f.min_order_qty, lead_time_days: f.lead_time_days, enabled: f.enabled }));
  };

  const updateRow = (idx: number, patch: Partial<SizeRow>) => {
    setRows(rs => rs.map((r, i) => i === idx ? { ...r, ...patch } : r));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit" : "New"} Rate Card</DialogTitle>
          <div className="mt-1 text-xs text-muted-foreground">One row per size. Set price to 0 to skip / remove that size.</div>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Vendor</Label>
              <Select value={vendorId} onValueChange={setVendorId}>
                <SelectTrigger><SelectValue placeholder="Select vendor" /></SelectTrigger>
                <SelectContent>{vendors.map((v) => <SelectItem key={v.id} value={v.id}>{v.vendor_code} — {v.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label>Item</Label>
              <Select value={itemId} onValueChange={setItemId}>
                <SelectTrigger><SelectValue placeholder="Select item" /></SelectTrigger>
                <SelectContent>{items.map((i) => <SelectItem key={i.id} value={i.id}>{i.item_code} — {i.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          {vendorId && itemId ? (
            <div className="overflow-hidden rounded-xl border border-border">
              <div className="flex items-center justify-between border-b border-border bg-secondary/30 px-3 py-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {rows.length} size{rows.length === 1 ? "" : "s"} {(sizesQ.data?.length ?? 0) === 0 && "· no sizes defined on item — using a single base row"}
                </div>
                {rows.length > 1 && <Button size="sm" variant="ghost" onClick={copyFromFirst}>Copy first row to all</Button>}
              </div>
              <table className="ios-table w-full text-sm">
                <thead className="bg-secondary/10 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-2 py-2 text-left font-medium">Size</th>
                    <th className="px-2 py-2 text-right font-medium">Client Price (₹)</th>
                    <th className="px-2 py-2 text-right font-medium">Tax %</th>
                    <th className="px-2 py-2 text-right font-medium">MOQ</th>
                    <th className="px-2 py-2 text-right font-medium">Lead (d)</th>
                    <th className="px-2 py-2 text-center font-medium">Active</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => (
                    <tr key={idx} className="border-t border-border/60">
                      <td className="px-2 py-1.5 font-medium">{r.size_value || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-2 py-1.5"><Input type="number" step="0.01" className="h-9 text-right" value={r.unit_price === 0 ? "" : r.unit_price} onChange={(e) => updateRow(idx, { unit_price: e.target.value === "" ? 0 : Number(e.target.value) || 0 })} /></td>
                      <td className="px-2 py-1.5"><Input type="number" step="0.01" className="h-9 text-right" value={r.tax_percent === 0 ? "" : r.tax_percent} onChange={(e) => updateRow(idx, { tax_percent: e.target.value === "" ? 0 : Number(e.target.value) || 0 })} /></td>
                      <td className="px-2 py-1.5"><Input type="number" className="h-9 text-right" value={r.min_order_qty === 0 ? "" : r.min_order_qty} onChange={(e) => updateRow(idx, { min_order_qty: e.target.value === "" ? 0 : Number(e.target.value) || 0 })} /></td>
                      <td className="px-2 py-1.5"><Input type="number" className="h-9 text-right" value={r.lead_time_days === 0 ? "" : r.lead_time_days} onChange={(e) => updateRow(idx, { lead_time_days: e.target.value === "" ? 0 : Number(e.target.value) || 0 })} /></td>
                      <td className="px-2 py-1.5 text-center"><Switch checked={r.enabled} onCheckedChange={(v) => updateRow(idx, { enabled: v })} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Pick a vendor and item to load sizes.</div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}><X className="mr-1 h-4 w-4" />Cancel</Button>
          <Button onClick={() => onSave({ vendor_id: vendorId, item_id: itemId, rows, existing: existingForPair })} disabled={saving || !vendorId || !itemId || !rows.length}>
            <Save className="mr-1 h-4 w-4" />Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CompareView({ rows, vendorMap, itemMap }: { rows: RateCard[]; vendorMap: Map<string, Vendor>; itemMap: Map<string, Item> }) {
  const grouped = new Map<string, RateCard[]>();
  for (const r of rows) {
    const key = `${r.item_id}__${r.size_value}`;
    const arr = grouped.get(key) ?? [];
    arr.push(r);
    grouped.set(key, arr);
  }
  const groups = Array.from(grouped.entries())
    .map(([key, list]) => ({ key, list: [...list].sort((a, b) => a.unit_price - b.unit_price) }))
    .sort((a, b) => {
      const ia = itemMap.get(a.list[0].item_id)?.name ?? "";
      const ib = itemMap.get(b.list[0].item_id)?.name ?? "";
      return ia.localeCompare(ib);
    });

  if (!groups.length) {
    return <div className="rounded-[20px] border border-border p-6 text-center text-sm text-muted-foreground">No active rate cards to compare.</div>;
  }

  return (
    <div className="modern-business-form">
      {groups.map((g) => {
        const first = g.list[0];
        const item = itemMap.get(first.item_id);
        const min = g.list[0].unit_price;
        const max = g.list[g.list.length - 1].unit_price;
        return (
          <div key={g.key} className="overflow-hidden rounded-[20px] border border-border">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div>
                <div className="text-sm font-semibold">{item ? `${item.item_code} — ${item.name}` : "—"}{first.size_value && <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider">Size {first.size_value}</span>}</div>
                <div className="text-xs text-muted-foreground">{g.list.length} vendor{g.list.length === 1 ? "" : "s"} · spread ₹{min.toFixed(2)} – ₹{max.toFixed(2)}{min !== max && <> · {(((max - min) / min) * 100).toFixed(0)}% gap</>}</div>
              </div>
            </div>
            <table className="ios-table w-full text-sm">
              <thead className="bg-secondary/10 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Vendor</th>
                  <th className="px-4 py-2 text-right font-medium">Client Price</th>
                  <th className="px-4 py-2 text-right font-medium">Tax %</th>
                  <th className="px-4 py-2 text-right font-medium">MOQ</th>
                  <th className="px-4 py-2 text-right font-medium">Lead (days)</th>
                  <th className="px-4 py-2 text-right font-medium">vs Cheapest</th>
                </tr>
              </thead>
              <tbody>
                {g.list.map((r, idx) => {
                  const v = vendorMap.get(r.vendor_id);
                  const diff = idx === 0 ? 0 : ((r.unit_price - min) / min) * 100;
                  return (
                    <tr key={r.id} className="border-t border-border/60">
                      <td className="px-4 py-2">{idx === 0 && <span className="mr-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">Cheapest</span>}{v ? `${v.vendor_code} — ${v.name}` : "—"}</td>
                      <td className={`px-4 py-2 text-right tabular-nums font-semibold ${idx === 0 ? "text-emerald-600" : ""}`}>₹{r.unit_price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{r.tax_percent}%</td>
                      <td className="px-4 py-2 text-right tabular-nums">{r.min_order_qty}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{r.lead_time_days}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-xs text-muted-foreground">{idx === 0 ? "—" : `+${diff.toFixed(1)}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

function MatrixView({
  rows, vendors, items, onCellClick,
}: {
  rows: RateCard[];
  vendors: Vendor[];
  items: Item[];
  onCellClick: (vendor_id: string, item_id: string, existing: RateCard | null) => void;
}) {
  // index by item -> vendor -> all active rate cards (all sizes)
  const idx = new Map<string, Map<string, RateCard[]>>();
  for (const r of rows) {
    if (!r.enabled) continue;
    let m = idx.get(r.item_id);
    if (!m) { m = new Map(); idx.set(r.item_id, m); }
    const arr = m.get(r.vendor_id) ?? [];
    arr.push(r);
    m.set(r.vendor_id, arr);
  }
  if (!vendors.length || !items.length) {
    return <div className="rounded-[20px] border border-border p-6 text-center text-sm text-muted-foreground">Add vendors and items first.</div>;
  }
  return (
    <div className="overflow-auto rounded-[20px] border border-border">
      <table className="ios-table w-full text-sm">
        <thead className="text-[11px] text-muted-foreground">
          <tr>
            <th className="sticky left-0 z-10 bg-card p-3 text-left font-medium">Item ↓ &nbsp;/&nbsp; Vendor →</th>
            {vendors.map((v) => (
              <th key={v.id} className="p-3 text-center font-medium" title={v.name}>
                <div className="font-semibold text-foreground">{v.vendor_code}</div>
                <div className="truncate text-[10px] font-normal normal-case text-muted-foreground" style={{ maxWidth: 110 }}>{v.name}</div>
              </th>
            ))}
            <th className="p-3 text-center font-medium">Vendors</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => {
            const row = idx.get(it.id);
            // per-vendor cheapest for "Cheapest" highlight
            const cheapestPerVendor = new Map<string, number>();
            if (row) for (const [vid, arr] of row) cheapestPerVendor.set(vid, Math.min(...arr.map(r => r.unit_price)));
            const allMin = cheapestPerVendor.size ? Math.min(...cheapestPerVendor.values()) : 0;
            return (
              <tr key={it.id} className="border-t border-border/60">
                <td className="sticky left-0 z-10 bg-card p-3 font-medium">
                  <div>{it.name}</div>
                  <div className="text-[10px] font-normal text-muted-foreground">{it.item_code}</div>
                </td>
                {vendors.map((v) => {
                  const arr = row?.get(v.id) ?? [];
                  const has = arr.length > 0;
                  const min = has ? Math.min(...arr.map(r => r.unit_price)) : 0;
                  const max = has ? Math.max(...arr.map(r => r.unit_price)) : 0;
                  const cheapest = has && min === allMin && cheapestPerVendor.size > 1;
                  const firstRc = has ? arr[0] : null;
                  const tooltip = has
                    ? arr.map(r => `${r.size_value || "—"}: ₹${r.unit_price}`).join("\n") + `\nMOQ ${firstRc!.min_order_qty} · ${firstRc!.lead_time_days}d lead`
                    : "Not supplied — click to add capability";
                  return (
                    <td key={v.id} className="p-1 text-center">
                      <button
                        onClick={() => onCellClick(v.id, it.id, firstRc)}
                        className={`w-full rounded-md px-2 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                          has
                            ? cheapest
                              ? "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25"
                              : "bg-secondary/60 hover:bg-secondary"
                            : "text-muted-foreground/40 hover:bg-secondary/30"
                        }`}
                        title={tooltip}
                      >
                        {has ? (
                          <>
                            <div>{min === max ? `₹${min.toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : `₹${min.toLocaleString("en-IN")}–${max.toLocaleString("en-IN")}`}</div>
                            {arr.length > 1 && <div className="text-[9px] font-normal opacity-70">{arr.length} sizes</div>}
                          </>
                        ) : "—"}
                      </button>
                    </td>
                  );
                })}
                <td className="p-3 text-center text-xs font-semibold tabular-nums">{row?.size ?? 0}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="border-t border-border bg-secondary/20 px-4 py-2 text-[11px] text-muted-foreground">
        <span className="mr-3"><span className="inline-block h-2 w-2 rounded-sm bg-emerald-500/40" /> Cheapest vendor for that item</span>
        <span>Click any cell to add or edit a vendor's capability for that item.</span>
      </div>
    </div>
  );
}
