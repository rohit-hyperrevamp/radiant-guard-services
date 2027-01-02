// Deliveries — read-only register of vendor deliveries (inv_goods_receipts kind
// 'vendor'). Receiving happens on the purchase order ("Receive a delivery"),
// never here. Second tab: stock sent back to vendors (inv_vendor_returns) with
// the one write on this page, "Send damaged stock back to vendor" →
// inv_return_to_vendor (server checks permission, stock and idempotency).
import { OldRecordsButton } from "@/components/OldRecordsButton";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { FileText, PackageX, Plus, Trash2, Undo2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchSelect } from "@/components/SearchSelect";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { matchesSearch } from "@/lib/search-match";
import { newRequestKey, productName, returnToVendor } from "@/lib/inventory-api";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/inventory/goods-receipts")({
  // ?return=<store id> opens "Send back to vendor" for that store (link from Stock → Damaged stock).
  validateSearch: (s: Record<string, unknown>): { return?: string } =>
    typeof s.return === "string" && s.return ? { return: s.return } : {},
  component: DeliveriesPage,
});

type Grn = { id: string; grn_number: string; receipt_date: string; po_id: string | null; vendor_id: string | null; vendor_challan_number: string; warehouse_id: string | null };
type VendorReturn = { id: string; return_number: string; vendor_id: string; warehouse_id: string; po_id: string | null; return_date: string; from_stock: "defective" | "good"; challan_number: string; reason: string };
type Vendor = { id: string; name: string; state: string; enabled: boolean };
type Item = { id: string; name: string; colour: string; is_sized: boolean };
type Warehouse = { id: string; name: string; is_default: boolean };
type Po = { id: string; po_number: string; vendor_id: string | null; destination_warehouse_id: string | null };

async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data as T[]) ?? [];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  const x = new Date(d.length === 10 ? `${d}T00:00:00` : d);
  return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function DeliveriesPage() {
  const qc = useQueryClient();
  const sessionReady = useHasSupabaseSession();
  const { canSub } = useCurrentPermissions();
  const canReturn = canSub("inventory", "goods_receipts", "edit");
  const navigate = useNavigate();
  const [tab, setTab] = useSessionState<"deliveries" | "returns">("admin.inventory.goods-receipts:tab", "deliveries");
  const [query, setQuery] = useSessionState("admin.inventory.goods-receipts:query", "");
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnPreset, setReturnPreset] = useState<{ vendor_id?: string; po_id?: string; warehouse_id?: string } | null>(null);

  const grnsQ = useQuery({
    queryKey: ["inv", "vendor-grns"],
    enabled: sessionReady,
    queryFn: () => fetchAll<Grn>((a, b) => supabase.from("inv_goods_receipts" as never)
      .select("id,grn_number,receipt_date,po_id,vendor_id,vendor_challan_number,warehouse_id").eq("kind", "vendor")
      .order("receipt_date", { ascending: false }).order("id").range(a, b)),
  });
  const grnLinesQ = useQuery({
    queryKey: ["inv", "vendor-grn-lines"],
    enabled: sessionReady,
    queryFn: () => fetchAll<{ grn_id: string; accepted_qty: number; rejected_qty: number }>((a, b) =>
      supabase.from("inv_goods_receipt_lines" as never).select("grn_id,accepted_qty,rejected_qty,inv_goods_receipts!inner(kind)")
        .eq("inv_goods_receipts.kind", "vendor").order("id").range(a, b)),
  });
  const returnsQ = useQuery({
    queryKey: ["inv", "vendor-returns"],
    enabled: sessionReady,
    queryFn: () => fetchAll<VendorReturn>((a, b) => supabase.from("inv_vendor_returns" as never)
      .select("id,return_number,vendor_id,warehouse_id,po_id,return_date,from_stock,challan_number,reason")
      .order("created_at", { ascending: false }).order("id").range(a, b)),
  });
  const returnLinesQ = useQuery({
    queryKey: ["inv", "vendor-return-lines"],
    enabled: sessionReady,
    queryFn: () => fetchAll<{ return_id: string; item_id: string; size_value: string; qty: number }>((a, b) =>
      supabase.from("inv_vendor_return_lines" as never).select("return_id,item_id,size_value,qty").order("id").range(a, b)),
  });
  const { data: vendors = [] } = useQuery({
    queryKey: ["inv", "deliveries-vendors"],
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_vendors" as never).select("id,name,state,enabled").order("name");
      if (error) throw error;
      return ((data as unknown as Vendor[]) ?? []).map((v) => ({ ...v, state: v.state ?? "" }));
    },
  });
  const { data: items = [] } = useQuery({
    queryKey: ["inv", "deliveries-items"],
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,name,colour,is_sized").order("name");
      if (error) throw error;
      return ((data as unknown as Item[]) ?? []).map((i) => ({ ...i, colour: i.colour ?? "" }));
    },
  });
  const { data: warehouses = [] } = useQuery({
    queryKey: ["inv", "deliveries-warehouses"],
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_warehouses" as never).select("id,name,is_default").eq("enabled", true).order("name");
      if (error) throw error;
      return (data as unknown as Warehouse[]) ?? [];
    },
  });
  const { data: pos = [] } = useQuery({
    queryKey: ["inv", "deliveries-pos"],
    enabled: sessionReady,
    queryFn: () => fetchAll<Po>((a, b) => supabase.from("inv_purchase_orders" as never)
      .select("id,po_number,vendor_id,destination_warehouse_id").eq("po_type", "vendor").order("created_at", { ascending: false }).order("id").range(a, b)),
  });

  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const poMap = useMemo(() => new Map(pos.map((p) => [p.id, p])), [pos]);
  const whMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w])), [warehouses]);
  const grnQty = useMemo(() => {
    const m = new Map<string, { acc: number; rej: number }>();
    for (const l of grnLinesQ.data ?? []) {
      const c = m.get(l.grn_id) ?? { acc: 0, rej: 0 };
      c.acc += Number(l.accepted_qty) || 0; c.rej += Number(l.rejected_qty) || 0;
      m.set(l.grn_id, c);
    }
    return m;
  }, [grnLinesQ.data]);
  const returnLines = useMemo(() => {
    const m = new Map<string, { item_id: string; size_value: string; qty: number }[]>();
    for (const l of returnLinesQ.data ?? []) m.set(l.return_id, [...(m.get(l.return_id) ?? []), l]);
    return m;
  }, [returnLinesQ.data]);

  const grns = grnsQ.data ?? [];
  const returns = returnsQ.data ?? [];
  const deferredQuery = useDeferredValue(query);
  const filteredGrns = useMemo(() => grns.filter((g) => {
    if (!deferredQuery.trim()) return true;
    const v = g.vendor_id ? vendorMap.get(g.vendor_id) : undefined;
    return matchesSearch(deferredQuery, [g.grn_number, g.vendor_challan_number, v?.name, v?.state, g.po_id ? poMap.get(g.po_id)?.po_number : ""]);
  }), [grns, deferredQuery, vendorMap, poMap]);
  const filteredReturns = useMemo(() => returns.filter((r) => {
    if (!deferredQuery.trim()) return true;
    const v = vendorMap.get(r.vendor_id);
    return matchesSearch(deferredQuery, [r.return_number, r.challan_number, r.reason, v?.name, r.po_id ? poMap.get(r.po_id)?.po_number : ""]);
  }), [returns, deferredQuery, vendorMap, poMap]);
  const pgGrn = usePagination(filteredGrns);
  const pgRet = usePagination(filteredReturns);

  const totalAcc = Array.from(grnQty.values()).reduce((s, x) => s + x.acc, 0);
  const totalRej = Array.from(grnQty.values()).reduce((s, x) => s + x.rej, 0);
  const totalBack = (returnLinesQ.data ?? []).reduce((s, l) => s + (Number(l.qty) || 0), 0);
  const itemLabel = (id: string, size: string) => {
    const it = itemMap.get(id);
    return `${it ? productName(it.name, it.colour) : "Item"}${size ? ` (${size})` : ""}`;
  };
  const openReturn = (preset: { vendor_id?: string; po_id?: string; warehouse_id?: string } | null) => { setReturnPreset(preset); setReturnOpen(true); };
  const search = Route.useSearch();
  const openedFor = useRef("");
  useEffect(() => {
    if (!search.return || !canReturn || openedFor.current === search.return || !warehouses.length) return;
    openedFor.current = search.return;
    setTab("returns");
    openReturn(whMap.has(search.return) ? { warehouse_id: search.return } : null);
    void navigate({ to: "/admin/inventory/goods-receipts", search: {}, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.return, canReturn, warehouses.length]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Deliveries"
        actions={<OldRecordsButton label="Old deliveries" kinds={["delivery_challan"]} />}
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        primaryAction={canReturn ? { label: "Send damaged stock back to vendor", icon: Undo2, onClick: () => openReturn(null) } : undefined}
        kpis={
          <>
            <PageStat label="Deliveries" value={grns.length.toLocaleString("en-IN")} sub="from vendors" active={tab === "deliveries"} onClick={() => setTab("deliveries")} />
            <PageStat label="Pieces accepted" value={totalAcc.toLocaleString("en-IN")} />
            <PageStat label="Pieces rejected" value={totalRej.toLocaleString("en-IN")} />
            <PageStat label="Sent back to vendor" value={totalBack.toLocaleString("en-IN")} sub="pieces" active={tab === "returns"} onClick={() => setTab("returns")} />
          </>
        }
      />

      <RegisterCard
        title={tab === "deliveries" ? "Vendor deliveries" : "Sent back to vendor"}
        subtitle={tab === "deliveries"
          ? <>Every delivery received against a purchase order. To receive a new one, open the order in <Link to="/admin/inventory/purchase-orders" className="font-medium text-accent underline-offset-2 hover:underline">Purchase orders</Link>.</>
          : "Damaged or extra stock returned to the vendor."}
        tabs={<RegisterTabs label="Show" value={tab} onChange={(v) => setTab(v as "deliveries" | "returns")}
          items={[{ value: "deliveries", label: "Deliveries", count: grns.length }, { value: "returns", label: "Sent back to vendor", count: returns.length }]} />}
        search={<RegisterSearch value={query} onChange={setQuery} placeholder={tab === "deliveries" ? "Search delivery, challan, vendor, order…" : "Search return no., vendor, reason…"} />}
        count={tab === "deliveries" ? `${filteredGrns.length.toLocaleString("en-IN")} deliver${filteredGrns.length === 1 ? "y" : "ies"}` : `${filteredReturns.length.toLocaleString("en-IN")} return${filteredReturns.length === 1 ? "" : "s"}`}
      >
        {tab === "deliveries" ? (
          <div className="overflow-x-auto">
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Delivery</th>
                  <th className="px-5 py-3.5 font-medium">Date</th>
                  <th className="px-5 py-3.5 font-medium">Order</th>
                  <th className="px-5 py-3.5 font-medium">Challan</th>
                  <th className="px-5 py-3.5 text-right font-medium">Accepted</th>
                  <th className="px-5 py-3.5 text-right font-medium">Rejected</th>
                  <th className="px-5 py-3.5" data-col="actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pgGrn.pageRows.map((g) => {
                  const v = g.vendor_id ? vendorMap.get(g.vendor_id) : undefined;
                  const q = grnQty.get(g.id) ?? { acc: 0, rej: 0 };
                  const po = g.po_id ? poMap.get(g.po_id) : undefined;
                  return (
                    <tr key={g.id} className="hover:bg-secondary/70">
                      <td className="px-5 py-3" data-label="Delivery"><RegisterNameCell name={g.grn_number} avatarText={v?.name ?? g.grn_number} secondary={[v?.name ?? "Vendor", v?.state].filter(Boolean).join(" · ")} /></td>
                      <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground tabular-nums" data-label="Date">{fmtDate(g.receipt_date)}</td>
                      <td className="px-5 py-3" data-label="Order">
                        {g.po_id ? <Link to="/admin/inventory/purchase-orders" search={{ id: g.po_id }} className="font-medium text-accent underline-offset-2 hover:underline">{po?.po_number ?? "Open order"}</Link> : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-5 py-3" data-label="Challan">{g.vendor_challan_number || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-5 py-3 text-right tabular-nums text-emerald-700 dark:text-emerald-300" data-label="Accepted">{q.acc.toLocaleString("en-IN")}</td>
                      <td className="px-5 py-3 text-right tabular-nums" data-label="Rejected">{q.rej ? <span className="text-rose-700 dark:text-rose-300">{q.rej.toLocaleString("en-IN")}</span> : <span className="text-muted-foreground">0</span>}</td>
                      <td className="px-5 py-3 text-right" data-col="actions">
                        <div className="inline-flex items-center gap-1">
                          {g.po_id && (
                            <Button size="sm" variant="ghost" className="h-8 rounded-full px-3" onClick={() => void navigate({ to: "/admin/inventory/purchase-orders", search: { id: g.po_id as string } })}>
                              <FileText className="h-4 w-4" /><span className="ml-1 hidden sm:inline">Open order</span>
                            </Button>
                          )}
                          <RowActionsMenu label={`More actions for ${g.grn_number}`} actions={[
                            { label: "Send pieces back to vendor", icon: PackageX, hidden: !canReturn, onClick: () => openReturn({ vendor_id: g.vendor_id ?? undefined, po_id: g.po_id ?? undefined, warehouse_id: g.warehouse_id ?? undefined }) },
                          ]} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!filteredGrns.length && (
                  <tr><td colSpan={7} className="px-5 py-10 text-center text-sm text-muted-foreground" data-label="">
                    {grnsQ.isLoading ? "Loading…" : grns.length ? "No deliveries match." : "No deliveries yet. They appear here when someone receives a delivery on a purchase order."}
                  </td></tr>
                )}
              </tbody>
            </table>
            <DataPagination {...pgGrn} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Return</th>
                  <th className="px-5 py-3.5 font-medium">Date</th>
                  <th className="px-5 py-3.5 font-medium">Items</th>
                  <th className="px-5 py-3.5 font-medium">Taken from</th>
                  <th className="px-5 py-3.5 font-medium">Reason</th>
                  <th className="px-5 py-3.5 text-right font-medium">Pieces</th>
                  <th className="px-5 py-3.5" data-col="actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pgRet.pageRows.map((r) => {
                  const v = vendorMap.get(r.vendor_id);
                  const ls = returnLines.get(r.id) ?? [];
                  const po = r.po_id ? poMap.get(r.po_id) : undefined;
                  return (
                    <tr key={r.id} className="hover:bg-secondary/70">
                      <td className="px-5 py-3" data-label="Return"><RegisterNameCell name={r.return_number} avatarText={v?.name ?? r.return_number} secondary={[v?.name ?? "Vendor", r.challan_number && `Challan ${r.challan_number}`].filter(Boolean).join(" · ")} /></td>
                      <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground tabular-nums" data-label="Date">{fmtDate(r.return_date)}</td>
                      <td className="max-w-[18rem] px-5 py-3" data-label="Items">
                        <span className="line-clamp-2">{ls.map((l) => `${itemLabel(l.item_id, l.size_value)} ×${l.qty}`).join(", ") || "—"}</span>
                      </td>
                      <td className="px-5 py-3" data-label="Taken from">{r.from_stock === "good" ? "Good stock" : "Damaged stock"}<span className="block text-[11px] text-muted-foreground">{whMap.get(r.warehouse_id)?.name ?? "HQ store"}</span></td>
                      <td className="max-w-[14rem] px-5 py-3" data-label="Reason"><span className="line-clamp-2">{r.reason || "—"}</span></td>
                      <td className="px-5 py-3 text-right tabular-nums" data-label="Pieces">{ls.reduce((s, l) => s + Number(l.qty || 0), 0).toLocaleString("en-IN")}</td>
                      <td className="px-5 py-3 text-right" data-col="actions">
                        {r.po_id ? (
                          <Button size="sm" variant="ghost" className="h-8 rounded-full px-3" onClick={() => void navigate({ to: "/admin/inventory/purchase-orders", search: { id: r.po_id as string } })}>
                            <FileText className="h-4 w-4" /><span className="ml-1 hidden sm:inline">{po?.po_number ?? "Open order"}</span>
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {!filteredReturns.length && (
                  <tr><td colSpan={7} className="px-5 py-10 text-center text-sm text-muted-foreground" data-label="">
                    {returnsQ.isLoading ? "Loading…" : returns.length ? "No returns match." : "Nothing has been sent back to a vendor yet."}
                  </td></tr>
                )}
              </tbody>
            </table>
            <DataPagination {...pgRet} />
          </div>
        )}
      </RegisterCard>

      {canReturn && (
        <ReturnDialog
          open={returnOpen}
          onOpenChange={setReturnOpen}
          preset={returnPreset}
          vendors={vendors.filter((v) => v.enabled)}
          items={items}
          warehouses={warehouses}
          pos={pos}
          onDone={() => {
            void qc.invalidateQueries({ queryKey: ["inv", "vendor-returns"] });
            void qc.invalidateQueries({ queryKey: ["inv", "vendor-return-lines"] });
            void qc.invalidateQueries({ queryKey: ["inv", "stock"] });
            setTab("returns");
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------- return dialog --
type RetLine = { key: string; item_id: string; size_value: string; qty: number };
const uid = () => Math.random().toString(36).slice(2, 10);
const NO_PO = "__none__";

function ReturnDialog({ open, onOpenChange, preset, vendors, items, warehouses, pos, onDone }: {
  open: boolean; onOpenChange: (o: boolean) => void; preset: { vendor_id?: string; po_id?: string; warehouse_id?: string } | null;
  vendors: Vendor[]; items: Item[]; warehouses: Warehouse[]; pos: Po[]; onDone: () => void;
}) {
  const [warehouseId, setWarehouseId] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [poId, setPoId] = useState("");
  const [from, setFrom] = useState<"defective" | "good">("defective");
  const [challan, setChallan] = useState("");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<RetLine[]>([]);
  const [saving, setSaving] = useState(false);
  const key = useRef(newRequestKey());
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setWarehouseId(preset?.warehouse_id ?? warehouses.find((w) => w.is_default)?.id ?? warehouses[0]?.id ?? "");
      setVendorId(preset?.vendor_id ?? ""); setPoId(preset?.po_id ?? ""); setFrom("defective");
      setChallan(""); setReason(""); setLines([{ key: uid(), item_id: "", size_value: "", qty: 0 }]); setSaving(false);
      key.current = newRequestKey();
    }
  }

  // What can be sent back: balances at this store's damaged shelf or good stock.
  const balancesQ = useQuery({
    queryKey: ["inv", "return-balances", warehouseId],
    enabled: open && !!warehouseId,
    queryFn: () => fetchAll<{ item_id: string; size_value: string; qty: number; location_type: string }>((a, b) =>
      supabase.from("inv_stock_balances" as never).select("item_id,size_value,qty,location_type")
        .eq("location_id", warehouseId).in("location_type", ["warehouse", "defective"]).gt("qty", 0).order("id").range(a, b)),
  });
  const locType = from === "good" ? "warehouse" : "defective";
  const avail = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of balancesQ.data ?? []) if (b.location_type === locType) m.set(`${b.item_id}|${b.size_value ?? ""}`, Number(b.qty) || 0);
    return m;
  }, [balancesQ.data, locType]);
  const itemsAvail = useMemo(() => {
    const ids = new Set(Array.from(avail.keys()).map((k) => k.split("|")[0]));
    return items.filter((i) => ids.has(i.id));
  }, [avail, items]);
  const sizesFor = (itemId: string) => Array.from(avail.keys()).filter((k) => k.startsWith(`${itemId}|`)).map((k) => k.slice(itemId.length + 1));
  const vendorPos = pos.filter((p) => p.vendor_id === vendorId);
  const patch = (k: string, p: Partial<RetLine>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l)));

  async function submit() {
    if (!warehouseId) { toast.error("Pick the HQ store"); return; }
    if (!vendorId) { toast.error("Pick the vendor"); return; }
    if (reason.trim().length < 3) { toast.error("Write why the goods go back"); return; }
    const used = lines.filter((l) => l.item_id && l.qty > 0);
    if (!used.length) { toast.error("Add at least one item and how many"); return; }
    for (const l of used) {
      const have = avail.get(`${l.item_id}|${l.size_value}`) ?? 0;
      if (l.qty > have) { toast.error(`${productName(items.find((i) => i.id === l.item_id)?.name ?? "Item", items.find((i) => i.id === l.item_id)?.colour)}${l.size_value ? ` (${l.size_value})` : ""}: only ${have} in ${from === "good" ? "good" : "damaged"} stock`); return; }
    }
    setSaving(true);
    try {
      await returnToVendor({
        request_key: key.current, vendor_id: vendorId, warehouse_id: warehouseId, po_id: poId || null, from_stock: from === "good" ? "good" : "defective",
        challan_number: challan.trim(), reason: reason.trim(), lines: used.map((l) => ({ item_id: l.item_id, size_value: l.size_value, qty: l.qty })),
      });
      toast.success("Sent back to the vendor — stock reduced");
      onDone();
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Could not send it back"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Send stock back to vendor</DialogTitle>
          <DialogDescription>Pieces you send back leave the store's stock right away.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label>From which store</Label>
            <Select value={warehouseId || undefined} onValueChange={(v) => { setWarehouseId(v); setLines([{ key: uid(), item_id: "", size_value: "", qty: 0 }]); }}>
              <SelectTrigger aria-label="Store"><SelectValue placeholder="Pick store" /></SelectTrigger>
              <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5"><Label>Take from</Label>
            <Select value={from} onValueChange={(v) => { setFrom(v as "defective" | "good"); setLines([{ key: uid(), item_id: "", size_value: "", qty: 0 }]); }}>
              <SelectTrigger aria-label="Take from"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="defective">Damaged stock</SelectItem><SelectItem value="good">Good stock</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5"><Label>Vendor</Label>
            <SearchSelect ariaLabel="Vendor" value={vendorId} onChange={(v) => { setVendorId(v); setPoId(""); }}
              options={vendors.map((v) => ({ value: v.id, label: v.name, hint: v.state || undefined }))} placeholder="Pick vendor" searchPlaceholder="Search vendor" />
          </div>
          <div className="grid gap-1.5"><Label>Purchase order (optional)</Label>
            <Select value={poId || NO_PO} onValueChange={(v) => setPoId(v === NO_PO ? "" : v)} disabled={!vendorId}>
              <SelectTrigger aria-label="Purchase order"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PO}>Not for one order</SelectItem>
                {vendorPos.map((p) => <SelectItem key={p.id} value={p.id}>{p.po_number}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5"><Label>Our challan no. (optional)</Label><Input value={challan} onChange={(e) => setChallan(e.target.value)} /></div>
          <div className="grid gap-1.5 sm:col-span-2"><Label>Why are they going back?</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Stitching came open, colour faded" /></div>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Items</p>
          {warehouseId && !balancesQ.isLoading && !itemsAvail.length && (
            <p className="rounded-lg bg-secondary/60 px-3 py-2 text-sm text-muted-foreground">No {from === "good" ? "good" : "damaged"} stock in this store.</p>
          )}
          {lines.map((l) => {
            const it = items.find((i) => i.id === l.item_id);
            const sizes = l.item_id ? sizesFor(l.item_id) : [];
            const have = l.item_id ? avail.get(`${l.item_id}|${l.size_value}`) ?? 0 : 0;
            return (
              <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-xl border border-border p-2 sm:grid-cols-[minmax(0,1fr)_8rem_6rem_auto] sm:items-end">
                <div className="col-span-2 grid gap-1 sm:col-span-1"><Label className="text-xs">Product</Label>
                  <SearchSelect ariaLabel="Product" value={l.item_id}
                    onChange={(v) => { const s = sizesFor(v); patch(l.key, { item_id: v, size_value: s.length === 1 ? s[0] : "", qty: 0 }); }}
                    options={itemsAvail.map((i) => ({ value: i.id, label: productName(i.name, i.colour) }))} placeholder="Pick product" searchPlaceholder="Search product" emptyText="Nothing in this stock" />
                </div>
                <div className="grid gap-1"><Label className="text-xs">Size</Label>
                  {it?.is_sized || sizes.some((s) => s) ? (
                    <Select value={l.size_value || undefined} onValueChange={(v) => patch(l.key, { size_value: v })}>
                      <SelectTrigger aria-label="Size"><SelectValue placeholder="Size" /></SelectTrigger>
                      <SelectContent>{sizes.map((s) => <SelectItem key={s || "none"} value={s}>{s || "No size"}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : <Input disabled value="" placeholder="One size" />}
                </div>
                <div className="grid gap-1"><Label className="text-xs">How many {l.item_id ? <span className="text-muted-foreground">(have {have})</span> : null}</Label>
                  <Input type="number" min={1} max={have} step={1} inputMode="numeric" className="text-right" value={l.qty || ""} onChange={(e) => patch(l.key, { qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
                </div>
                <Button type="button" size="icon" variant="ghost" className="h-9 w-9 self-end" aria-label="Remove item" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            );
          })}
          <Button type="button" variant="outline" size="sm" className="rounded-full" data-no-confirm="true" onClick={() => setLines((ls) => [...ls, { key: uid(), item_id: "", size_value: "", qty: 0 }])}><Plus className="h-4 w-4" />Add another item</Button>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Back</Button>
          <Button onClick={() => void submit()} disabled={saving}>{saving ? "Sending…" : "Send back to vendor"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
