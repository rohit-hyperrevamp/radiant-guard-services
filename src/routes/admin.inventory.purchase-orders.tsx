// Purchase orders to vendors — the only place goods come in from a vendor.
//
// Flow (all server-side RPCs in src/lib/inventory-api.ts): "New purchase order"
// guides through what / which vendor / delivery plan / check → savePo (draft)
// → submitPo (open, or waiting for approval above the limit). The timeline sheet
// (?id=<po>) shows the plan, every delivery (challan) received against it, what
// is still to come and — for people with the Money switch only — the money.
// Prices, totals and rate cards are never read without useCanViewCosts().
import { OldRecordsButton } from "@/components/OldRecordsButton";
import { FormField } from "@/components/FormField";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Eye, Pencil, Plus, Printer, Trash2, Truck, Wallet, X, Ban, ThumbsUp, Send, Split, PackageCheck } from "lucide-react";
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
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { GuidedForm, useGuidedFormCloseGuard, type GuidedFormStep } from "@/components/GuidedForm";
import { SearchSelect } from "@/components/SearchSelect";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { useItemSizeOptions, type ItemSizeOptions } from "@/lib/inv-sizes";
import { cn } from "@/lib/utils";
import {
  poDecision, bestVendorPrices, closePo, decidePo, inr, linkRequestPo, listRequests, newRequestKey, poTimeline, productName,
  receivePo, savePo, splitEvenly, submitPo, trancheProgress, useCanViewCosts,
  type PoTimeline, type RequestRow, type TrancheStatus,
} from "@/lib/inventory-api";
import { istAddDays, istDate } from "@/lib/dashboard-base";
import { printDocument } from "@/lib/print-document";
import { errorText } from "@/lib/form-copy";

type PoSearch = { id?: string; request?: string; new?: "1" };

export const Route = createFileRoute("/admin/inventory/purchase-orders")({
  validateSearch: (s: Record<string, unknown>): PoSearch => ({
    ...(typeof s.id === "string" && s.id ? { id: s.id } : {}),
    ...(typeof s.request === "string" && s.request ? { request: s.request } : {}),
    ...(s.new === "1" || s.new === 1 || s.new === true ? { new: "1" as const } : {}),
  }),
  component: POPage,
});

// ------------------------------------------------------------------ types --
type Vendor = { id: string; name: string; state: string; enabled: boolean };
type Item = { id: string; name: string; colour: string; item_group: string; item_code: string; is_sized: boolean; unit: string };
type Warehouse = { id: string; name: string; is_default: boolean };
type PoRow = { id: string; po_number: string; vendor_id: string | null; po_date: string; status: string; created_at: string; expected_date: string | null };
type RateCard = { vendor_id: string; item_id: string; size_value: string; unit_price: number; tax_percent: number };

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending_approval: "Waiting for approval",
  open: "Open",
  approved: "Open",
  partially_received: "Part delivered",
  received: "Delivered",
  closed: "Closed",
  cancelled: "Cancelled",
};
const STATUS_CLASS: Record<string, string> = {
  draft: "bg-secondary text-muted-foreground",
  pending_approval: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  open: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  approved: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  partially_received: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  received: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  closed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  cancelled: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
};
const statusLabel = (s: string) => STATUS_LABEL[s] ?? s.replace(/_/g, " ");
function StatusChip({ status }: { status: string }) {
  return <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_CLASS[status] ?? "bg-secondary text-muted-foreground")}>{statusLabel(status)}</span>;
}
const isReceivable = (s: string) => s === "open" || s === "approved" || s === "partially_received";

const TAB_STATUSES: Record<string, string[]> = {
  draft: ["draft"],
  approval: ["pending_approval"],
  delivery: ["open", "approved", "partially_received"],
  done: ["received", "closed"],
  cancelled: ["cancelled"],
};

// Calendar dates in India time. Reading a date as local midnight and writing it with
// toISOString() (UTC) moved every delivery one day earlier, so dates are shifted as UTC days.
const shiftDate = istAddDays;
const today = () => istDate();
const addDays = (days: number) => shiftDate(today(), days);
function fmtDate(d: string | null | undefined): string {
  if (!d) return "No date";
  const x = new Date(d.length === 10 ? `${d}T00:00:00` : d);
  return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
const pcs = (n: number) => `${Number(n).toLocaleString("en-IN")} pc${Number(n) === 1 ? "" : "s"}`;

/** Read every row (PostgREST returns 1000 at most per call). */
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

// =================================================================== page ==
function POPage() {
  const qc = useQueryClient();
  const sessionReady = useHasSupabaseSession();
  const { canSub } = useCurrentPermissions();
  const canCosts = useCanViewCosts();
  const canEdit = canSub("inventory", "purchase_orders", "edit");
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/inventory/purchase-orders" });

  const posQ = useQuery({
    queryKey: ["inv", "pos"],
    enabled: sessionReady,
    queryFn: () => fetchAll<PoRow>((a, b) => supabase.from("inv_purchase_orders" as never)
      .select("id,po_number,vendor_id,po_date,status,created_at,expected_date").eq("po_type", "vendor")
      .order("created_at", { ascending: false }).order("id").range(a, b)),
  });
  const pos = useMemo(() => posQ.data ?? [], [posQ.data]);
  const { data: vendors = [] } = useQuery({
    queryKey: ["inv", "po-vendors"],
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_vendors" as never).select("id,name,state,enabled").order("name");
      if (error) throw error;
      return ((data as unknown as Vendor[]) ?? []).map((v) => ({ ...v, state: v.state ?? "" }));
    },
  });
  const { data: items = [] } = useQuery({
    queryKey: ["inv", "po-items"],
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,name,colour,item_group,item_code,is_sized,unit").eq("enabled", true).order("name");
      if (error) throw error;
      return ((data as unknown as Item[]) ?? []).map((i) => ({ ...i, colour: i.colour ?? "", item_group: i.item_group ?? "" }));
    },
  });
  const { data: warehouses = [] } = useQuery({
    queryKey: ["inv", "po-warehouses"],
    enabled: sessionReady,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_warehouses" as never).select("id,name,is_default").eq("enabled", true).order("name");
      if (error) throw error;
      return (data as unknown as Warehouse[]) ?? [];
    },
  });
  const { data: lineAgg = new Map<string, { ordered: number; accepted: number }>() } = useQuery({
    queryKey: ["inv", "po-lines-agg"],
    enabled: sessionReady,
    queryFn: async () => {
      const rows = await fetchAll<{ po_id: string; ordered_qty: number; accepted_qty: number }>((a, b) =>
        supabase.from("inv_po_lines" as never).select("po_id,ordered_qty,accepted_qty").order("id").range(a, b));
      const m = new Map<string, { ordered: number; accepted: number }>();
      for (const r of rows) {
        const cur = m.get(r.po_id) ?? { ordered: 0, accepted: 0 };
        cur.ordered += Number(r.ordered_qty) || 0;
        cur.accepted += Number(r.accepted_qty) || 0;
        m.set(r.po_id, cur);
      }
      return m;
    },
  });
  // Money: gated table, read only by people with the Money switch.
  const { data: moneyMap = new Map<string, number>() } = useQuery({
    queryKey: ["inv", "po-money"],
    enabled: sessionReady && canCosts,
    queryFn: async () => {
      const rows = await fetchAll<{ po_id: string; grand_total: number }>((a, b) =>
        supabase.from("inv_po_money" as never).select("po_id,grand_total").order("po_id").range(a, b));
      return new Map(rows.map((r) => [r.po_id, Number(r.grand_total) || 0]));
    },
  });
  const { data: rateCards = [] } = useQuery({
    queryKey: ["inv", "po-rate-cards"],
    enabled: sessionReady && canCosts,
    queryFn: () => fetchAll<RateCard>((a, b) => supabase.from("inv_vendor_rate_cards" as never)
      .select("vendor_id,item_id,size_value,unit_price,tax_percent").eq("enabled", true).order("id").range(a, b)),
  });
  const { data: sizeOptions = new Map<string, ItemSizeOptions>() } = useItemSizeOptions();

  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);

  // ---- list state
  const [query, setQuery] = useSessionState("admin.inventory.purchase-orders:query", "");
  const [tab, setTab] = useSessionState("admin.inventory.purchase-orders:tab", "all");
  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const allowed = TAB_STATUSES[tab];
    const list = pos.filter((p) => !allowed || allowed.includes(p.status));
    return rankBySearch(list, deferredQuery, (p) => {
      const v = p.vendor_id ? vendorMap.get(p.vendor_id) : undefined;
      return [p.po_number, v?.name, v?.state];
    });
  }, [pos, tab, deferredQuery, vendorMap]);
  const pg = usePagination(filtered);
  const countOf = (key: string) => pos.filter((p) => TAB_STATUSES[key].includes(p.status)).length;
  const tabs = [
    { value: "all", label: "All", count: pos.length },
    { value: "delivery", label: "Waiting for delivery", count: countOf("delivery") },
    { value: "approval", label: "Waiting for approval", count: countOf("approval") },
    { value: "draft", label: "Drafts", count: countOf("draft") },
    { value: "done", label: "Delivered", count: countOf("done") },
    { value: "cancelled", label: "Cancelled", count: countOf("cancelled") },
  ];

  // ---- form state
  const [formOpen, setFormOpen] = useState(false);
  const [formEditId, setFormEditId] = useState<string | null>(null);
  const [formRequest, setFormRequest] = useState<RequestRow | null>(null);
  const [autoReceive, setAutoReceive] = useState(false);

  // ?request=<id>: open "New purchase order" filled from that uniform request.
  const requestQ = useQuery({
    queryKey: ["inv", "request-for-po", search.request],
    enabled: sessionReady && !!search.request,
    queryFn: async () => (await listRequests("all", "all")).find((r) => r.id === search.request) ?? null,
  });
  const handledRequest = useRef<string | null>(null);
  useEffect(() => {
    if (!search.request || requestQ.data === undefined || handledRequest.current === search.request) return;
    handledRequest.current = search.request;
    if (!requestQ.data) { toast.error("That request was not found"); return; }
    setFormRequest(requestQ.data);
    setFormEditId(null);
    setFormOpen(true);
  }, [search.request, requestQ.data]);

  const refreshAll = (poId?: string | null) => {
    void qc.invalidateQueries({ queryKey: ["inv", "pos"] });
    void qc.invalidateQueries({ queryKey: ["inv", "po-lines-agg"] });
    void qc.invalidateQueries({ queryKey: ["inv", "po-money"] });
    if (poId) void qc.invalidateQueries({ queryKey: ["inv", "po-timeline", poId] });
  };
  const openTimeline = (id: string, receive = false) => {
    setAutoReceive(receive);
    void navigate({ search: { id } });
  };
  const closeTimeline = () => { setAutoReceive(false); void navigate({ search: {} }); };
  const openNew = () => { setFormEditId(null); setFormRequest(null); setFormOpen(true); };
  const openEdit = (id: string) => { setFormEditId(id); setFormRequest(null); setFormOpen(true); };
  // Dashboard "Order from vendor" lands here with ?new=1: open the new order form once.
  useEffect(() => {
    if (search.new !== "1" || !canEdit) return;
    openNew();
    void navigate({ search: {}, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.new, canEdit]);
  const closeForm = () => {
    setFormOpen(false);
    if (search.request) void navigate({ search: search.id ? { id: search.id } : {}, replace: true });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchase orders"
        actions={<OldRecordsButton label="Old purchase orders" kinds={["purchase_order", "vendor"]} />}
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        primaryAction={canEdit ? { label: "New purchase order", icon: Plus, onClick: openNew } : undefined}
        kpis={
          <>
            <PageStat label="Purchase orders" value={pos.length.toLocaleString("en-IN")} sub="to vendors" active={tab === "all"} onClick={() => setTab("all")} />
            <PageStat label="Waiting for delivery" value={countOf("delivery").toLocaleString("en-IN")} active={tab === "delivery"} onClick={() => setTab(tab === "delivery" ? "all" : "delivery")} />
            <PageStat label="Waiting for approval" value={countOf("approval").toLocaleString("en-IN")} active={tab === "approval"} onClick={() => setTab(tab === "approval" ? "all" : "approval")} />
            <PageStat label="Delivered" value={countOf("done").toLocaleString("en-IN")} active={tab === "done"} onClick={() => setTab(tab === "done" ? "all" : "done")} />
          </>
        }
      />

      <RegisterCard
        title="Orders to vendors"
        subtitle="Tap an order to see its delivery timeline and to receive a delivery."
        tabs={<RegisterTabs label="Order status" items={tabs} value={tab} onChange={setTab} />}
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search order no., vendor, state…" />}
        count={`${filtered.length.toLocaleString("en-IN")} order${filtered.length === 1 ? "" : "s"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-sm">
            <thead className="text-left text-[12px] text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-5 py-3.5 font-medium">Order</th>
                <th className="px-5 py-3.5 font-medium">Date</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 text-right font-medium">Pieces received</th>
                {canCosts && <th className="px-5 py-3.5 text-right font-medium">Value</th>}
                <th className="px-5 py-3.5" data-col="actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((p) => {
                const v = p.vendor_id ? vendorMap.get(p.vendor_id) : undefined;
                const agg = lineAgg.get(p.id) ?? { ordered: 0, accepted: 0 };
                return (
                  <tr key={p.id} className="cursor-pointer hover:bg-secondary/70" onClick={() => openTimeline(p.id)}>
                    <td className="px-5 py-3" data-label="Order">
                      <RegisterNameCell name={p.po_number} avatarText={v?.name ?? p.po_number} secondary={[v?.name ?? "Vendor", v?.state].filter(Boolean).join(" · ")} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground tabular-nums" data-label="Date">{fmtDate(p.po_date)}</td>
                    <td className="px-5 py-3" data-label="Status"><StatusChip status={p.status} /></td>
                    <td className="px-5 py-3 text-right tabular-nums" data-label="Pieces received">
                      {agg.accepted.toLocaleString("en-IN")} <span className="text-muted-foreground">of {agg.ordered.toLocaleString("en-IN")}</span>
                    </td>
                    {canCosts && <td className="px-5 py-3 text-right font-medium tabular-nums" data-label="Value">{moneyMap.has(p.id) ? inr(moneyMap.get(p.id)) : "—"}</td>}
                    <td className="px-5 py-3 text-right" data-col="actions" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <Button size="sm" variant="ghost" className="h-8 rounded-full px-3" onClick={() => openTimeline(p.id)} aria-label={`Open ${p.po_number}`}>
                          <Eye className="h-4 w-4" /><span className="ml-1 hidden sm:inline">Open</span>
                        </Button>
                        <RowActionsMenu
                          label={`More actions for ${p.po_number}`}
                          actions={[
                            { label: "Receive a delivery", icon: PackageCheck, hidden: !isReceivable(p.status) || !canSub("inventory", "goods_receipts", "edit"), onClick: () => openTimeline(p.id, true) },
                            { label: "Edit draft", icon: Pencil, hidden: p.status !== "draft" || !canEdit, onClick: () => openEdit(p.id) },
                            {
                              label: "Print", icon: Printer, onClick: async () => {
                                try { const tl = await poTimeline(p.id); if (tl) printPo(tl); } catch (e) { toast.error(errorText(e, "Could not print")); }
                              },
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!filtered.length && (
                <tr><td colSpan={canCosts ? 6 : 5} className="px-5 py-10 text-center text-sm text-muted-foreground" data-label="">
                  {posQ.isLoading ? "Loading…" : pos.length ? "No orders match." : <>No purchase orders yet.{canEdit && <> Tap <span className="font-medium text-foreground">New purchase order</span> to make one.</>}</>}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <PoFormDialog
        open={formOpen}
        onClose={closeForm}
        editId={formEditId}
        request={formRequest}
        vendors={vendors.filter((v) => v.enabled)}
        items={items}
        warehouses={warehouses}
        rateCards={rateCards}
        sizeOptions={sizeOptions}
        canCosts={canCosts}
        onDone={(poId) => {
          refreshAll(poId);
          void qc.invalidateQueries({ queryKey: ["inv", "requests"] });
          setFormOpen(false);
          setAutoReceive(false);
          void navigate({ search: { id: poId }, replace: true });
        }}
      />

      <PoTimelineSheet
        poId={search.id ?? null}
        autoReceive={autoReceive}
        onAutoReceiveDone={() => setAutoReceive(false)}
        onClose={closeTimeline}
        onChanged={(id) => refreshAll(id)}
        onEdit={(id) => openEdit(id)}
      />
    </div>
  );
}

// ======================================================= new / edit order ==
type Tranche = { key: string; due_date: string; qty: number };
type FormLine = {
  key: string; item_id: string; size_value: string; qty: number;
  /** Cost viewers only: typed price / tax; '' = use the vendor price list. */
  price: string; tax: string;
  split: boolean; date: string; tranches: Tranche[];
};
const uid = () => Math.random().toString(36).slice(2, 10);
const blankLine = (): FormLine => ({ key: uid(), item_id: "", size_value: "", qty: 0, price: "", tax: "", split: false, date: "", tranches: [] });

function PoFormDialog({
  open, onClose, editId, request, vendors, items, warehouses, rateCards, sizeOptions, canCosts, onDone,
}: {
  open: boolean; onClose: () => void; editId: string | null; request: RequestRow | null;
  vendors: Vendor[]; items: Item[]; warehouses: Warehouse[]; rateCards: RateCard[];
  sizeOptions: Map<string, ItemSizeOptions>; canCosts: boolean; onDone: (poId: string) => void;
}) {
  const [stepKey, setStepKey] = useState("items");
  // Furthest step reached: a step is ticked only after the person has moved past it,
  // so a new order never opens with later steps (default dates, review) already ticked.
  const [reachedStep, setReachedStep] = useState(0);
  const [lines, setLines] = useState<FormLine[]>([blankLine()]);
  const [vendorId, setVendorId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [expectedDate, setExpectedDate] = useState(addDays(7));
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<null | "draft" | "send">(null);
  const savedId = useRef<string | null>(null);
  const loadedFor = useRef<string | null>(null);
  const qc = useQueryClient();
  // A vendor we are dealing with for the first time can be added right here (name is enough);
  // the full record (address, PAN, bank) is completed later in Vendors.
  const [newVendor, setNewVendor] = useState<null | { name: string; phone: string; state: string; gstin: string }>(null);
  const [creatingVendor, setCreatingVendor] = useState(false);
  // Prices typed for a product the vendor has no price for are saved to its price list,
  // so the next order fills them in (and multiplies quantity × price + tax) by itself.
  const [savePrices, setSavePrices] = useState(true);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const defaultWarehouse = warehouses.find((w) => w.is_default)?.id ?? warehouses[0]?.id ?? "";

  // Reset whenever the dialog opens.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setStepKey("items");
      setReachedStep(0);
      setVendorId(""); setNotes(""); setExpectedDate(addDays(7)); setWarehouseId(""); setBusy(null); setNewVendor(null); setSavePrices(true);
      savedId.current = editId; loadedFor.current = null;
      if (request) {
        setLines(request.lines.map((l) => ({ ...blankLine(), item_id: l.item_id, size_value: l.size_value ?? "", qty: Number(l.qty) || 0 })));
        setNotes(`For uniform request ${request.request_number} (${request.requester_name})`);
      } else {
        setLines([blankLine()]);
      }
    }
  }
  if (open && !warehouseId && defaultWarehouse) setWarehouseId(defaultWarehouse);

  // Editing a draft: fill from its timeline once.
  const draftQ = useQuery({
    queryKey: ["inv", "po-timeline", editId],
    enabled: open && !!editId,
    queryFn: () => poTimeline(editId as string),
  });
  useEffect(() => {
    const tl = draftQ.data;
    if (!open || !editId || !tl || loadedFor.current === editId) return;
    loadedFor.current = editId;
    setVendorId(tl.po.vendor_id ?? "");
    setWarehouseId(tl.po.warehouse_id ?? "");
    setExpectedDate(tl.po.expected_date ?? addDays(7));
    setNotes(tl.po.notes ?? "");
    setLines(tl.lines.map((l) => {
      const sch = tl.schedules.filter((s) => s.po_line_id === l.id).sort((a, b) => a.sort_order - b.sort_order);
      const split = sch.length > 1;
      return {
        key: uid(), item_id: l.item_id, size_value: l.size_value ?? "", qty: Number(l.ordered_qty) || 0,
        price: canCosts && l.unit_price != null ? String(l.unit_price) : "",
        tax: canCosts && l.tax_percent != null ? String(l.tax_percent) : "",
        split,
        date: !split ? sch[0]?.due_date ?? "" : "",
        tranches: split ? sch.map((s) => ({ key: uid(), due_date: s.due_date ?? "", qty: Number(s.qty) || 0 })) : [],
      };
    }));
  }, [open, editId, draftQ.data, canCosts]);

  // Which vendors supply each product (cost viewers see the price list; cheapest first).
  const suppliersByItem = useMemo(() => {
    const m = new Map<string, { name: string; landed: number }[]>();
    for (const it of items) {
      const best = bestVendorPrices(rateCards, it.id, "");
      const all = best.length ? best : bestVendorPrices(rateCards.map((c) => ({ ...c, size_value: "" })), it.id, "");
      const named = all.map((p) => ({ name: vendorMap.get(p.vendor_id)?.name ?? "Vendor", landed: p.landed }));
      if (named.length) m.set(it.id, named);
    }
    return m;
  }, [items, rateCards, vendorMap]);
  const productOptions = useMemo(() => {
    const opts = items.map((i) => {
      const sup = suppliersByItem.get(i.id);
      const supplied = sup?.length
        ? `${sup[0].name} ${inr(sup[0].landed)}${sup.length > 1 ? ` · +${sup.length - 1} more vendor${sup.length > 2 ? "s" : ""}` : ""}`
        : canCosts ? "No vendor price yet" : "";
      return { value: i.id, label: productName(i.name, i.colour), hint: [supplied, i.item_group].filter(Boolean).join(" · "), supplied: !!sup?.length };
    });
    // Products a vendor already supplies come first.
    return [...opts.filter((o) => o.supplied), ...opts.filter((o) => !o.supplied)].map(({ supplied: _s, ...o }) => o);
  }, [items, suppliersByItem, canCosts]);

  async function createVendor() {
    if (!newVendor) return;
    const name = newVendor.name.trim();
    if (!name) { toast.warning("Type the vendor's name"); return; }
    if (vendors.some((v) => v.name.trim().toLowerCase() === name.toLowerCase())) { toast.warning(`${name} is already in the vendor list — pick it above`); return; }
    setCreatingVendor(true);
    try {
      const { data: seq, error: seqErr } = await supabase.rpc("nextval" as never, { sequence_name: "inv_vendor_code_seq" } as never);
      if (seqErr) throw seqErr;
      const code = `VEN-${String(Number(seq)).padStart(3, "0")}`;
      const { data, error } = await supabase.from("inv_vendors" as never).insert({
        vendor_code: code, name, phone: newVendor.phone.trim() || null, state: newVendor.state.trim() || null,
        gstin: newVendor.gstin.trim().toUpperCase() || null, enabled: true,
        notes: "Added while making a purchase order — complete address, PAN and bank details in Vendors.",
      } as never).select("id,name,state,enabled").single();
      if (error) throw error;
      const v = data as unknown as Vendor;
      qc.setQueryData<Vendor[]>(["inv", "po-vendors"], (old) => [...(old ?? []), { ...v, state: v.state ?? "" }].sort((a, b) => a.name.localeCompare(b.name)));
      void qc.invalidateQueries({ queryKey: ["inv", "vendors"] });
      setVendorId(v.id);
      setLines((ls) => ls.map((l) => ({ ...l, price: "", tax: "" })));
      setNewVendor(null);
      toast.success(`${name} added (${code}). Type the prices below; finish the vendor's details later in Vendors.`);
    } catch (e) {
      toast.error(errorText(e, "Could not add the vendor"));
    } finally {
      setCreatingVendor(false);
    }
  }

  const patchLine = (key: string, patch: Partial<FormLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const lineName = (l: Pick<FormLine, "item_id" | "size_value">) => {
    const it = itemMap.get(l.item_id);
    const base = it ? productName(it.name, it.colour) : "Product";
    return l.size_value ? `${base} · size ${l.size_value}` : base;
  };

  // ---- vendor prices (cost viewers only)
  const priceByLine = useMemo(
    () => lines.map((l) => (l.item_id ? new Map(bestVendorPrices(rateCards, l.item_id, l.size_value).map((p) => [p.vendor_id, p])) : new Map<string, ReturnType<typeof bestVendorPrices>[number]>())),
    [lines, rateCards],
  );
  const compareVendors = useMemo(() => {
    if (!canCosts) return [];
    const rows = vendors.filter((v) => priceByLine.some((m) => m.has(v.id))).map((v) => {
      let total = 0; let covered = 0;
      lines.forEach((l, i) => { const p = priceByLine[i]?.get(v.id); if (p) { total += p.landed * l.qty; covered += 1; } });
      return { vendor: v, total: Math.round(total * 100) / 100, covered };
    });
    return rows.sort((a, b) => b.covered - a.covered || a.total - b.total);
  }, [canCosts, vendors, lines, priceByLine]);
  const cheapestVendor = useMemo(() => {
    const full = compareVendors.filter((r) => r.covered === lines.length && lines.length > 0);
    return full.length ? full.reduce((m, r) => (r.total < m.total ? r : m)).vendor.id : null;
  }, [compareVendors, lines.length]);
  const lineUnit = (l: FormLine, i: number) => {
    const rc = vendorId ? priceByLine[i]?.get(vendorId) : undefined;
    const price = l.price.trim() !== "" ? Number(l.price) || 0 : rc?.unit_price ?? 0;
    const tax = l.tax.trim() !== "" ? Number(l.tax) || 0 : rc?.tax_percent ?? 0;
    return { price, tax, total: Math.round(l.qty * price * (1 + tax / 100) * 100) / 100, fromList: !!rc };
  };
  const estimate = canCosts ? lines.reduce((s, l, i) => s + lineUnit(l, i).total, 0) : 0;

  // ---- checks
  const itemsProblem = (): string | null => {
    if (!lines.length) return "Add at least one item";
    const seen = new Set<string>();
    for (const l of lines) {
      const it = itemMap.get(l.item_id);
      if (!it) return "Pick a product on every row";
      if (it.is_sized && !l.size_value.trim()) return `Pick a size for ${productName(it.name, it.colour)}`;
      if (!Number.isInteger(l.qty) || l.qty < 1) return `Type how many pieces of ${lineName(l)}`;
      const k = `${l.item_id}|${l.size_value.trim()}`;
      if (seen.has(k)) return `${lineName(l)} is added twice — change the quantity instead`;
      seen.add(k);
    }
    return null;
  };
  // Price is mandatory (owner 28-Dec). Someone who cannot read saved prices back may leave it blank on an old order: the saved one stays.
  const vendorProblem = (): string | null => {
    if (!vendorId) return "Pick a vendor";
    const i = lines.findIndex((l, n) => !(lineUnit(l, n).price > 0) && (canCosts || !editId || l.price.trim() !== ""));
    return i < 0 ? null : `Type the price per piece for ${lineName(lines[i])}`;
  };
  const deliveryProblem = (): string | null => {
    for (const l of lines) {
      if (!l.split) continue;
      const used = l.tranches.filter((t) => t.qty > 0);
      if (!used.length) return `Add the deliveries for ${lineName(l)}`;
      if (used.some((t) => !t.due_date)) return `Pick a date for every delivery of ${lineName(l)}`;
      const sum = used.reduce((s, t) => s + t.qty, 0);
      if (sum !== l.qty) return `Deliveries for ${lineName(l)} add up to ${sum}, but you are ordering ${l.qty}`;
    }
    return null;
  };
  const reviewProblem = (): string | null => (warehouseId ? null : "Choose where the goods will be delivered");
  const steps: GuidedFormStep[] = [
    { key: "items", label: "What do you need?", caption: "Product, size and how many" },
    { key: "vendor", label: "Pick vendor", caption: canCosts ? "Compare vendor prices and choose" : "Choose who will supply it and type the prices" },
    { key: "delivery", label: "Delivery plan", caption: "When should it arrive?" },
    { key: "review", label: "Check and send", caption: "Look it over, then send for approval" },
  ];
  const problemFor = (key: string) => (key === "items" ? itemsProblem() : key === "vendor" ? vendorProblem() : key === "delivery" ? deliveryProblem() : reviewProblem());
  const stepIndexOf = (key: string) => steps.findIndex((s) => s.key === key);
  const isStepComplete = (key: string) =>
    (!!editId || stepIndexOf(key) < reachedStep) && !problemFor(key);
  const requestStep = (key: string) => {
    const target = steps.findIndex((s) => s.key === key);
    const current = steps.findIndex((s) => s.key === stepKey);
    if (target > current) {
      for (let i = 0; i < target; i += 1) {
        const problem = problemFor(steps[i].key);
        if (problem) { toast.warning(problem); setStepKey(steps[i].key); return; }
      }
    }
    setStepKey(key);
  };
  useEffect(() => {
    const i = steps.findIndex((s) => s.key === stepKey);
    setReachedStep((r) => Math.max(r, i));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey]);

  async function persist(send: boolean) {
    for (const s of steps) {
      const problem = problemFor(s.key);
      if (problem) { toast.error(problem); setStepKey(s.key); return; }
    }
    setBusy(send ? "send" : "draft");
    try {
      const id = await savePo({
        id: savedId.current,
        vendor_id: vendorId,
        warehouse_id: warehouseId || null,
        expected_date: expectedDate || null,
        notes: notes.trim(),
        lines: lines.map((l) => ({
          item_id: l.item_id,
          size_value: l.size_value.trim(),
          ordered_qty: l.qty,
          unit_price: l.price.trim() !== "" ? Number(l.price) || 0 : null,
          tax_percent: l.tax.trim() !== "" ? Number(l.tax) || 0 : null,
          schedules: l.split
            ? l.tranches.filter((t) => t.qty > 0).map((t) => ({ due_date: t.due_date || null, qty: t.qty }))
            : [{ due_date: (l.date || expectedDate) || null, qty: l.qty }],
        })),
      });
      savedId.current = id;
      if (canCosts && savePrices) {
        const fresh = lines.flatMap((l, i) => {
          if (l.price.trim() === "" || priceByLine[i]?.has(vendorId)) return [];
          return [{ vendor_id: vendorId, item_id: l.item_id, size_value: l.size_value.trim(), unit_price: Number(l.price) || 0,
            tax_percent: l.tax.trim() !== "" ? Number(l.tax) || 0 : 0, enabled: true }];
        });
        if (fresh.length) {
          const { error: rcErr } = await supabase.from("inv_vendor_rate_cards" as never).insert(fresh as never);
          if (rcErr) toast.warning(`Order saved, but the prices were not added to the price list: ${errorText(rcErr, "")}`);
          else void qc.invalidateQueries({ queryKey: ["inv", "po-rate-cards"] });
        }
      }
      if (send) {
        const status = await submitPo(id);
        if (request) {
          try { await linkRequestPo(request.id, id); }
          catch (e) { toast.error(`Order made, but could not link it to the request: ${errorText(e, "")}`); }
        }
        if (status === "pending_approval") toast.success("Saved. Another store person has to approve it before it goes to the vendor.");
        else toast.success("Order sent to the vendor");
      } else {
        toast.success("Draft saved — you can send it later");
      }
      onDone(id);
    } catch (e) {
      toast.error(errorText(e, "Could not save the order"));
    } finally {
      setBusy(null);
    }
  }

  const closeGuard = useGuidedFormCloseGuard(onClose);
  const vendor = vendorMap.get(vendorId);

  return (
    <Dialog open={open} onOpenChange={closeGuard.onOpenChange}>
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-card p-0 sm:h-auto sm:max-h-[94dvh] sm:w-[96vw] sm:max-w-6xl sm:rounded-xl sm:border">
        <DialogHeader className="sr-only">
          <DialogTitle>{editId ? "Edit purchase order" : "New purchase order"}</DialogTitle>
          <DialogDescription>Order uniforms from a vendor in four short steps.</DialogDescription>
        </DialogHeader>
        <GuidedForm
          closeGuardRef={closeGuard.ref}
          title={editId ? "Edit purchase order" : "New purchase order"}
          steps={steps}
          stepKey={stepKey}
          onStepChange={requestStep}
          isStepComplete={isStepComplete}
          onCancel={onClose}
          onSaveDraft={() => void persist(false)}
          savingDraft={busy === "draft"}
          onSubmit={() => void persist(true)}
          saving={busy === "send"}
          submitLabel="Send for approval"
        >
          {editId && draftQ.isLoading && <p className="mb-3 text-sm text-muted-foreground">Loading the draft…</p>}
          {request && (
            <div className="mb-4 rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm">
              Filled from request <span className="font-medium">{request.request_number}</span> by {request.requester_name}. Change anything you need.
            </div>
          )}

          {/* ---------------- Step 1: what */}
          {stepKey === "items" && (
            <div className="space-y-3">
              {lines.map((l, idx) => {
                const it = itemMap.get(l.item_id);
                const opts = it ? sizeOptions.get(it.id)?.options ?? [] : [];
                return (
                  <div key={l.key} className="rounded-xl border border-border p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground">Item {idx + 1}</span>
                      {lines.length > 1 && (
                        <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-muted-foreground hover:text-destructive" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                          <Trash2 className="h-4 w-4" /><span className="ml-1">Remove</span>
                        </Button>
                      )}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_8rem]">
                      <FormField label="Product">
                        <SearchSelect
                          ariaLabel={`Product for item ${idx + 1}`}
                          value={l.item_id}
                          onChange={(v) => {
                            const o = sizeOptions.get(v)?.options ?? [];
                            patchLine(l.key, { item_id: v, size_value: o.length === 1 ? o[0] : "", price: "", tax: "" });
                          }}
                          options={productOptions}
                          placeholder="Pick product"
                          searchPlaceholder="Search product or colour"
                        />
                      </FormField>
                      <FormField label="Size">
                        {!it || !it.is_sized ? (
                          <Input disabled value="" placeholder={it ? "One size" : "—"} />
                        ) : opts.length ? (
                          <Select value={l.size_value || undefined} onValueChange={(v) => patchLine(l.key, { size_value: v, price: "", tax: "" })}>
                            <SelectTrigger aria-label="Size"><SelectValue placeholder="Pick size" /></SelectTrigger>
                            <SelectContent>{opts.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                          </Select>
                        ) : (
                          <Input value={l.size_value} onChange={(e) => patchLine(l.key, { size_value: e.target.value })} placeholder="e.g. 40" />
                        )}
                      </FormField>
                      <FormField label="How many">
                        <Input type="number" min={1} step={1} inputMode="numeric" className="text-right" value={l.qty || ""}
                          onChange={(e) => patchLine(l.key, { qty: Math.max(0, Math.floor(Number(e.target.value) || 0)), split: false, tranches: [] })} placeholder="0" />
                      </FormField>
                    </div>
                  </div>
                );
              })}
              <Button type="button" variant="outline" className="w-full rounded-full sm:w-auto" data-no-confirm="true" onClick={() => setLines((ls) => [...ls, blankLine()])}>
                <Plus className="h-4 w-4" />Add another item
              </Button>
              {!items.length && <p className="text-sm text-muted-foreground">No products yet. Add products first in Products.</p>}
            </div>
          )}

          {/* ---------------- Step 2: vendor */}
          {stepKey === "vendor" && (
            <div className="space-y-4">
              {canCosts && compareVendors.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Prices from each vendor's price list (tax included). Tap a vendor to choose it. <span className="font-medium text-emerald-700 dark:text-emerald-300">Green</span> = cheapest.</p>
                  <div className="overflow-x-auto rounded-xl border border-border">
                    <table className="w-full min-w-max text-sm">
                      <thead>
                        <tr className="border-b border-border bg-secondary/50">
                          <th className="sticky left-0 z-10 bg-secondary px-3 py-2 text-left text-xs font-medium text-muted-foreground">Item</th>
                          {compareVendors.map(({ vendor: v }) => (
                            <th key={v.id} className={cn("px-2 py-1.5 text-center", vendorId === v.id && "bg-accent/15")}>
                              <button type="button" onClick={() => setVendorId(v.id)} className={cn("w-full rounded-lg px-2 py-1.5 text-left hover:bg-accent/10", vendorId === v.id && "ring-2 ring-accent")}>
                                <span className="block max-w-[10rem] truncate text-[13px] font-medium text-foreground">{v.name}</span>
                                <span className="block text-[11px] font-normal text-muted-foreground">{v.state || "State not set"}</span>
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {lines.map((l, i) => {
                          const prices = compareVendors.map(({ vendor: v }) => priceByLine[i]?.get(v.id)?.landed).filter((x): x is number => x != null);
                          const min = prices.length ? Math.min(...prices) : null;
                          return (
                            <tr key={l.key}>
                              <td className="sticky left-0 z-10 bg-card px-3 py-2">
                                <span className="block max-w-[11rem] truncate font-medium">{lineName(l)}</span>
                                <span className="text-[11px] text-muted-foreground">{pcs(l.qty)}</span>
                              </td>
                              {compareVendors.map(({ vendor: v }) => {
                                const p = priceByLine[i]?.get(v.id);
                                const best = p && min != null && p.landed === min && prices.length > 1;
                                return (
                                  <td key={v.id} onClick={() => setVendorId(v.id)} className={cn("cursor-pointer px-3 py-2 text-right tabular-nums", vendorId === v.id && "bg-accent/10", best && "font-semibold text-emerald-700 dark:text-emerald-300")}>
                                    {p ? <>{inr(p.landed)}<span className="block text-[11px] font-normal text-muted-foreground">{inr(p.landed * l.qty)} total</span></> : <span className="text-muted-foreground">No price</span>}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-border bg-secondary/40">
                          <td className="sticky left-0 z-10 bg-secondary px-3 py-2 text-xs font-semibold">Total</td>
                          {compareVendors.map(({ vendor: v, total, covered }) => (
                            <td key={v.id} onClick={() => setVendorId(v.id)} className={cn("cursor-pointer px-3 py-2 text-right tabular-nums", vendorId === v.id && "bg-accent/15", cheapestVendor === v.id && "text-emerald-700 dark:text-emerald-300")}>
                              <span className="font-semibold">{inr(total)}</span>
                              {covered < lines.length && <span className="block text-[11px] text-amber-700 dark:text-amber-300">{lines.length - covered} item{lines.length - covered === 1 ? "" : "s"} without price</span>}
                              {cheapestVendor === v.id && <span className="block text-[11px]">Cheapest</span>}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
              {canCosts && !compareVendors.length && (
                <p className="rounded-xl bg-secondary/60 px-3 py-2 text-sm text-muted-foreground">No vendor has a price list for these items yet. Pick a vendor below and type the prices.</p>
              )}
              <div className="grid gap-1.5 sm:max-w-md">
                <Label>{canCosts && compareVendors.length ? "Or pick any vendor" : "Vendor"}</Label>
                <SearchSelect
                  ariaLabel="Vendor"
                  value={vendorId}
                  onChange={(v) => { setVendorId(v); setLines((ls) => ls.map((l) => ({ ...l, price: "", tax: "" }))); }}
                  options={vendors.map((v) => ({ value: v.id, label: v.name, hint: v.state || undefined }))}
                  placeholder="Pick vendor"
                  searchPlaceholder="Search vendor or state"
                  emptyText="No vendor found — add a new vendor below."
                />
                {!newVendor ? (
                  <Button type="button" variant="outline" size="sm" className="w-fit rounded-full" onClick={() => setNewVendor({ name: "", phone: "", state: "", gstin: "" })}>
                    <Plus className="h-4 w-4" />New vendor (not in the list yet)
                  </Button>
                ) : (
                  <div className="space-y-2 rounded-xl border border-border p-3">
                    <p className="text-sm font-medium">New vendor <span className="font-normal text-muted-foreground">— name is enough now; finish the details later in Vendors</span></p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <FormField label="Vendor name" required><Input autoFocus value={newVendor.name} onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })} placeholder="Company name" /></FormField>
                      <FormField label="Phone"><Input inputMode="tel" value={newVendor.phone} onChange={(e) => setNewVendor({ ...newVendor, phone: e.target.value })} placeholder="Optional" /></FormField>
                      <FormField label="State"><Input value={newVendor.state} onChange={(e) => setNewVendor({ ...newVendor, state: e.target.value })} placeholder="e.g. Maharashtra" /></FormField>
                      <FormField label="GSTIN"><Input value={newVendor.gstin} onChange={(e) => setNewVendor({ ...newVendor, gstin: e.target.value })} placeholder="Optional" /></FormField>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setNewVendor(null)} disabled={creatingVendor}>Cancel</Button>
                      <Button type="button" size="sm" onClick={() => void createVendor()} disabled={creatingVendor}>{creatingVendor ? "Adding…" : "Add and pick"}</Button>
                    </div>
                  </div>
                )}
                
              </div>
              {vendor && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Prices for {vendor.name} <span className="font-normal text-muted-foreground">{canCosts ? "— change only if the vendor quoted differently" : editId ? "— leave blank to keep the saved price" : "— type the vendor's price for every item"}</span></p>
                  <div className="divide-y divide-border rounded-xl border border-border">
                    {lines.map((l, i) => {
                      const rc = priceByLine[i]?.get(vendor.id);
                      const u = lineUnit(l, i);
                      return (
                        <div key={l.key} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_8rem_6rem_7rem] sm:items-end">
                          <div className="min-w-0">
                            <span className="block truncate font-medium">{lineName(l)}</span>
                            <span className="text-xs text-muted-foreground">{pcs(l.qty)}{canCosts && !rc && " · not in price list"}</span>
                          </div>
                          <FormField label="Price / piece ₹">
                            <Input type="number" min={0} step="0.01" inputMode="decimal" className="text-right" value={l.price} placeholder={rc ? String(rc.unit_price) : "0"} onChange={(e) => patchLine(l.key, { price: e.target.value })} />
                          </FormField>
                          <FormField label="Tax %">
                            <Input type="number" min={0} step="0.01" inputMode="decimal" className="text-right" value={l.tax} placeholder={rc ? String(rc.tax_percent) : "0"} onChange={(e) => patchLine(l.key, { tax: e.target.value })} />
                          </FormField>
                          <div className="text-right text-sm font-medium tabular-nums sm:pb-2">{inr(u.total)}</div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {canCosts && lines.some((l, i) => l.price.trim() !== "" && !priceByLine[i]?.has(vendor.id)) ? (
                      <label className="flex items-center gap-2 text-sm text-muted-foreground">
                        <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={savePrices} onChange={(e) => setSavePrices(e.target.checked)} />
                        Save new prices to {vendor.name}'s price list
                      </label>
                    ) : <span />}
                    <p className="text-right text-sm">Order value about <span className="font-semibold tabular-nums">{inr(estimate)}</span> <span className="text-muted-foreground">(quantity × price + tax)</span></p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------- Step 3: delivery plan */}
          {stepKey === "delivery" && (
            <div className="space-y-4">
              <div className="grid gap-1.5 sm:max-w-xs">
                <Label>Everything arrives by</Label>
                <Input type="date" value={expectedDate} min={today()} onChange={(e) => setExpectedDate(e.target.value)} />
                <p className="text-xs text-muted-foreground">Change it per item below, or split an item into several deliveries.</p>
              </div>
              {lines.map((l) => (
                <DeliveryPlanCard key={l.key} line={l} name={lineName(l)} fallbackDate={expectedDate} onChange={(patch) => patchLine(l.key, patch)} />
              ))}
            </div>
          )}

          {/* ---------------- Step 4: review */}
          {stepKey === "review" && (
            <div className="space-y-4">
              <dl className="grid gap-3 rounded-xl border border-border p-4 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Vendor</dt><dd className="mt-0.5 font-medium">{vendor ? `${vendor.name}${vendor.state ? ` · ${vendor.state}` : ""}` : "Not picked"}</dd></div>
                <div>
                  <dt className="text-xs text-muted-foreground">Deliver to</dt>
                  <dd className="mt-0.5">
                    {warehouses.length > 1 ? (
                      <Select value={warehouseId || undefined} onValueChange={setWarehouseId}>
                        <SelectTrigger aria-label="Deliver to"><SelectValue placeholder="Pick store" /></SelectTrigger>
                        <SelectContent>{warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}</SelectContent>
                      </Select>
                    ) : <span className="font-medium">{warehouses[0]?.name ?? "No HQ store set up"}</span>}
                  </dd>
                </div>
                {canCosts && <div><dt className="text-xs text-muted-foreground">Order value (about)</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{inr(estimate)}</dd></div>}
              </dl>
              <div className="divide-y divide-border rounded-xl border border-border">
                {lines.map((l, i) => (
                  <div key={l.key} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
                    <div className="min-w-0">
                      <span className="block font-medium">{lineName(l)}</span>
                      <span className="text-xs text-muted-foreground">
                        {l.split
                          ? l.tranches.filter((t) => t.qty > 0).map((t) => `${t.qty} on ${fmtDate(t.due_date)}`).join(" · ")
                          : `All on ${fmtDate(l.date || expectedDate)}`}
                      </span>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="font-medium">{pcs(l.qty)}</span>
                      {canCosts && <span className="block text-xs text-muted-foreground">{inr(lineUnit(l, i).total)}</span>}
                    </div>
                  </div>
                ))}
              </div>
              <FormField label="Note for the vendor" optional><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
              <p className="text-xs text-muted-foreground">"Send for approval" sends it to another store person, who checks the prices and approves. "Draft" keeps it for later.</p>
            </div>
          )}
        </GuidedForm>
      </DialogContent>
    </Dialog>
  );
}

function DeliveryPlanCard({ line, name, fallbackDate, onChange }: { line: FormLine; name: string; fallbackDate: string; onChange: (patch: Partial<FormLine>) => void }) {
  const [parts, setParts] = useState("2");
  const planned = line.tranches.reduce((s, t) => s + (Number(t.qty) || 0), 0);
  const left = line.qty - planned;
  const setTranche = (key: string, patch: Partial<Tranche>) => onChange({ tranches: line.tranches.map((t) => (t.key === key ? { ...t, ...patch } : t)) });
  const evenly = () => {
    const n = Math.max(1, Math.min(line.qty || 1, Math.floor(Number(parts) || 1)));
    const start = line.date || fallbackDate || today();
    onChange({
      split: true,
      tranches: splitEvenly(line.qty, n).map((q, i) => ({ key: uid(), qty: q, due_date: shiftDate(start, i * 7) })),
    });
  };
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0"><span className="block font-medium">{name}</span><span className="text-xs text-muted-foreground">{pcs(line.qty)}</span></div>
        {!line.split ? (
          <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={() => onChange({ split: true, tranches: [{ key: uid(), due_date: line.date || fallbackDate, qty: line.qty }] })}>
            <Split className="h-4 w-4" />Split into deliveries
          </Button>
        ) : (
          <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={() => onChange({ split: false, tranches: [] })}>One delivery</Button>
        )}
      </div>
      {!line.split ? (
        <div className="mt-3 grid gap-1.5 sm:max-w-xs">
          <Label className="text-xs">All {line.qty} arrive on</Label>
          <Input type="date" value={line.date || fallbackDate} onChange={(e) => onChange({ date: e.target.value })} />
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {line.tranches.map((t, i) => (
            <div key={t.key} className="grid grid-cols-[auto_minmax(0,1fr)_6rem_auto] items-center gap-2">
              <span className="w-6 text-xs text-muted-foreground">{i + 1}.</span>
              <Input type="date" aria-label={`Delivery ${i + 1} date`} value={t.due_date} onChange={(e) => setTranche(t.key, { due_date: e.target.value })} />
              <Input type="number" min={1} step={1} inputMode="numeric" aria-label={`Delivery ${i + 1} quantity`} className="text-right" value={t.qty || ""} onChange={(e) => setTranche(t.key, { qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
              <Button type="button" size="icon" variant="ghost" className="h-9 w-9" aria-label="Remove delivery" onClick={() => onChange({ tranches: line.tranches.filter((x) => x.key !== t.key) })}><X className="h-4 w-4" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={() => onChange({ tranches: [...line.tranches, { key: uid(), due_date: "", qty: Math.max(0, left) }] })}><Plus className="h-4 w-4" />Add delivery</Button>
            <span className="text-xs text-muted-foreground">or split evenly into</span>
            <Input type="number" min={1} step={1} inputMode="numeric" aria-label="Number of deliveries" className="h-9 w-16 text-right" value={parts} onChange={(e) => setParts(e.target.value)} />
            <Button type="button" size="sm" variant="secondary" className="rounded-full" onClick={evenly}>Split</Button>
          </div>
          <p className={cn("text-sm font-medium", left === 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
            {left === 0 ? <><Check className="mr-1 inline h-4 w-4" />All {line.qty} planned</> : left > 0 ? `Planned ${planned} of ${line.qty} — ${left} still to plan` : `Planned ${planned} — that is ${-left} more than the ${line.qty} ordered`}
          </p>
        </div>
      )}
    </div>
  );
}

// ================================================================ timeline ==
const TRANCHE_CHIP: Record<TrancheStatus["state"], { label: string; cls: string }> = {
  done: { label: "Done", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  part: { label: "Part", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  due: { label: "Due", cls: "bg-blue-500/15 text-blue-700 dark:text-blue-300" },
  late: { label: "Late", cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300" },
};

function TimelineStep({ tone = "muted", title, when, children }: { tone?: "done" | "muted" | "warn" | "bad"; title: ReactNode; when?: string; children?: ReactNode }) {
  const dot = { done: "bg-emerald-500", muted: "bg-muted-foreground/40", warn: "bg-amber-500", bad: "bg-rose-500" }[tone];
  return (
    <li className="relative pb-5 pl-6 last:pb-0">
      <span className="absolute left-[3px] top-1.5 bottom-0 w-px bg-border" aria-hidden />
      <span className={cn("absolute left-0 top-1.5 h-[9px] w-[9px] rounded-full ring-4 ring-card", dot)} aria-hidden />
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm font-medium">{title}</p>
        {when && <p className="text-xs text-muted-foreground tabular-nums">{when}</p>}
      </div>
      {children && <div className="mt-1 text-sm">{children}</div>}
    </li>
  );
}

function PoTimelineSheet({ poId, autoReceive, onAutoReceiveDone, onClose, onChanged, onEdit }: {
  poId: string | null; autoReceive: boolean; onAutoReceiveDone: () => void; onClose: () => void;
  onChanged: (poId: string) => void; onEdit: (poId: string) => void;
}) {
  const sessionReady = useHasSupabaseSession();
  const { canSub } = useCurrentPermissions();
  const canCosts = useCanViewCosts();
  const canEdit = canSub("inventory", "purchase_orders", "edit");
  const canReceive = canSub("inventory", "goods_receipts", "edit");
  const tlQ = useQuery({
    queryKey: ["inv", "po-timeline", poId],
    enabled: sessionReady && !!poId,
    queryFn: () => poTimeline(poId as string),
  });
  const tl = tlQ.data ?? null;
  // Who may approve (store team, never the maker) and the prices to check come from the database.
  const decisionQ = useQuery({
    queryKey: ["inv", "po-decision", poId, tl?.po.status],
    enabled: sessionReady && tl?.po.status === "pending_approval",
    queryFn: () => poDecision(poId as string),
  });
  const decision = decisionQ.data ?? null;
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [reason, setReason] = useState<null | "reject" | "close">(null);
  const [costOpen, setCostOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (autoReceive && tl && isReceivable(tl.po.status)) { setReceiveOpen(true); onAutoReceiveDone(); }
  }, [autoReceive, tl, onAutoReceiveDone]);

  const lineLabel = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of tl?.lines ?? []) m.set(l.id, `${productName(l.item_name, l.colour)}${l.size_value ? ` · ${l.size_value}` : ""}`);
    return m;
  }, [tl]);
  const tranches = useMemo(() => (tl ? trancheProgress(tl.schedules, tl.lines) : []), [tl]);
  const byDate = useMemo(() => {
    const m = new Map<string, TrancheStatus[]>();
    for (const t of tranches) { const k = t.due_date ?? ""; m.set(k, [...(m.get(k) ?? []), t]); }
    return Array.from(m.entries());
  }, [tranches]);
  const stillToCome = (tl?.lines ?? []).filter((l) => Number(l.pending_qty) > 0);
  const totalAccepted = (tl?.lines ?? []).reduce((s, l) => s + Number(l.accepted_qty || 0), 0);
  const anyReceived = (tl?.lines ?? []).some((l) => Number(l.received_qty) > 0);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    if (!poId) return;
    setBusy(key);
    try { await fn(); toast.success(ok); onChanged(poId); await tlQ.refetch(); }
    catch (e) { toast.error(errorText(e, "Something went wrong")); }
    finally { setBusy(null); }
  };

  const st = tl?.po.status ?? "";
  return (
    <Sheet open={!!poId} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full sm:max-w-xl">
        <SheetHeader className="text-left">
          <SheetTitle className="flex flex-wrap items-center gap-2">{tl?.po.po_number ?? "Purchase order"} {tl && <StatusChip status={st} />}</SheetTitle>
          <SheetDescription className="block">
            {tl ? <>{tl.po.vendor_name ?? "Vendor"}{tl.po.vendor_state ? ` · ${tl.po.vendor_state}` : ""} → {tl.po.warehouse_name ?? "HQ store"}</> : "Loading…"}
          </SheetDescription>
        </SheetHeader>

        {tlQ.isLoading && <p className="py-6 text-sm text-muted-foreground">Loading…</p>}
        {tlQ.error && <p className="py-6 text-sm text-destructive">{(tlQ.error as Error).message}</p>}
        {!tlQ.isLoading && !tl && !tlQ.error && <p className="py-6 text-sm text-muted-foreground">This order was not found.</p>}

        {tl && (
          <div className="mt-4 space-y-5">
            {/* main action(s) */}
            <div className="flex flex-wrap gap-2">
              {isReceivable(st) && canReceive && (
                <Button className="rounded-full" onClick={() => setReceiveOpen(true)}><PackageCheck className="h-4 w-4" />Receive a delivery</Button>
              )}
              {st === "pending_approval" && decision && !decision.can_decide && (
                <p className="w-full rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">Waiting for approval by the store team. {decision.why}.</p>
              )}
              {st === "pending_approval" && decision?.can_decide && (
                <div className="w-full rounded-xl border border-border p-3 text-sm">
                  <p className="font-medium">Check the prices before you approve</p>
                  <ul className="mt-2 divide-y divide-border">
                    {(decision.lines ?? []).map((l, i) => (
                      <li key={i} className="flex items-center justify-between gap-3 py-1.5">
                        <span className="min-w-0 truncate">{l.name}{l.size ? ` · size ${l.size}` : ""} <span className="text-muted-foreground">· {pcs(l.qty)} × {inr(l.price)}{l.tax ? ` + ${l.tax}% tax` : ""}</span></span>
                        <span className="shrink-0 tabular-nums">{inr(l.total)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 flex justify-between font-semibold"><span>Total</span><span className="tabular-nums">{inr(decision.total)}</span></p>
                </div>
              )}
              {st === "pending_approval" && decision?.can_decide && (
                <>
                  <Button className="rounded-full" disabled={!!busy} onClick={() => void run("approve", () => decidePo(tl.po.id, true), "Approved — the order is open")}><ThumbsUp className="h-4 w-4" />{busy === "approve" ? "Approving…" : "Approve"}</Button>
                  <Button variant="outline" className="rounded-full" disabled={!!busy} onClick={() => setReason("reject")}><X className="h-4 w-4" />Reject</Button>
                </>
              )}
              {st === "draft" && canEdit && (
                <>
                  <Button className="rounded-full" disabled={!!busy} onClick={() => void run("send", async () => {
                    const res = await submitPo(tl.po.id);
                    if (res === "pending_approval") toast.info("Another store person has to approve it before it goes to the vendor.");
                  }, "Order saved")}><Send className="h-4 w-4" />{busy === "send" ? "Sending…" : "Send for approval"}</Button>
                  <Button variant="outline" className="rounded-full" onClick={() => onEdit(tl.po.id)}><Pencil className="h-4 w-4" />Edit</Button>
                </>
              )}
              <Button variant="outline" className="rounded-full" onClick={() => printPo(tl)}><Printer className="h-4 w-4" />Print</Button>
              {canCosts && !["draft", "cancelled"].includes(st) && (
                <Button variant="outline" className="rounded-full" onClick={() => setCostOpen(true)}><Truck className="h-4 w-4" />Add transport / other cost</Button>
              )}
              {canEdit && !["cancelled", "closed", "received"].includes(st) && (
                <Button variant="ghost" className="rounded-full text-destructive hover:text-destructive" onClick={() => setReason("close")}><Ban className="h-4 w-4" />{anyReceived ? "Close — stop waiting" : "Cancel order"}</Button>
              )}
            </div>

            {/* summary numbers */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-xl bg-secondary/60 p-3"><p className="text-xs text-muted-foreground">Ordered</p><p className="text-lg font-semibold tabular-nums">{tl.lines.reduce((s, l) => s + Number(l.ordered_qty), 0).toLocaleString("en-IN")}</p></div>
              <div className="rounded-xl bg-secondary/60 p-3"><p className="text-xs text-muted-foreground">Stock added to HQ</p><p className="text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{totalAccepted.toLocaleString("en-IN")}</p></div>
              <div className="col-span-2 rounded-xl bg-secondary/60 p-3 sm:col-span-1"><p className="text-xs text-muted-foreground">Still to come</p><p className="text-lg font-semibold tabular-nums">{stillToCome.reduce((s, l) => s + Number(l.pending_qty), 0).toLocaleString("en-IN")}</p></div>
            </div>

            {/* timeline */}
            <ol className="list-none">
              <TimelineStep tone="done" title="Order made" when={fmtDate(tl.po.created_at)}>
                <span className="text-muted-foreground">{tl.po.created_by_name ? `by ${tl.po.created_by_name}` : ""}{tl.po.notes ? ` · ${tl.po.notes}` : ""}</span>
              </TimelineStep>
              {tl.po.approval_status === "pending" && <TimelineStep tone="warn" title="Waiting for the store team's approval" />}
              {tl.po.approval_status === "approved" && <TimelineStep tone="done" title="Approved" />}
              {tl.po.approval_status === "rejected" && <TimelineStep tone="bad" title="Rejected">{tl.po.rejection_reason}</TimelineStep>}
              {st === "draft" && <TimelineStep tone="muted" title="Not sent to the vendor yet" />}

              <TimelineStep tone={tranches.every((t) => t.state === "done") && tranches.length ? "done" : tranches.some((t) => t.state === "late") ? "bad" : "muted"} title="Planned deliveries">
                <div className="space-y-2">
                  {byDate.map(([date, list]) => (
                    <div key={date || "nodate"} className="rounded-lg border border-border p-2">
                      <p className="mb-1 text-xs font-medium text-muted-foreground">{date ? fmtDate(date) : "No date"}</p>
                      {list.map((t) => (
                        <div key={t.id} className="flex items-center justify-between gap-2 py-0.5">
                          <span className="min-w-0 truncate">{lineLabel.get(t.po_line_id) ?? "Item"} <span className="text-muted-foreground">× {t.qty}</span></span>
                          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", TRANCHE_CHIP[t.state].cls)}>
                            {t.state === "part" ? `${t.delivered} of ${t.qty}` : TRANCHE_CHIP[t.state].label}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                  {!byDate.length && <span className="text-muted-foreground">No plan saved.</span>}
                </div>
              </TimelineStep>

              {tl.receipts.map((r) => (
                <TimelineStep key={r.id} tone="done" title={<>Delivery received · Challan {r.challan_number || "—"}</>} when={fmtDate(r.receipt_date)}>
                  <p className="text-xs text-muted-foreground">{[r.grn_number, r.invoice_number && `Invoice ${r.invoice_number}`, r.vehicle_number && `Vehicle ${r.vehicle_number}`].filter(Boolean).join(" · ")}</p>
                  <div className="mt-1 space-y-0.5">
                    {(r.lines ?? []).map((l, i) => (
                      <div key={i} className="flex flex-wrap items-baseline justify-between gap-x-2">
                        <span className="min-w-0 truncate">{lineLabel.get(l.po_line_id) ?? "Item"}</span>
                        <span className="text-xs tabular-nums">
                          {Number(l.accepted_qty) > 0 && <span className="text-emerald-700 dark:text-emerald-300">{l.accepted_qty} accepted</span>}
                          {Number(l.rejected_qty) > 0 && <span className="ml-2 text-rose-700 dark:text-rose-300">{l.rejected_qty} rejected{l.reject_reason ? ` — ${l.reject_reason}` : ""}</span>}
                        </span>
                      </div>
                    ))}
                  </div>
                </TimelineStep>
              ))}

              {(st === "closed" || st === "cancelled") && (
                <TimelineStep tone={st === "cancelled" ? "bad" : "done"} title={st === "cancelled" ? "Cancelled" : "Closed"} when={tl.po.closed_at ? fmtDate(tl.po.closed_at) : undefined}>
                  {tl.po.close_reason && <span className="text-muted-foreground">{tl.po.close_reason}</span>}
                </TimelineStep>
              )}
              {st === "received" && <TimelineStep tone="done" title="Everything delivered" />}
            </ol>

            {/* still to come */}
            {stillToCome.length > 0 && !["closed", "cancelled"].includes(st) && (
              <div className="rounded-xl border border-border p-3">
                <p className="mb-1 text-sm font-medium">Still to come</p>
                {stillToCome.map((l) => (
                  <div key={l.id} className="flex justify-between gap-2 py-0.5 text-sm">
                    <span className="min-w-0 truncate">{lineLabel.get(l.id)}</span>
                    <span className="shrink-0 tabular-nums">{pcs(Number(l.pending_qty))}</span>
                  </div>
                ))}
              </div>
            )}

            {/* money — only when the server returned it (Money switch) */}
            {tl.po.money && (
              <div className="rounded-xl border border-border p-3 text-sm">
                <p className="mb-2 flex items-center gap-1.5 font-medium"><Wallet className="h-4 w-4" />Money</p>
                <div className="space-y-0.5">
                  {tl.lines.map((l) => (
                    <div key={l.id} className="flex justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate text-muted-foreground">{lineLabel.get(l.id)} · {l.ordered_qty} × {inr(l.unit_price)}{Number(l.tax_percent) ? ` + ${l.tax_percent}%` : ""}</span>
                      <span className="shrink-0 tabular-nums">{inr(l.line_total)}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-2 space-y-0.5 border-t border-border pt-2">
                  <div className="flex justify-between"><span className="text-muted-foreground">Items</span><span className="tabular-nums">{inr(tl.po.money.subtotal)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Tax</span><span className="tabular-nums">{inr(tl.po.money.tax_total)}</span></div>
                  <div className="flex justify-between font-semibold"><span>Order total</span><span className="tabular-nums">{inr(tl.po.money.grand_total)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Transport / other costs</span><span className="tabular-nums">{inr(tl.po.extra_costs)}</span></div>
                </div>
              </div>
            )}
          </div>
        )}

        {tl && (
          <>
            <ReceiveDialog open={receiveOpen} onOpenChange={setReceiveOpen} tl={tl} lineLabel={lineLabel} onDone={() => { onChanged(tl.po.id); void tlQ.refetch(); }} />
            <ReasonDialog
              open={reason !== null}
              onOpenChange={(o) => { if (!o) setReason(null); }}
              title={reason === "reject" ? "Reject this order?" : anyReceived ? "Close this order?" : "Cancel this order?"}
              description={reason === "reject" ? "The order is cancelled and the person who made it is told why." : anyReceived ? "Stop waiting for the rest. What was received stays in stock." : "Nothing has arrived yet, so the order is cancelled."}
              confirmLabel={reason === "reject" ? "Reject" : anyReceived ? "Close order" : "Cancel order"}
              onConfirm={async (text) => {
                if (reason === "reject") await decidePo(tl.po.id, false, text);
                else await closePo(tl.po.id, text);
                toast.success(reason === "reject" ? "Order rejected" : anyReceived ? "Order closed" : "Order cancelled");
                setReason(null);
                onChanged(tl.po.id);
                void tlQ.refetch();
              }}
            />
            {canCosts && <CostDialog open={costOpen} onOpenChange={setCostOpen} poId={tl.po.id} onDone={() => { onChanged(tl.po.id); void tlQ.refetch(); }} />}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------- receive dialog --
const RECEIVE_REJECT_REASONS = ["Damaged / torn", "Wrong size", "Wrong item", "Wrong colour", "Bad quality", "Other"] as const;
type RecvLine = { accepted: number; rejected: number; reason: string };

function ReceiveDialog({ open, onOpenChange, tl, lineLabel, onDone }: {
  open: boolean; onOpenChange: (o: boolean) => void; tl: NonNullable<PoTimeline>; lineLabel: Map<string, string>; onDone: () => void;
}) {
  const [challan, setChallan] = useState("");
  const [invoice, setInvoice] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState<Record<string, RecvLine>>({});
  const [saving, setSaving] = useState(false);
  const key = useRef(newRequestKey());
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChallan(""); setInvoice(""); setVehicle(""); setDate(today()); setSaving(false);
      setRows(Object.fromEntries(tl.lines.map((l) => [l.id, { accepted: 0, rejected: 0, reason: "" }])));
      key.current = newRequestKey();
    }
  }
  const open_lines = tl.lines.filter((l) => Number(l.pending_qty) > 0);
  const set = (id: string, patch: Partial<RecvLine>) => setRows((r) => ({ ...r, [id]: { ...(r[id] ?? { accepted: 0, rejected: 0, reason: "" }), ...patch } }));
  const totalAcc = Object.values(rows).reduce((s, r) => s + r.accepted, 0);
  const totalRej = Object.values(rows).reduce((s, r) => s + r.rejected, 0);

  async function submit() {
    if (!challan.trim()) { toast.error("Type the vendor challan number"); return; }
    for (const l of open_lines) {
      const r = rows[l.id];
      if (!r) continue;
      if (r.accepted > Number(l.pending_qty)) { toast.error(`${lineLabel.get(l.id)}: only ${l.pending_qty} still to come`); return; }
      if (r.rejected > 0 && !r.reason) { toast.error(`${lineLabel.get(l.id)}: pick why pieces were rejected`); return; }
    }
    if (totalAcc + totalRej === 0) { toast.error("Type how many pieces came for at least one item"); return; }
    setSaving(true);
    try {
      await receivePo(tl.po.id, {
        request_key: key.current,
        challan_number: challan.trim(),
        invoice_number: invoice.trim(),
        vehicle_number: vehicle.trim(),
        receipt_date: date,
        lines: open_lines.map((l) => ({ po_line_id: l.id, accepted_qty: rows[l.id]?.accepted ?? 0, rejected_qty: rows[l.id]?.rejected ?? 0, reject_reason: rows[l.id]?.reason ?? "" }))
          .filter((x) => x.accepted_qty + x.rejected_qty > 0),
      });
      toast.success(`Delivery saved — ${totalAcc} added to ${tl.po.warehouse_name ?? "HQ"}`);
      onDone();
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Could not save the delivery"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Receive a delivery · {tl.po.po_number}</DialogTitle>
          <DialogDescription>Count what came. Good pieces go into {tl.po.warehouse_name ?? "the HQ store"}; rejected pieces stay pending for the vendor to replace.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Vendor challan no." required><Input value={challan} onChange={(e) => setChallan(e.target.value)} placeholder="On the vendor's slip" /></FormField>
          <FormField label="Date"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></FormField>
          <FormField label="Invoice no." optional><Input value={invoice} onChange={(e) => setInvoice(e.target.value)} /></FormField>
          <FormField label="Vehicle no." optional><Input value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} /></FormField>
        </div>
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">What came</p>
          <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={() => setRows((r) => {
            const next = { ...r };
            for (const l of open_lines) next[l.id] = { ...(next[l.id] ?? { rejected: 0, reason: "" }), accepted: Number(l.pending_qty) } as RecvLine;
            return next;
          })}>All arrived fine</Button>
        </div>
        <div className="divide-y divide-border rounded-xl border border-border">
          {open_lines.map((l) => {
            const r = rows[l.id] ?? { accepted: 0, rejected: 0, reason: "" };
            return (
              <div key={l.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{lineLabel.get(l.id)}</span>
                  <span className="text-xs text-muted-foreground">Still to come: {Number(l.pending_qty)}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-[7rem_7rem_minmax(0,1fr)]">
                  <FormField label="Good (accept)">
                    <Input type="number" min={0} max={Number(l.pending_qty)} step={1} inputMode="numeric" className="text-right" value={r.accepted || ""} placeholder="0"
                      onChange={(e) => set(l.id, { accepted: Math.min(Number(l.pending_qty), Math.max(0, Math.floor(Number(e.target.value) || 0))) })} />
                  </FormField>
                  <FormField label="Rejected">
                    <Input type="number" min={0} step={1} inputMode="numeric" className="text-right" value={r.rejected || ""} placeholder="0"
                      onChange={(e) => set(l.id, { rejected: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
                  </FormField>
                  {r.rejected > 0 && (
                    <FormField label="Why rejected?" className="col-span-2 sm:col-span-1">
                      <Select value={r.reason || undefined} onValueChange={(v) => set(l.id, { reason: v })}>
                        <SelectTrigger aria-label="Why rejected"><SelectValue placeholder="Pick reason" /></SelectTrigger>
                        <SelectContent>{RECEIVE_REJECT_REASONS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                      </Select>
                    </FormField>
                  )}
                </div>
              </div>
            );
          })}
          {!open_lines.length && <p className="p-3 text-sm text-muted-foreground">Nothing is pending on this order.</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Back</Button>
          <Button onClick={() => void submit()} disabled={saving || !open_lines.length}>{saving ? "Saving…" : `Save delivery (${totalAcc} good${totalRej ? `, ${totalRej} rejected` : ""})`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReasonDialog({ open, onOpenChange, title, description, confirmLabel, onConfirm }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; confirmLabel: string; onConfirm: (reason: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) { setWasOpen(open); if (open) { setText(""); setSaving(false); } }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <FormField label="Reason"><Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a short reason" /></FormField>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Back</Button>
          <Button variant="destructive" disabled={saving || text.trim().length < 3} onClick={async () => {
            setSaving(true);
            try { await onConfirm(text.trim()); } catch (e) { toast.error(errorText(e, "Something went wrong")); } finally { setSaving(false); }
          }}>{saving ? "Saving…" : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CostDialog({ open, onOpenChange, poId, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; poId: string; onDone: () => void }) {
  const [kind, setKind] = useState<"transport" | "other">("transport");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) { setWasOpen(open); if (open) { setKind("transport"); setAmount(""); setDate(today()); setNote(""); setSaving(false); } }
  async function save() {
    const amt = Number(amount);
    if (!(amt > 0)) { toast.error("Type the amount"); return; }
    setSaving(true);
    try {
      const { error } = await supabase.from("inv_cost_entries" as never).insert({ entry_date: date, kind, amount: amt, note: note.trim(), ref_type: "po", ref_id: poId } as never);
      if (error) throw new Error(error.message);
      toast.success("Cost added");
      onDone();
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Could not add the cost"));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add transport / other cost</DialogTitle><DialogDescription>Money spent to get this order in (freight, loading, courier…).</DialogDescription></DialogHeader>
        <div className="grid gap-3">
          <FormField label="What for">
            <Select value={kind} onValueChange={(v) => setKind(v as "transport" | "other")}>
              <SelectTrigger aria-label="What for"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="transport">Transport</SelectItem><SelectItem value="other">Other</SelectItem></SelectContent>
            </Select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Amount ₹"><Input type="number" min={0} step="0.01" inputMode="decimal" className="text-right" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
            <FormField label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          </div>
          <FormField label="Note" optional><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Tempo from Bhiwandi" /></FormField>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Back</Button>
          <Button onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Add cost"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------- print --
function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

/** A clean printable purchase order (prices only when the server sent them). */
function printPo(tl: NonNullable<PoTimeline>) {
  const showMoney = !!tl.po.money;
  const plan = (lineId: string) => tl.schedules.filter((s) => s.po_line_id === lineId)
    .map((s) => `${esc(s.qty)} by ${esc(fmtDate(s.due_date))}`).join("<br/>");
  const rows = tl.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(productName(l.item_name, l.colour))}</td><td>${esc(l.size_value || "—")}</td>
    <td class="r">${esc(l.ordered_qty)}</td>${showMoney ? `<td class="r">${esc(inr(l.unit_price))}</td><td class="r">${esc(l.tax_percent ?? 0)}%</td><td class="r">${esc(inr(l.line_total))}</td>` : ""}
    <td>${plan(l.id)}</td></tr>`).join("");
  const money = showMoney && tl.po.money ? `<table class="tot"><tr><td>Items</td><td class="r">${esc(inr(tl.po.money.subtotal))}</td></tr>
    <tr><td>Tax</td><td class="r">${esc(inr(tl.po.money.tax_total))}</td></tr><tr><th>Total</th><th class="r">${esc(inr(tl.po.money.grand_total))}</th></tr></table>` : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(tl.po.po_number)}</title><style>
    body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;margin:32px;font-size:13px}
    h1{font-size:20px;margin:0 0 4px} .muted{color:#555} table{border-collapse:collapse;width:100%;margin-top:16px}
    th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top} th{background:#f3f3f3} .r{text-align:right}
    .grid{display:flex;gap:32px;margin-top:16px} .tot{width:auto;margin-left:auto} @media print{body{margin:12mm}}
  </style></head><body>
    <h1>Purchase order ${esc(tl.po.po_number)}</h1>
    <div class="muted">Date ${esc(fmtDate(tl.po.po_date))}${tl.po.expected_date ? ` · Deliver by ${esc(fmtDate(tl.po.expected_date))}` : ""}</div>
    <div class="grid"><div><b>To (vendor)</b><br/>${esc(tl.po.vendor_name)}${tl.po.vendor_state ? `<br/>${esc(tl.po.vendor_state)}` : ""}</div>
    <div><b>Deliver to</b><br/>${esc(tl.po.warehouse_name ?? "HQ store")}</div></div>
    <table><thead><tr><th>#</th><th>Item</th><th>Size</th><th class="r">Qty</th>${showMoney ? `<th class="r">Price</th><th class="r">Tax</th><th class="r">Amount</th>` : ""}<th>Delivery plan</th></tr></thead><tbody>${rows}</tbody></table>
    ${money}
    ${tl.po.notes ? `<p><b>Note:</b> ${esc(tl.po.notes)}</p>` : ""}
    <p class="muted" style="margin-top:40px">Please write our PO number on every delivery challan.</p>
  </body></html>`;
  void printDocument(`Purchase order ${tl.po.po_number}`, () => html);
}
