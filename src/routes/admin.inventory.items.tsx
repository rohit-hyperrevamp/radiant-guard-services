import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { matchesProductVendor, vendorProductIds, type VendorProductLink } from "@/lib/inventory-vendor-filter";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { deleteInventoryProduct, productDeleteFailure } from "@/lib/inventory-product-delete";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { ScrollingText } from "@/components/ScrollingText";
import { useDeferredValue, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Edit2, Plus, Search, Trash2, PackageOpen, History, PackagePlus } from "lucide-react";
import { adjustStock, itemCostList, productName, useCanViewCosts } from "@/lib/inventory-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction, notifySaved } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { topBreakdown } from "@/lib/insight-parts";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCurrentPermissions } from "@/lib/rbac";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useSessionState } from "@/lib/use-session-state";
import { GuidedForm, useGuidedFormCloseGuard, useGuidedFormDraft, type GuidedFormStep } from "@/components/GuidedForm";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/inventory/items")({
  head: () => ({ meta: [
    { title: "Inventory Items — Radiant" },
    { name: "description", content: "Manage Radiant inventory items, categories, stock prices and purchase history." },
    { property: "og:title", content: "Inventory Items — Radiant" },
    { property: "og:description", content: "Manage Radiant inventory items, categories, stock prices and purchase history." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: ItemsPage,
});

type Category = { id: string; name: string };
type Item = {
  id: string;
  item_code: string;
  name: string;
  category_id: string | null;
  unit: string;
  is_sized: boolean;
  hsn_code: string;
  default_reorder_level: number;
  description: string;
  enabled: boolean;
  /** Colour is part of the product ("Shirt" · "Blue"); sizes stay the variant. */
  colour: string;
  /** Joins the colours of one garment (e.g. all "Shirt" colours). */
  item_group: string;
  /** What officers/guards are charged — not secret. */
  standard_issue_price: number;
};
type Payload = Omit<Item, "id" | "item_code">;
/** Purchase cost lives in the gated inv_item_costs table (Money switch only). */
type ItemCost = { item_id: string; standard_cost: number; last_purchase_price: number | null; last_purchase_vendor_id: string | null; last_purchase_at: string | null };

const MODULE = "Inventory Items";
const ENTITY = "inv_items";
const QK = ["inv", "items"] as const;
const CQK = ["inv", "categories"] as const;
const UNITS = ["pcs", "pair", "set", "meter", "kg"];

function rowToItem(r: Record<string, unknown>): Item {
  return {
    id: String(r.id),
    item_code: String(r.item_code ?? ""),
    name: String(r.name ?? ""),
    category_id: r.category_id ? String(r.category_id) : null,
    unit: String(r.unit ?? "pcs"),
    is_sized: Boolean(r.is_sized),
    hsn_code: String(r.hsn_code ?? ""),
    default_reorder_level: Number(r.default_reorder_level ?? 0),
    description: String(r.description ?? ""),
    enabled: Boolean(r.enabled ?? true),
    colour: String(r.colour ?? ""),
    item_group: String(r.item_group ?? ""),
    standard_issue_price: Number(r.standard_issue_price ?? 0),
  };
}

function ItemsPage() {
  const qc = useQueryClient();
  const sessionReady = useHasSupabaseSession();
  const canCosts = useCanViewCosts();
  const canEdit = useCurrentPermissions().canSub("inventory", "item_master", "edit");
  const { data: costRows = [] } = useQuery({
    queryKey: ["inv", "item-costs"],
    enabled: sessionReady && canCosts,
    queryFn: async (): Promise<ItemCost[]> => (await itemCostList()).map((c) => ({
      ...c, standard_cost: Number(c.standard_cost ?? 0), last_purchase_price: c.last_purchase_price == null ? null : Number(c.last_purchase_price),
    })),
  });
  const costMap = useMemo(() => new Map(costRows.map((c) => [c.item_id, c])), [costRows]);
  const [vendorFilter, setVendorFilter] = useSessionState("admin.inventory.items:vendorFilter", "all");
  const { data: vendors = [], isPending: vendorsLoading, error: vendorsError } = useQuery({
    queryKey: ["inv", "vendors", "product-filter"],
    enabled: sessionReady,
    queryFn: async () => {
      const rows: { id: string; name: string; vendor_code: string }[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from("inv_vendors" as never).select("id,name,vendor_code").order("name").order("id").range(offset, offset + 999);
        if (error) throw error;
        const batch = (data as unknown as typeof rows) ?? [];
        rows.push(...batch);
        if (batch.length < 1000) return rows;
      }
    },
  });
  const { data: vendorLinks = [], isFetching: vendorLinksLoading, error: vendorLinksError } = useQuery({
    queryKey: ["inv", "product-vendor-links", vendorFilter],
    enabled: sessionReady && vendorFilter !== "all",
    queryFn: async (): Promise<VendorProductLink[]> => {
      const links: VendorProductLink[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from("inv_vendor_rate_cards" as never).select("item_id,vendor_id").eq("vendor_id", vendorFilter).order("id").range(offset, offset + 999);
        if (error) throw error;
        const batch = (data as unknown as VendorProductLink[]) ?? [];
        links.push(...batch);
        if (batch.length < 1000) break;
      }
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from("inv_po_lines" as never).select("item_id,inv_purchase_orders!inner(vendor_id)").eq("inv_purchase_orders.vendor_id", vendorFilter).order("id").range(offset, offset + 999);
        if (error) throw error;
        const batch = (data as unknown as { item_id: string }[]) ?? [];
        links.push(...batch.map((row) => ({ item_id: row.item_id, vendor_id: vendorFilter })));
        if (batch.length < 1000) return links;
      }
    },
  });
  const linkedVendorIds = useMemo(() => vendorProductIds(vendorFilter, vendorLinks), [vendorFilter, vendorLinks]);
  const { data: items = [] } = useQuery({
    queryKey: QK,
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("*").order("name");
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });
  const { data: categories = [] } = useQuery({
    queryKey: CQK,
    enabled: sessionReady,
    queryFn: async (): Promise<Category[]> => {
      const { data, error } = await supabase.from("inv_item_categories" as never).select("id,name").eq("enabled", true).order("sort_order");
      if (error) throw error;
      return ((data as unknown) as Category[]) ?? [];
    },
  });
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);

  const [query, setQuery] = useSessionState("admin.inventory.items:query", "");
  const [catFilter, setCatFilter] = useSessionState("admin.inventory.items:catFilter", "all");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [deleteFailure, setDeleteFailure] = useState<{ linked: boolean; message: string } | null>(null);
  const [historyFor, setHistoryFor] = useState<Item | null>(null);
  const [stockFor, setStockFor] = useState<Item | null>(null);

  const [statusTab, setStatusTab] = useSessionState<"enabled" | "disabled" | "all">("admin.inventory.items:status", "enabled");
  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = items.filter((i) => {
      if (statusTab !== "all" && i.enabled !== (statusTab === "enabled")) return false;
      if (catFilter !== "all" && i.category_id !== catFilter) return false;
      if (!matchesProductVendor({ id: i.id, last_purchase_vendor_id: costMap.get(i.id)?.last_purchase_vendor_id ?? null }, vendorFilter, linkedVendorIds)) return false;
      return true;
    });
    return rankBySearch(list, q, (i) => [i.item_code, i.name, i.item_group, i.colour, i.hsn_code], (i) => (i.enabled ? 0 : 1));
  }, [items, deferredQuery, catFilter, vendorFilter, linkedVendorIds, costMap, statusTab]);
  const pg = usePagination(filtered);

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  const toRow = (p: Payload) => ({
    name: p.name.trim(),
    category_id: p.category_id,
    unit: p.unit,
    is_sized: p.is_sized,
    hsn_code: p.hsn_code.trim(),
    default_reorder_level: p.default_reorder_level,
    description: p.description.trim(),
    enabled: p.enabled,
    colour: p.colour.trim(),
    item_group: p.item_group.trim(),
    standard_issue_price: p.standard_issue_price,
  });
  const groups = useMemo(() => Array.from(new Set(items.map((i) => i.item_group.trim()).filter(Boolean))).sort(), [items]);

  /** Product already created in this "Add product" window: a retry after the sizes failed updates it. */
  const addedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (addOpen) addedIdRef.current = null;
  }, [addOpen]);
  const addMut = useMutation({
    mutationFn: async (p: Payload): Promise<string> => {
      if (!p.name.trim()) throw new Error("Name is required");
      const { data: seq, error: seqError } = await supabase.rpc("nextval" as never, { sequence_name: "inv_item_code_seq" } as never);
      if (seqError) throw seqError;
      const n = Number(seq ?? 0);
      const code = `ITM-${String(n || items.length + 1).padStart(3, "0")}`;
      const { data, error } = await supabase.from("inv_items" as never).insert({ ...toRow(p), item_code: code } as never).select("id").single();
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: productName(p.name, p.colour) });
      return (data as unknown as { id: string }).id;
    },
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase.from("inv_items" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: productName(p.name, p.colour) });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from("inv_items" as never).update({ enabled } as never).eq("id", id).select("id").single();
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      await deleteInventoryProduct(id, async (productId) => {
        const { data, error } = await supabase.from("inv_items" as never).delete().eq("id", productId).select("id").maybeSingle();
        return { data: data as { id: string } | null, error };
      });
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Products"
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        kpis={
          <>
            <PageStat
              label="Products"
              value={items.length.toLocaleString("en-IN")}
              sub={`${items.filter((i) => i.enabled).length.toLocaleString("en-IN")} enabled · ${categories.length} categories`}
              active={catFilter === "all"}
              onClick={() => setCatFilter("all")}
            />
            {topBreakdown(items, (i) => i.category_id ?? "", 3, "Other categories").map((p) => (
              <PageStat
                key={p.key}
                label={p.other ? p.label : catMap.get(p.key) ?? "Uncategorised"}
                value={p.count.toLocaleString("en-IN")}
                active={!p.other && catFilter === p.key}
                onClick={p.other || !catMap.has(p.key) ? undefined : () => setCatFilter(catFilter === p.key ? "all" : p.key)}
              />
            ))}
          </>
        }
        actions={
          <>
            <Button variant="outline" className="rounded-full" disabled={!filtered.length} onClick={() => downloadCsv("inventory-items", filtered.map((i) => ({ code: i.item_code, name: i.name, colour: i.colour, group: i.item_group, category: catMap.get(i.category_id ?? "") ?? "", unit: i.unit, sized: i.is_sized ? "Yes" : "No", hsn: i.hsn_code, reorder: i.default_reorder_level, enabled: i.enabled ? "Yes" : "No" })))}><Download className="h-4 w-4" />Export</Button>
            <Button className="rounded-full" hidden={!canEdit} onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" />Add Item</Button>
          </>
        }
      />

      <RegisterCard
        title="Product register"
        subtitle={`${items.length.toLocaleString("en-IN")} products · ${items.filter((i) => i.enabled).length.toLocaleString("en-IN")} enabled · ${categories.length} categories`}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={catFilter} onValueChange={setCatFilter}>
              <SelectTrigger className="h-10 w-full sm:w-56 [&>span]:truncate"><SelectValue placeholder="All categories" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={vendorFilter} onValueChange={setVendorFilter}>
              <SelectTrigger aria-label="Filter by vendor" disabled={vendorsLoading} className="h-10 w-full sm:w-56 [&>span]:truncate"><SelectValue placeholder="All vendors" /></SelectTrigger>
              <SelectContent searchable searchPlaceholder="Search vendors…">
                <SelectItem value="all">All vendors</SelectItem>
                {vendors.map((vendor) => <SelectItem key={vendor.id} value={vendor.id} textValue={`${vendor.name} ${vendor.vendor_code}`}>{vendor.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {(vendorsError || vendorLinksError) && <p role="alert" className="text-sm text-destructive">Could not load vendor information. Please try again.</p>}
            {vendorFilter !== "all" && vendorLinksLoading && <p role="status" className="text-sm text-muted-foreground">Loading vendor products…</p>}
          </div>
        }
        tabs={<RegisterTabs label="Product status" value={statusTab} onChange={(v) => setStatusTab(v as "enabled" | "disabled" | "all")} items={[{ value: "enabled", label: "Enabled", count: items.filter((x) => x.enabled).length }, { value: "disabled", label: "Disabled", count: items.filter((x) => !x.enabled).length }, { value: "all", label: "All", count: items.length }]} />}
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search items…" />}
        count={`${filtered.length.toLocaleString("en-IN")} product${filtered.length === 1 ? "" : "s"}`}
      >
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="text-left text-[12px] text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-5 py-3.5 font-medium">Product</th>
                <th className="px-5 py-3.5 font-medium">Category</th>
                <th className="px-5 py-3.5 font-medium">Unit</th>
                {canCosts && <th className="px-5 py-3.5 text-right font-medium">Purchase cost</th>}
                <th className="px-5 py-3.5 text-right font-medium">Issue price</th>
                {canCosts && <th className="px-5 py-3.5 text-right font-medium">Last bought at</th>}
                <th className="px-5 py-3.5 text-right font-medium">Reorder</th>
                <th className="px-5 py-3.5 font-medium">Enabled</th>
                <th className="px-5 py-3.5" data-col="actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((i) => {
                const cost = costMap.get(i.id);
                return (
                <tr key={i.id} className="hover:bg-secondary/70">
                  <td className="max-w-[280px] px-5 py-3" data-label="Product"><RegisterNameCell name={<ScrollingText text={productName(i.name, i.colour)} />} avatarText={i.name} secondary={[i.item_code, i.item_group && i.item_group !== i.name ? `Group ${i.item_group}` : "", i.hsn_code ? `HSN ${i.hsn_code}` : ""].filter(Boolean).join(" · ")} /></td>
                  <td className="px-5 py-3 text-muted-foreground" data-label="Category">{catMap.get(i.category_id ?? "") ?? "—"}</td>
                  <td className="px-5 py-3" data-label="Unit">{i.unit}{i.is_sized && <span className="ml-1 text-[11px] text-muted-foreground">· sized</span>}</td>
                  {canCosts && <td className="px-5 py-3 text-right tabular-nums" data-label="Purchase cost">{cost && cost.standard_cost > 0 ? `₹${cost.standard_cost.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "—"}</td>}
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Issue price">{i.standard_issue_price > 0 ? `₹${i.standard_issue_price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "—"}</td>
                  {canCosts && <td className="px-5 py-3 text-right tabular-nums" data-label="Last bought at">{cost?.last_purchase_price != null ? <><div>₹{cost.last_purchase_price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</div><div className="text-[11px] text-muted-foreground">{cost.last_purchase_at ? new Date(cost.last_purchase_at).toLocaleDateString("en-IN") : ""}</div></> : "—"}</td>}
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Reorder">{i.default_reorder_level}</td>
                  <td className="px-5 py-3" data-label="Enabled"><Switch aria-label={`${i.name} in use`} checked={i.enabled} disabled={!canEdit} onCheckedChange={(v) => toggleMut.mutate({ id: i.id, enabled: v }, { onSuccess: () => toast.success(v ? "Enabled" : "Disabled"), onError: (e) => toast.error(errorText(e, "Could not update the product")) })} /></td>
                  <td className="px-5 py-3 text-right" data-col="actions">
                    <div className="inline-flex items-center gap-1 whitespace-nowrap">
                      <RecordViewButton
                        record={i}
                        title="Item details"
                        onEdit={canEdit ? () => setEditing(i) : undefined}
                      />
                      <RowActionsMenu
                        label={`More actions for ${i.name}`}
                        actions={[
                          { label: "Add stock", icon: PackagePlus, onClick: () => setStockFor(i) },
                          { label: "Price history", icon: History, hidden: !canCosts, onClick: () => setHistoryFor(i) },
                          { label: "Edit", icon: Edit2, hidden: !canEdit, onClick: () => setEditing(i) },
                          { label: "Delete", icon: Trash2, hidden: !canEdit, destructive: true, onClick: () => { setDeleteFailure(null); setDeleting(i); } },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
                );
              })}
              {!filtered.length && <tr><td colSpan={canCosts ? 9 : 7} className="px-5 py-8 text-center text-sm text-muted-foreground">{vendorLinksLoading ? "Loading vendor products…" : "No products match the selected filters."}</td></tr>}
            </tbody>
          </table>
          <DataPagination {...pg} />
        </div>
      </RegisterCard>

      <ItemFormDialog open={addOpen} onOpenChange={setAddOpen} title="Add product" categories={categories} groups={groups} canCosts={canCosts} onSubmit={async (p) => { try { const made = addedIdRef.current; if (made) await updateMut.mutateAsync({ id: made, p }); const id = made ?? (await addMut.mutateAsync(p)); addedIdRef.current = id; void notifySaved({ title: "Saved", description: "Product added" }); return { error: null, id }; } catch (e) { return { error: errorText(e, "Failed") }; } }} />
      <ItemFormDialog open={!!editing} initial={editing} initialCost={editing ? costMap.get(editing.id) ?? null : null} onOpenChange={(o) => !o && setEditing(null)} title="Edit product" categories={categories} groups={groups} canCosts={canCosts} onSubmit={async (p) => { if (!editing) return { error: null }; try { await updateMut.mutateAsync({ id: editing.id, p }); void notifySaved({ title: "Saved", description: "Updated" }); return { error: null, id: editing.id }; } catch (e) { return { error: errorText(e, "Failed") }; } }} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => { if (!o && !deleteMut.isPending && !toggleMut.isPending) { setDeleting(null); setDeleteFailure(null); } }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{deleteFailure?.linked ? "Product has inventory history" : "Delete product?"}</AlertDialogTitle><AlertDialogDescription>{deleting && <span className="font-semibold">{deleting.name}</span>}<span className="mt-3 block">{deleteFailure?.message ?? "Permanently delete this product? Products with inventory history must be retained."}</span></AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMut.isPending || toggleMut.isPending}>Cancel</AlertDialogCancel>
            {deleteFailure?.linked ? (
              deleting?.enabled ? <Button disabled={toggleMut.isPending} onClick={async () => {
                if (!deleting) return;
                try { await toggleMut.mutateAsync({ id: deleting.id, enabled: false }); toast.success("Product disabled; inventory history retained"); setDeleting(null); setDeleteFailure(null); }
                catch (e) { toast.error(productDeleteFailure(e).message); }
              }}>{toggleMut.isPending ? "Disabling…" : "Disable product"}</Button> : null
            ) : <AlertDialogAction disabled={deleteMut.isPending} className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={async (event) => {
              event.preventDefault();
              if (!deleting) return;
              try { await deleteMut.mutateAsync(deleting.id); toast.success("Product deleted"); setDeleting(null); setDeleteFailure(null); }
              catch (e) { setDeleteFailure(productDeleteFailure(e)); }
            }}>{deleteMut.isPending ? "Deleting…" : "Delete"}</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PriceHistoryDialog item={historyFor} open={!!historyFor} onOpenChange={(o) => !o && setHistoryFor(null)} />
      <AddStockDialog item={stockFor} open={!!stockFor} onOpenChange={(o) => !o && setStockFor(null)} onDone={() => { qc.invalidateQueries({ queryKey: ["inv_stock_balances"] }); qc.invalidateQueries({ queryKey: ["inv_stock_movements"] }); qc.invalidateQueries({ queryKey: ["inv", "stock"] }); }} />
    </div>
  );
}

type SizeRow = { id?: string; size_value: string; reorder_level: number; enabled: boolean };

function ItemFormDialog({ open, onOpenChange, title, initial, initialCost, categories, groups, canCosts, onSubmit }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; initial?: Item | null; initialCost?: ItemCost | null; categories: Category[]; groups: string[]; canCosts: boolean; onSubmit: (p: Payload) => Promise<{ error: string | null; id?: string }> }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [unit, setUnit] = useState("pcs");
  const [isSized, setIsSized] = useState(false);
  const [hsn, setHsn] = useState("");
  const [reorder, setReorder] = useState(0);
  const [description, setDescription] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [colour, setColour] = useState("");
  const [itemGroup, setItemGroup] = useState("");
  const [stdCost, setStdCost] = useState(0);
  const [issuePrice, setIssuePrice] = useState(0);
  const [saving, setSaving] = useState(false);
  const [sizes, setSizes] = useState<SizeRow[]>([]);
  const [origSizes, setOrigSizes] = useState<SizeRow[]>([]);
  const [stepKey, setStepKey] = useState("details");

  useResetOnOpen(open, async () => {
    setName(initial?.name ?? "");
    setCategoryId(initial?.category_id ?? categories[0]?.id ?? "");
    setUnit(initial?.unit ?? "pcs");
    setIsSized(initial?.is_sized ?? false);
    setHsn(initial?.hsn_code ?? "");
    setReorder(initial?.default_reorder_level ?? 0);
    setDescription(initial?.description ?? "");
    setEnabled(initial?.enabled ?? true);
    setColour(initial?.colour ?? "");
    setItemGroup(initial?.item_group ?? "");
    setStdCost(initialCost?.standard_cost ?? 0);
    setIssuePrice(initial?.standard_issue_price ?? 0);
    setSizes([]); setOrigSizes([]);
    setStepKey("details");
    if (initial?.id) {
      const { data } = await supabase.from("inv_item_sizes" as never).select("id,size_value,reorder_level,enabled,sort_order").eq("item_id", initial.id).order("sort_order");
      const rows = ((data as unknown) as { id: string; size_value: string; reorder_level: number; enabled: boolean }[] | null) ?? [];
      const mapped: SizeRow[] = rows.map((r) => ({ id: r.id, size_value: r.size_value, reorder_level: Number(r.reorder_level ?? 0), enabled: Boolean(r.enabled) }));
      setSizes(mapped);
      setOrigSizes(mapped);
    }
  });

  const addSize = () => setSizes((s) => [...s, { size_value: "", reorder_level: 0, enabled: true }]);
  const updateSize = (i: number, patch: Partial<SizeRow>) => setSizes((s) => s.map((r, idx) => idx === i ? { ...r, ...patch } : r));
  const removeSize = (i: number) => setSizes((s) => s.filter((_, idx) => idx !== i));

  async function persistSizes(itemId: string) {
    const origById = new Map(origSizes.filter((s) => s.id).map((s) => [s.id!, s]));
    const seenIds = new Set<string>();
    for (let i = 0; i < sizes.length; i++) {
      const row = sizes[i];
      const sv = (row.size_value ?? "").trim();
      if (!sv) continue;
      if (row.id) {
        seenIds.add(row.id);
        const orig = origById.get(row.id);
        if (!orig || orig.size_value !== sv || orig.reorder_level !== row.reorder_level || orig.enabled !== row.enabled) {
          const { error } = await supabase.from("inv_item_sizes" as never).update({ size_value: sv, reorder_level: row.reorder_level, enabled: row.enabled, sort_order: i } as never).eq("id", row.id);
          if (error) throw error;
        }
      } else {
        // Saving again after one size failed must not trip over the sizes already stored.
        const { error } = await supabase.from("inv_item_sizes" as never).upsert({ item_id: itemId, size_value: sv, reorder_level: row.reorder_level, enabled: row.enabled, sort_order: i } as never, { onConflict: "item_id,size_value" });
        if (error) throw error;
      }
    }
    for (const orig of origSizes) {
      if (orig.id && !seenIds.has(orig.id)) {
        const { error } = await supabase.from("inv_item_sizes" as never).delete().eq("id", orig.id);
        if (error) throw error;
      }
    }
  }

  // Drafts live in browser storage: never put the secret purchase cost in them.
  type ItemDraft = Payload & { sizes: SizeRow[] };
  const draftValue = useMemo<ItemDraft>(() => ({
    name,
    category_id: categoryId || null,
    unit,
    is_sized: isSized,
    hsn_code: hsn,
    default_reorder_level: reorder,
    description,
    enabled,
    colour,
    item_group: itemGroup,
    standard_issue_price: issuePrice,
    sizes,
  }), [name, categoryId, unit, isSized, hsn, reorder, description, enabled, colour, itemGroup, issuePrice, sizes]);
  const restoreDraft = useCallback((value: ItemDraft) => {
    setName(value.name); setCategoryId(value.category_id ?? ""); setUnit(value.unit);
    setIsSized(value.is_sized); setHsn(value.hsn_code); setReorder(value.default_reorder_level);
    setDescription(value.description); setEnabled(value.enabled);
    setColour(value.colour ?? ""); setItemGroup(value.item_group ?? "");
    setIssuePrice(value.standard_issue_price); setSizes(value.sizes ?? []);
  }, []);
  const meaningfulDraft = useCallback((value: ItemDraft) => Boolean(value.name || value.hsn_code || value.sizes.length), []);
  const draft = useGuidedFormDraft({
    open,
    storageKey: initial ? null : "rg-wizard-draft-inventory-item",
    value: draftValue,
    onRestore: restoreDraft,
    isMeaningful: meaningfulDraft,
  });
  const steps: GuidedFormStep[] = [
    { key: "details", label: "Details", caption: "Product identity and category" },
    { key: "pricing", label: "Pricing & sizes", caption: "Costs, sizes and reorder levels" },
    { key: "review", label: "Review", caption: "Check and save the product" },
  ];
  const isStepComplete = (key: string): boolean => {
    if (key === "details") return Boolean(name.trim() && categoryId && unit);
    if (key === "pricing") return !isSized || sizes.every((size) => Boolean(size.size_value.trim()));
    return isStepComplete("details") && isStepComplete("pricing");
  };
  const requestStep = (key: string) => {
    const target = steps.findIndex((step) => step.key === key);
    if (target > 0 && !isStepComplete("details")) {
      toast.warning("Details are incomplete: enter the product name, category and unit");
    }
    if (target > 1 && !isStepComplete("pricing")) {
      toast.warning("Pricing is incomplete: complete each added size");
    }
    setStepKey(key);
  };

  async function saveItem() {
    if (!isStepComplete("details")) { toast.error("Enter the product name, category and unit"); setStepKey("details"); return; }
    if (!isStepComplete("pricing")) { toast.error("Complete each added size"); setStepKey("pricing"); return; }
    setSaving(true);
    const res = await onSubmit({ name, category_id: categoryId || null, unit, is_sized: isSized, hsn_code: hsn, default_reorder_level: reorder, description, enabled, colour, item_group: itemGroup, standard_issue_price: issuePrice });
    if (res.error) { setSaving(false); toast.error(res.error); return; }
    const targetId = res.id ?? initial?.id;
    try {
      if (targetId && isSized) await persistSizes(targetId);
      if (targetId && !isSized && origSizes.length) {
        const { error } = await supabase.from("inv_item_sizes" as never).delete().eq("item_id", targetId);
        if (error) throw error;
      }
      qc.invalidateQueries({ queryKey: ["rc"] });
      qc.invalidateQueries({ queryKey: ["inv", "item-size-options"] });
    } catch (e) {
      setSaving(false);
      toast.error("Product saved but sizes failed: " + (errorText(e, "Unknown")));
      return;
    }
    // Purchase cost is secret: only cost viewers see or change it (gated table).
    if (canCosts && targetId && stdCost !== (initialCost?.standard_cost ?? 0)) {
      const { error } = await supabase.from("inv_item_costs" as never)
        .upsert({ item_id: targetId, standard_cost: stdCost, updated_at: new Date().toISOString() } as never, { onConflict: "item_id" });
      if (error) toast.error("Product saved but purchase cost failed: " + error.message);
      qc.invalidateQueries({ queryKey: ["inv", "item-costs"] });
    }
    draft.clear();
    setSaving(false);
    onOpenChange(false);
  }

  const closeGuard = useGuidedFormCloseGuard(() => onOpenChange(false));
  return (
    <Dialog open={open} onOpenChange={closeGuard.onOpenChange}>
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-card p-0 sm:h-auto sm:max-h-[90dvh] sm:w-[94vw] sm:max-w-5xl sm:rounded-xl sm:border">
        <DialogHeader className="sr-only"><DialogTitle>{title}</DialogTitle><DialogDescription>Product setup</DialogDescription></DialogHeader>
        <GuidedForm closeGuardRef={closeGuard.ref} title={title} steps={steps} stepKey={stepKey} onStepChange={requestStep} isStepComplete={isStepComplete} onCancel={() => onOpenChange(false)} onSaveDraft={initial ? undefined : () => { draft.save(); toast.success("Draft saved"); }} onSubmit={() => void saveItem()} saving={saving} submitLabel="Save product">
        {draft.hasDraft && !initial && stepKey === "details" && <div className="mb-4 flex items-center justify-between rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm"><span className="text-muted-foreground">Saved draft available</span><Button size="sm" variant="outline" onClick={draft.restore}>Restore</Button></div>}
        {stepKey === "details" && <div className="modern-form-section">
          <div className="grid gap-2"><Label>Name<span className="ml-0.5 text-destructive">*</span></Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Security Shirt — Half Sleeve" /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2"><Label>Colour</Label><Input value={colour} onChange={(e) => setColour(e.target.value)} placeholder="e.g. Blue (leave empty if one colour)" /><div className="text-[11px] text-muted-foreground">Each colour is its own product. Sizes stay inside the product.</div></div>
            <div className="grid gap-2"><Label>Group</Label><Input value={itemGroup} onChange={(e) => setItemGroup(e.target.value)} list="inv-item-groups" placeholder="e.g. Shirt" /><datalist id="inv-item-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist><div className="text-[11px] text-muted-foreground">Puts the colours of one garment together.</div></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2"><Label>Category</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger><SelectValue placeholder="Pick" /></SelectTrigger>
                <SelectContent>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2"><Label>Counted in</Label>
              <Select value={unit} onValueChange={setUnit}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent></Select>
            </div>
          </div>
          <div className="grid gap-2"><Label>Description</Label><Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} /></div>
          <div className="modern-form-toggle"><div><div className="text-sm font-medium">Enabled</div><div className="text-xs text-muted-foreground">Visible in dropdowns</div></div><Switch checked={enabled} onCheckedChange={setEnabled} /></div>
        </div>}
        {stepKey === "pricing" && <div className="modern-form-section">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2"><Label>HSN Code</Label><Input value={hsn} onChange={(e) => setHsn(e.target.value)} placeholder="optional" /></div>
            <div className="grid gap-2"><Label>Reorder Level</Label><Input type="number" min={0} inputMode="numeric" value={reorder === 0 ? "" : reorder} onChange={(e) => setReorder(Number(e.target.value.replace(/^0+(?=\d)/, "")) || 0)} placeholder="0" /></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {canCosts && <div className="grid gap-2"><Label>Purchase cost ₹</Label><Input type="number" min={0} step="0.01" inputMode="decimal" value={stdCost === 0 ? "" : stdCost} onChange={(e) => setStdCost(Number(e.target.value.replace(/^0+(?=\d)/, "")) || 0)} placeholder="0.00" /><div className="text-[10px] text-muted-foreground">Secret — only people with the Money permission see it. Updates itself on every vendor delivery.</div></div>}
            <div className="grid gap-2"><Label>Issue price ₹</Label><Input type="number" min={0} step="0.01" inputMode="decimal" value={issuePrice === 0 ? "" : issuePrice} onChange={(e) => setIssuePrice(Number(e.target.value.replace(/^0+(?=\d)/, "")) || 0)} placeholder="0.00" /><div className="text-[10px] text-muted-foreground">What a guard / officer is charged for one piece.</div></div>
          </div>
          <div className="modern-form-toggle"><div><div className="text-sm font-medium">Sized item</div><div className="text-xs text-muted-foreground">Has size variants (S/M/L, shoe numbers, etc.)</div></div><Switch checked={isSized} onCheckedChange={setIsSized} /></div>
          {isSized && (
            <div className="rounded-lg border border-border p-3">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-sm font-medium">Sizes</div>
                <Button size="sm" variant="outline" data-no-confirm="true" onClick={addSize}><Plus className="mr-1 h-3 w-3" />Add size</Button>
              </div>
              {sizes.length === 0 ? (
                <div className="rounded-md border border-dashed border-border p-3 text-center text-xs text-muted-foreground">No sizes yet. Click "Add size" to define S, M, L, 40, 42 etc.</div>
              ) : (
                <table className="ios-table w-full text-sm">
                  <thead className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1 text-left font-medium">Size</th>
                      <th className="px-2 py-1 text-right font-medium">Reorder Level</th>
                      <th className="px-2 py-1 text-center font-medium">Active</th>
                      <th className="px-2 py-1" />
                    </tr>
                  </thead>
                  <tbody>
                    {sizes.map((s, i) => (
                      <tr key={i} className="border-t border-border/60">
                        <td className="px-2 py-1.5"><Input className="h-9" value={s.size_value} onChange={(e) => updateSize(i, { size_value: e.target.value })} placeholder="e.g. M, L, 40" /></td>
                        <td className="px-2 py-1.5"><Input className="h-9 text-right" type="number" min={0} value={s.reorder_level} onChange={(e) => updateSize(i, { reorder_level: Number(e.target.value) || 0 })} /></td>
                        <td className="px-2 py-1.5 text-center"><Switch checked={s.enabled} onCheckedChange={(v) => updateSize(i, { enabled: v })} /></td>
                        <td className="px-2 py-1.5 text-right"><Button size="sm" variant="ghost" className="h-8 w-8 p-0 hover:text-destructive" onClick={() => removeSize(i)}><Trash2 className="h-4 w-4" /></Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>}
        {stepKey === "review" && <div className="modern-form-section"><h3 className="modern-form-section-title">Review product</h3><dl className="grid gap-4 text-sm sm:grid-cols-2"><div><dt className="text-xs text-muted-foreground">Name</dt><dd className="mt-1 font-medium">{productName(name, colour)}</dd></div><div><dt className="text-xs text-muted-foreground">Unit</dt><dd className="mt-1 font-medium">{unit}</dd></div><div><dt className="text-xs text-muted-foreground">Colour</dt><dd className="mt-1 font-medium">{colour || "—"}</dd></div>{canCosts && <div><dt className="text-xs text-muted-foreground">Purchase cost</dt><dd className="mt-1 font-medium">₹{stdCost.toLocaleString("en-IN")}</dd></div>}<div><dt className="text-xs text-muted-foreground">Issue price</dt><dd className="mt-1 font-medium">₹{issuePrice.toLocaleString("en-IN")}</dd></div><div><dt className="text-xs text-muted-foreground">Sizes</dt><dd className="mt-1 font-medium">{isSized ? sizes.map((size) => size.size_value).filter(Boolean).join(", ") || "Not added" : "Not applicable"}</dd></div></dl></div>}
        </GuidedForm>
      </DialogContent>
    </Dialog>
  );
}

function useResetOnOpen(open: boolean, reset: () => void) {
  const [last, setLast] = useState(false);
  if (open !== last) { setLast(open); if (open) reset(); }
}

type HistoryRow = { po_number: string; po_date: string; vendor_name: string; size_value: string; ordered_qty: number; received_qty: number; unit_price: number; tax_percent: number };

function PriceHistoryDialog({ item, open, onOpenChange }: { item: Item | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["inv", "item-history", item?.id],
    enabled: !!item,
    queryFn: async (): Promise<HistoryRow[]> => {
      if (!item) return [];
      const { data: lines } = await supabase.from("inv_po_lines" as never).select("id,po_id,size_value,ordered_qty,received_qty").eq("item_id", item.id);
      const list = (lines as unknown as Record<string, unknown>[]) ?? [];
      if (!list.length) return [];
      // PO prices live in the gated inv_po_line_prices table (Money switch only).
      const { data: priceRows } = await supabase.from("inv_po_line_prices" as never).select("po_line_id,unit_price,tax_percent").in("po_line_id", list.map((l) => String(l.id)));
      const priceMap = new Map(((priceRows as unknown as { po_line_id: string; unit_price: number; tax_percent: number }[]) ?? []).map((p) => [p.po_line_id, p]));
      const poIds = Array.from(new Set(list.map((l) => String(l.po_id))));
      const { data: pos } = await supabase.from("inv_purchase_orders" as never).select("id,po_number,po_date,vendor_id").in("id", poIds);
      const poMap = new Map(((pos as unknown as Record<string, unknown>[]) ?? []).map((p) => [String(p.id), p]));
      const vendorIds = Array.from(new Set(((pos as unknown as Record<string, unknown>[]) ?? []).map((p) => String(p.vendor_id)).filter(Boolean)));
      const { data: vens } = vendorIds.length ? await supabase.from("inv_vendors" as never).select("id,name").in("id", vendorIds) : { data: [] };
      const venMap = new Map(((vens as unknown as Record<string, unknown>[]) ?? []).map((v) => [String(v.id), String(v.name)]));
      return list.map((l) => {
        const po = poMap.get(String(l.po_id));
        return {
          po_number: po ? String(po.po_number) : "—",
          po_date: po ? String(po.po_date) : "",
          vendor_name: po && po.vendor_id ? venMap.get(String(po.vendor_id)) ?? "—" : "—",
          size_value: String(l.size_value ?? ""),
          ordered_qty: Number(l.ordered_qty ?? 0),
          received_qty: Number(l.received_qty ?? 0),
          unit_price: Number(priceMap.get(String(l.id))?.unit_price ?? 0),
          tax_percent: Number(priceMap.get(String(l.id))?.tax_percent ?? 0),
        };
      }).sort((a, b) => (b.po_date || "").localeCompare(a.po_date || ""));
    },
  });

  const stats = useMemo(() => {
    if (!rows.length) return null;
    const prices = rows.map((r) => r.unit_price).filter((p) => p > 0);
    if (!prices.length) return null;
    return {
      min: Math.min(...prices),
      max: Math.max(...prices),
      avg: prices.reduce((s, p) => s + p, 0) / prices.length,
      count: prices.length,
    };
  }, [rows]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Price History — {item?.name}</DialogTitle>
          <DialogDescription>All purchase order lines across all vendors for this item.</DialogDescription>
        </DialogHeader>
        {stats && (
          <div className="mb-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border text-center text-xs sm:grid-cols-4">
            <div className="min-w-0 bg-card p-2.5"><div className="text-muted-foreground">Min</div><div className="truncate text-base font-semibold tabular-nums">₹{stats.min.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</div></div>
            <div className="min-w-0 bg-card p-2.5"><div className="text-muted-foreground">Avg</div><div className="truncate text-base font-semibold tabular-nums">₹{stats.avg.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</div></div>
            <div className="min-w-0 bg-card p-2.5"><div className="text-muted-foreground">Max</div><div className="truncate text-base font-semibold tabular-nums">₹{stats.max.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</div></div>
            <div className="min-w-0 bg-card p-2.5"><div className="text-muted-foreground">PO Lines</div><div className="truncate text-base font-semibold tabular-nums">{stats.count}</div></div>
          </div>
        )}
        <div className="overflow-x-clip rounded-xl border border-border">
          <table className="ios-table w-full text-sm">
            <thead className="bg-secondary/60 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">PO #</th>
                <th className="px-3 py-2">Vendor</th>
                <th className="px-3 py-2">Size</th>
                <th className="px-3 py-2 text-right">Ordered</th>
                <th className="px-3 py-2 text-right">Received</th>
                <th className="px-3 py-2 text-right">Price ₹</th>
                <th className="px-3 py-2 text-right">Tax %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">Loading…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">No purchase history yet.</td></tr>
              ) : rows.map((r, idx) => {
                const isCheapest = stats && r.unit_price === stats.min;
                const isExpensive = stats && r.unit_price === stats.max && stats.min !== stats.max;
                return (
                  <tr key={idx}>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{r.po_date}</td>
                    <td className="px-3 py-2 font-mono text-xs">{r.po_number}</td>
                    <td className="px-3 py-2 font-medium">{r.vendor_name}</td>
                    <td className="px-3 py-2 text-xs">{r.size_value || "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.ordered_qty}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.received_qty}</td>
                    <td className={`px-3 py-2 text-right tabular-nums font-semibold ${isCheapest ? "text-emerald-600" : isExpensive ? "text-rose-600" : ""}`}>₹{r.unit_price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-xs text-muted-foreground">{r.tax_percent}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AddStockDialog({ item, open, onOpenChange, onDone }: { item: Item | null; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [warehouseId, setWarehouseId] = useState("");
  const [sizeValue, setSizeValue] = useState("");
  const [qty, setQty] = useState<number>(0);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const { data: warehouses = [] } = useQuery({
    queryKey: ["inv", "warehouses", "enabled"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_warehouses" as never).select("id,name,warehouse_code,is_default,enabled").eq("enabled", true).order("name");
      if (error) throw error;
      return ((data as unknown) as Array<{ id: string; name: string; warehouse_code: string; is_default: boolean }>) ?? [];
    },
  });

  const { data: sizes = [] } = useQuery({
    queryKey: ["inv", "item-sizes", item?.id],
    enabled: !!item?.id && !!item?.is_sized && open,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_item_sizes" as never).select("size_value,enabled,sort_order").eq("item_id", item!.id).eq("enabled", true).order("sort_order");
      if (error) throw error;
      return ((data as unknown) as Array<{ size_value: string }>) ?? [];
    },
  });

  useResetOnOpen(open, () => {
    setSizeValue("");
    setQty(0);
    setNotes("");
    setWarehouseId("");
  });

  // Auto-pick default/first warehouse once loaded
  if (open && !warehouseId && warehouses.length) {
    const def = warehouses.find((w) => w.is_default) ?? warehouses[0];
    if (def) setWarehouseId(def.id);
  }

  async function submit() {
    if (!item) return;
    if (!warehouseId) { toast.error("Pick a warehouse"); return; }
    if (item.is_sized && !sizeValue) { toast.error("Pick a size"); return; }
    if (!qty || qty <= 0) { toast.error("Enter quantity greater than zero"); return; }
    setSaving(true);
    try {
      await adjustStock({
        location_type: "warehouse",
        location_id: warehouseId,
        reason: notes.trim() || "Opening stock",
        lines: [{ item_id: item.id, size_value: item.is_sized ? sizeValue : "", qty_change: qty }],
      });
      void logActivity({ module: MODULE, action: "create", entityType: "inv_stock_movements", entityLabel: `+${qty} ${item.unit} of ${item.name}${item.is_sized ? ` (${sizeValue})` : ""}` });
      toast.success(`Added ${qty} ${item.unit} to stock`);
      onDone();
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Failed to add stock"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Stock — {item?.name}</DialogTitle>
          <DialogDescription>Quickly add quantity to a warehouse. Reflects everywhere immediately.</DialogDescription>
        </DialogHeader>
        <div className="modern-form-section">
          <div className="grid gap-2">
            <Label>Warehouse</Label>
            <Select value={warehouseId} onValueChange={setWarehouseId}>
              <SelectTrigger><SelectValue placeholder="Pick warehouse" /></SelectTrigger>
              <SelectContent>
                {warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}{w.is_default ? " (Default)" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {item?.is_sized && (
            <div className="grid gap-2">
              <Label>Size</Label>
              {sizes.length === 0 ? (
                <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">No sizes defined. Edit the item to add sizes first.</div>
              ) : (
                <Select value={sizeValue} onValueChange={setSizeValue}>
                  <SelectTrigger><SelectValue placeholder="Pick size" /></SelectTrigger>
                  <SelectContent>
                    {sizes.map((s) => <SelectItem key={s.size_value} value={s.size_value}>{s.size_value}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
          <div className="grid gap-2">
            <Label>Quantity ({item?.unit ?? "pcs"})</Label>
            <Input type="number" min={1} step={1} inputMode="numeric" value={qty === 0 ? "" : qty} onChange={(e) => setQty(Number(e.target.value.replace(/^0+(?=\d)/, "")) || 0)} placeholder="e.g. 100" />
          </div>
          <div className="grid gap-2">
            <Label>Reason</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opening stock (default) or stock count" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? "Adding…" : "Add Stock"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
