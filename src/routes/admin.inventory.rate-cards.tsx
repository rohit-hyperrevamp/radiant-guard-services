// Vendor price lists (inv_vendor_rate_cards). Purchase prices are secret: the
// table is readable/writable only with the explicit inventory::view_costs switch
// (useCanViewCosts), so everyone else sees a friendly "Money permission" card.
// "Price list" edits one vendor's prices per product / size ('' = all sizes);
// "Compare vendors" lines vendors up side by side via bestVendorPrices.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Lock, Plus, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { matchesSearch } from "@/lib/search-match";
import { useItemSizeOptions, type ItemSizeOptions } from "@/lib/inv-sizes";
import { bestVendorPrices, inr, productName, useCanViewCosts } from "@/lib/inventory-api";
import { logInv } from "@/lib/inv-helpers";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/inventory/rate-cards")({
  // ?vendor=<id> opens that vendor's price list (link from Vendors → products).
  validateSearch: (search: Record<string, unknown>): { vendor?: string } =>
    typeof search.vendor === "string" && search.vendor ? { vendor: search.vendor } : {},
  component: RateCardsPage,
});

type Vendor = { id: string; name: string; state: string };
type Item = { id: string; item_code: string; name: string; colour: string; item_group: string; is_sized: boolean };
type RateCard = {
  id: string; vendor_id: string; item_id: string; size_value: string; unit_price: number; tax_percent: number;
  min_order_qty: number; lead_time_days: number; enabled: boolean; valid_from: string | null; valid_to: string | null;
};
type DraftRow = {
  key: string; id?: string; item_id: string; size_value: string;
  unit_price: string; tax_percent: string; min_order_qty: string; lead_time_days: string; enabled: boolean;
};
const ALL_SIZES = "__all__";
const uid = () => Math.random().toString(36).slice(2, 10);
const toDraft = (c: RateCard): DraftRow => ({
  key: c.id, id: c.id, item_id: c.item_id, size_value: c.size_value ?? "", unit_price: String(c.unit_price ?? ""),
  tax_percent: String(c.tax_percent ?? ""), min_order_qty: String(c.min_order_qty ?? ""), lead_time_days: String(c.lead_time_days ?? ""), enabled: !!c.enabled,
});
const sameRow = (a: DraftRow, b: DraftRow) =>
  a.item_id === b.item_id && a.size_value === b.size_value && Number(a.unit_price) === Number(b.unit_price) && Number(a.tax_percent) === Number(b.tax_percent)
  && Number(a.min_order_qty) === Number(b.min_order_qty) && Number(a.lead_time_days) === Number(b.lead_time_days) && a.enabled === b.enabled;

function RateCardsPage() {
  const canCosts = useCanViewCosts();
  const sessionReady = useHasSupabaseSession();
  const [view, setView] = useSessionState<"list" | "compare">("admin.inventory.rate-cards:view", "list");
  const { vendor: linkedVendor } = Route.useSearch();
  useEffect(() => {
    if (linkedVendor) setView("list");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedVendor]);

  const vendorsQ = useQuery({
    queryKey: ["rc", "vendors"],
    enabled: sessionReady && canCosts,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_vendors" as never).select("id,name,state").eq("enabled", true).order("name");
      if (error) throw error;
      return ((data as unknown as Vendor[]) ?? []).map((v) => ({ ...v, state: v.state ?? "" }));
    },
  });
  const itemsQ = useQuery({
    queryKey: ["rc", "items"],
    enabled: sessionReady && canCosts,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,item_code,name,colour,item_group,is_sized").eq("enabled", true).order("name");
      if (error) throw error;
      return ((data as unknown as Item[]) ?? []).map((i) => ({ ...i, colour: i.colour ?? "", item_group: i.item_group ?? "" }));
    },
  });
  const cardsQ = useQuery({
    queryKey: ["rc", "cards"],
    enabled: sessionReady && canCosts,
    queryFn: async () => {
      const out: RateCard[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("inv_vendor_rate_cards" as never).select("*").order("id").range(from, from + 999);
        if (error) throw error;
        const rows = (data as unknown as RateCard[]) ?? [];
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    },
  });
  const { data: sizeOptions = new Map<string, ItemSizeOptions>() } = useItemSizeOptions();
  const vendors = vendorsQ.data ?? [];
  const items = itemsQ.data ?? [];
  const cards = cardsQ.data ?? [];

  if (!canCosts) {
    return (
      <div className="space-y-4">
        <PageHeader title="Vendor price lists" crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]} />
        <div className="mx-auto max-w-lg rounded-2xl border border-border bg-card p-8 text-center">
          <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-secondary"><Lock className="h-5 w-5 text-muted-foreground" /></span>
          <h2 className="text-lg font-semibold">You need the Money permission</h2>
          <p className="mt-1 text-sm text-muted-foreground">Vendor prices are kept private. Ask your administrator to turn on “Money — costs, purchase prices & margin” for you in Access Control.</p>
          <Button asChild variant="outline" className="mt-4 rounded-full"><Link to="/admin/inventory">Back to Uniform Manager</Link></Button>
        </div>
      </div>
    );
  }

  const activeCards = cards.filter((c) => c.enabled);
  const vendorsWithPrices = new Set(activeCards.map((c) => c.vendor_id)).size;
  const productsPriced = new Set(activeCards.map((c) => c.item_id)).size;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vendor price lists"
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        kpis={
          <>
            <PageStat label="Prices saved" value={activeCards.length.toLocaleString("en-IN")} sub="active rows" />
            <PageStat label="Vendors with prices" value={vendorsWithPrices.toLocaleString("en-IN")} />
            <PageStat label="Products priced" value={`${productsPriced.toLocaleString("en-IN")} of ${items.length.toLocaleString("en-IN")}`} />
          </>
        }
      />
      <RegisterTabs
        label="View"
        items={[{ value: "list", label: "Price list" }, { value: "compare", label: "Compare vendors" }]}
        value={view}
        onChange={(v) => setView(v as "list" | "compare")}
      />
      {view === "list"
        ? <PriceListView vendors={vendors} items={items} cards={cards} sizeOptions={sizeOptions} loading={cardsQ.isLoading} linkedVendor={linkedVendor} />
        : <CompareView vendors={vendors} items={items} cards={activeCards} />}
    </div>
  );
}

// -------------------------------------------------------------- price list --
function PriceListView({ vendors, items, cards, sizeOptions, loading, linkedVendor }: {
  vendors: Vendor[]; items: Item[]; cards: RateCard[]; sizeOptions: Map<string, ItemSizeOptions>; loading: boolean;
  linkedVendor?: string;
}) {
  const qc = useQueryClient();
  const { canSub } = useCurrentPermissions();
  const canEdit = canSub("inventory", "rate_cards", "edit");
  const [vendorId, setVendorId] = useSessionState("admin.inventory.rate-cards:vendor", "");
  useEffect(() => {
    if (linkedVendor && linkedVendor !== vendorId) { setVendorId(linkedVendor); setRows(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedVendor]);
  const [query, setQuery] = useSessionState("admin.inventory.rate-cards:query", "");
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const vendor = vendors.find((v) => v.id === vendorId);

  // Only rows without validity dates are edited here (the dated ones stay untouched).
  const original = useMemo(
    () => cards.filter((c) => c.vendor_id === vendorId && !c.valid_from && !c.valid_to).map(toDraft)
      .sort((a, b) => (itemMap.get(a.item_id)?.name ?? "").localeCompare(itemMap.get(b.item_id)?.name ?? "") || a.size_value.localeCompare(b.size_value)),
    [cards, vendorId, itemMap],
  );
  const [loadedFor, setLoadedFor] = useState<string>("");
  const sig = `${vendorId}|${original.map((o) => o.id).join(",")}`;
  if (!rows || loadedFor !== sig) {
    // (re)load the editable copy when the vendor or the saved data changes and nothing is being typed
    if (!rows || loadedFor.split("|")[0] !== vendorId || !dirty(rows, original, removed)) {
      setRows(original); setRemoved([]); setLoadedFor(sig);
    }
  }
  const draft = rows ?? original;
  const isDirty = dirty(draft, original, removed);
  const patch = (key: string, p: Partial<DraftRow>) => setRows((rs) => (rs ?? original).map((r) => (r.key === key ? { ...r, ...p } : r)));
  const shown = draft.filter((r) => {
    if (!query.trim()) return true;
    const it = itemMap.get(r.item_id);
    return matchesSearch(query, [it?.name, it?.colour, it?.item_group, r.size_value]);
  });

  async function save() {
    const seen = new Set<string>();
    for (const r of draft) {
      const it = itemMap.get(r.item_id);
      if (!it) { toast.error("Pick a product on every row"); return; }
      if (!(Number(r.unit_price) > 0)) { toast.error(`Type the price for ${productName(it.name, it.colour)}`); return; }
      const k = `${r.item_id}|${r.size_value}`;
      if (r.enabled && seen.has(k)) { toast.error(`${productName(it.name, it.colour)} ${r.size_value ? `size ${r.size_value}` : "(all sizes)"} is listed twice`); return; }
      if (r.enabled) seen.add(k);
    }
    setSaving(true);
    try {
      const orig = new Map(original.map((o) => [o.id as string, o]));
      const toRow = (r: DraftRow) => ({
        vendor_id: vendorId, item_id: r.item_id, size_value: r.size_value, unit_price: Number(r.unit_price) || 0,
        tax_percent: Number(r.tax_percent) || 0, min_order_qty: Math.max(0, Math.floor(Number(r.min_order_qty) || 0)),
        lead_time_days: Math.max(0, Math.floor(Number(r.lead_time_days) || 0)), enabled: r.enabled,
      });
      if (removed.length) {
        const { error } = await supabase.from("inv_vendor_rate_cards" as never).delete().in("id", removed);
        if (error) throw new Error(error.message);
      }
      for (const r of draft) {
        if (r.id) {
          const o = orig.get(r.id);
          if (o && sameRow(o, r)) continue;
          const { error } = await supabase.from("inv_vendor_rate_cards" as never).update(toRow(r) as never).eq("id", r.id);
          if (error) throw new Error(error.message);
        } else {
          const { data, error } = await supabase.from("inv_vendor_rate_cards" as never).insert(toRow(r) as never).select("id").single();
          if (error) throw new Error(error.message);
          // Remember it is stored, so saving again after a later row fails does not add it twice.
          const id = (data as unknown as { id: string }).id;
          setRows((rs) => rs?.map((x) => (x.key === r.key ? { ...x, id } : x)) ?? rs);
        }
      }
      void logInv("Inventory Rate Cards", "update", "inv_vendor_rate_cards", vendorId, vendor?.name ?? "Vendor price list");
      toast.success("Prices saved");
      // Reload the saved prices first, then drop the edit copy: dropping it before the
      // reload re-seeded it from the old (empty) list and the page showed nothing saved.
      await qc.invalidateQueries({ queryKey: ["rc", "cards"] });
      setRows(null);
      setRemoved([]);
      void qc.invalidateQueries({ queryKey: ["inv", "po-rate-cards"] });
      void qc.invalidateQueries({ queryKey: ["inv", "vendor-capabilities"] });
    } catch (e) {
      toast.error(errorText(e, "Could not save the prices"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RegisterCard
      title={vendor ? `${vendor.name} prices` : "Price list"}
      subtitle={vendor ? `${vendor.state || "State not set"} · price per piece before tax` : "Pick a vendor to see and change its prices."}
      search={vendorId ? <RegisterSearch value={query} onChange={setQuery} placeholder="Search product, colour, size…" /> : undefined}
      count={vendorId ? `${shown.length.toLocaleString("en-IN")} price${shown.length === 1 ? "" : "s"}` : undefined}
      actions={vendorId && canEdit ? (
        <Button variant="outline" className="rounded-full" onClick={() => setRows((rs) => [...(rs ?? original), { key: uid(), item_id: "", size_value: "", unit_price: "", tax_percent: "5", min_order_qty: "", lead_time_days: "", enabled: true }])}>
          <Plus className="h-4 w-4" />Add product
        </Button>
      ) : undefined}
    >
      <div className="px-5 pb-3 pt-1">
        <div className="w-full sm:w-80">
          <SearchSelect
            ariaLabel="Vendor"
            value={vendorId}
            onChange={async (v) => { if (isDirty && !(await confirmAction({ title: "Leave without saving?", description: "The price changes for this vendor are not saved yet.", confirmText: "Leave", cancelText: "Keep editing", destructive: true }))) return; setVendorId(v); setRows(null); }}
            options={vendors.map((v) => ({ value: v.id, label: v.name, hint: v.state || undefined }))}
            placeholder="Pick vendor"
            searchPlaceholder="Search vendor or state"
          />
        </div>
      </div>
      {!vendorId ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">Pick a vendor above.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Size</th>
                  <th className="px-4 py-3 text-right font-medium">Price ₹</th>
                  <th className="px-4 py-3 text-right font-medium">Tax %</th>
                  <th className="px-4 py-3 text-right font-medium">Min. order</th>
                  <th className="px-4 py-3 text-right font-medium">Days to deliver</th>
                  <th className="px-4 py-3 font-medium">In use</th>
                  <th className="px-4 py-3" data-col="actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((r) => {
                  const it = itemMap.get(r.item_id);
                  const opts = it ? sizeOptions.get(it.id)?.options ?? [] : [];
                  return (
                    <tr key={r.key}>
                      <td className="min-w-[14rem] px-4 py-2" data-label="Product">
                        {r.id ? (
                          <RegisterNameCell name={it ? productName(it.name, it.colour) : "Product"} avatarText={it?.name} secondary={it?.item_group || it?.item_code} />
                        ) : (
                          <SearchSelect ariaLabel="Product" value={r.item_id} disabled={!canEdit}
                            onChange={(v) => patch(r.key, { item_id: v, size_value: "" })}
                            options={items.map((i) => ({ value: i.id, label: productName(i.name, i.colour), hint: i.item_group || i.item_code }))}
                            placeholder="Pick product" searchPlaceholder="Search product" />
                        )}
                      </td>
                      <td className="min-w-[8rem] px-4 py-2" data-label="Size">
                        {it?.is_sized ? (
                          <Select value={r.size_value || ALL_SIZES} onValueChange={(v) => patch(r.key, { size_value: v === ALL_SIZES ? "" : v })} disabled={!canEdit}>
                            <SelectTrigger aria-label="Size" className="h-9"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={ALL_SIZES}>All sizes</SelectItem>
                              {r.size_value && !opts.includes(r.size_value) && <SelectItem value={r.size_value}>{r.size_value}</SelectItem>}
                              {opts.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        ) : <span className="text-muted-foreground">{it ? "One size" : "—"}</span>}
                      </td>
                      <td className="px-4 py-2" data-label="Price ₹"><Input type="number" min={0} step="0.01" inputMode="decimal" className="h-9 w-24 text-right" value={r.unit_price} disabled={!canEdit} onChange={(e) => patch(r.key, { unit_price: e.target.value })} /></td>
                      <td className="px-4 py-2" data-label="Tax %"><Input type="number" min={0} step="0.01" inputMode="decimal" className="h-9 w-20 text-right" value={r.tax_percent} disabled={!canEdit} onChange={(e) => patch(r.key, { tax_percent: e.target.value })} /></td>
                      <td className="px-4 py-2" data-label="Min. order"><Input type="number" min={0} step={1} inputMode="numeric" className="h-9 w-20 text-right" value={r.min_order_qty} disabled={!canEdit} onChange={(e) => patch(r.key, { min_order_qty: e.target.value })} /></td>
                      <td className="px-4 py-2" data-label="Days to deliver"><Input type="number" min={0} step={1} inputMode="numeric" className="h-9 w-20 text-right" value={r.lead_time_days} disabled={!canEdit} onChange={(e) => patch(r.key, { lead_time_days: e.target.value })} /></td>
                      <td className="px-4 py-2" data-label="In use"><Switch checked={r.enabled} disabled={!canEdit} onCheckedChange={(v) => patch(r.key, { enabled: v })} /></td>
                      <td className="px-4 py-2 text-right" data-col="actions">
                        {canEdit && (
                          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Remove price" onClick={() => {
                            if (r.id) setRemoved((x) => [...x, r.id as string]);
                            setRows((rs) => (rs ?? original).filter((x) => x.key !== r.key));
                          }}><Trash2 className="h-4 w-4" /></Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && (
                  <tr><td colSpan={8} className="px-5 py-10 text-center text-sm text-muted-foreground" data-label="">
                    {loading ? "Loading…" : draft.length ? "No prices match." : "No prices for this vendor yet. Tap Add product."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          {isDirty && canEdit && (
            <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-card/95 px-4 py-3">
              <span className="mr-auto text-sm text-muted-foreground">You have changes that are not saved.</span>
              <Button variant="ghost" className="rounded-full" disabled={saving} onClick={() => { setRows(original); setRemoved([]); }}><X className="h-4 w-4" />Undo</Button>
              <Button className="rounded-full" disabled={saving} onClick={() => void save()}><Save className="h-4 w-4" />{saving ? "Saving…" : "Save prices"}</Button>
            </div>
          )}
        </>
      )}
    </RegisterCard>
  );
}

function dirty(rows: DraftRow[], original: DraftRow[], removed: string[]): boolean {
  if (removed.length) return true;
  if (rows.length !== original.length) return true;
  const orig = new Map(original.map((o) => [o.key, o]));
  return rows.some((r) => { const o = orig.get(r.key); return !o || !sameRow(o, r); });
}

// ----------------------------------------------------------------- compare --
function CompareView({ vendors, items, cards }: { vendors: Vendor[]; items: Item[]; cards: RateCard[] }) {
  const [picked, setPicked] = useSessionState<string[]>("admin.inventory.rate-cards:compare", []);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const pricedItems = useMemo(() => new Set(cards.map((c) => c.item_id)), [cards]);

  // One row per product / size: sizes that have their own price, else "all sizes".
  const rowsOut = useMemo(() => {
    const out: { item_id: string; size: string }[] = [];
    for (const id of picked) {
      const sizes = Array.from(new Set(cards.filter((c) => c.item_id === id && c.size_value).map((c) => c.size_value))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (!sizes.length) out.push({ item_id: id, size: "" });
      for (const s of sizes) out.push({ item_id: id, size: s });
    }
    return out;
  }, [picked, cards]);
  const priceRows = useMemo(() => rowsOut.map((r) => ({ ...r, prices: new Map(bestVendorPrices(cards, r.item_id, r.size).map((p) => [p.vendor_id, p])) })), [rowsOut, cards]);
  const cols = vendors.filter((v) => priceRows.some((r) => r.prices.has(v.id)));
  const wins = new Map<string, number>();
  for (const r of priceRows) { const first = Array.from(r.prices.values()).sort((a, b) => a.landed - b.landed)[0]; if (first && r.prices.size > 1) wins.set(first.vendor_id, (wins.get(first.vendor_id) ?? 0) + 1); }

  return (
    <RegisterCard
      title="Compare vendors"
      subtitle="Price per piece with tax. Green = cheapest for that size."
    >
      <div className="flex w-full flex-wrap items-center gap-2 px-5 pb-3 pt-1">
        <div className="w-full sm:w-80">
          <SearchSelect ariaLabel="Add a product to compare" value=""
            onChange={(v) => { if (v && !picked.includes(v)) setPicked([...picked, v]); }}
            options={items.filter((i) => !picked.includes(i.id)).map((i) => ({ value: i.id, label: productName(i.name, i.colour), hint: pricedItems.has(i.id) ? i.item_group || undefined : "No prices yet" }))}
            placeholder="Add a product to compare" searchPlaceholder="Search product" />
        </div>
        {picked.map((id) => {
          const it = itemMap.get(id);
          return (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-[13px]">
              {it ? productName(it.name, it.colour) : "Product"}
              <button type="button" aria-label="Remove" className="rounded-full p-0.5 hover:bg-background/60" onClick={() => setPicked(picked.filter((x) => x !== id))}><X className="h-3.5 w-3.5" /></button>
            </span>
          );
        })}
      </div>
      {!picked.length ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">Add one or more products above to see every vendor's price side by side.</p>
      ) : !cols.length ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">No vendor has a price for these products yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary/50">
                <th className="sticky left-0 z-10 bg-secondary px-4 py-2 text-left text-xs font-medium text-muted-foreground">Product / size</th>
                {cols.map((v) => (
                  <th key={v.id} className="px-4 py-2 text-right">
                    <span className="block max-w-[10rem] truncate text-[13px] font-medium">{v.name}</span>
                    <span className="block text-[11px] font-normal text-muted-foreground">{v.state || "State not set"}{wins.get(v.id) ? ` · cheapest ×${wins.get(v.id)}` : ""}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {priceRows.map((r) => {
                const it = itemMap.get(r.item_id);
                const min = r.prices.size ? Math.min(...Array.from(r.prices.values()).map((p) => p.landed)) : null;
                return (
                  <tr key={`${r.item_id}|${r.size}`}>
                    <td className="sticky left-0 z-10 bg-card px-4 py-2">
                      <span className="block max-w-[12rem] truncate font-medium">{it ? productName(it.name, it.colour) : "Product"}</span>
                      <span className="text-[11px] text-muted-foreground">{r.size ? `Size ${r.size}` : "All sizes"}</span>
                    </td>
                    {cols.map((v) => {
                      const p = r.prices.get(v.id);
                      const best = p && min != null && p.landed === min && r.prices.size > 1;
                      return (
                        <td key={v.id} className={cn("px-4 py-2 text-right tabular-nums", best && "bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300")}>
                          {p ? <>{inr(p.landed)}<span className="block text-[11px] font-normal text-muted-foreground">{inr(p.unit_price)} + {p.tax_percent}%</span></> : <span className="text-muted-foreground">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="px-5 pb-4 pt-2"><Label className="text-xs font-normal text-muted-foreground">Prices come from each vendor's price list. Change them in the Price list tab.</Label></div>
    </RegisterCard>
  );
}
