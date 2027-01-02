import { OldRecordsButton } from "@/components/OldRecordsButton";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, PackagePlus, Pencil, Plus, Trash2, Wrench, XCircle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { logActivity } from "@/lib/activity-log";
import { stockCorrectionDelta } from "@/lib/stock-correction";
import {
  adjustStock, cleanDbError, defectiveAction, inr, itemCostList, lowStockRows, productName, useCanViewCosts,
  type PlaceType,
} from "@/lib/inventory-api";
import { errorMessage, errorText } from "@/lib/form-copy";

type StockSearch = { low?: 1 };

export const Route = createFileRoute("/admin/inventory/stock")({
  validateSearch: (s: Record<string, unknown>): StockSearch => (String(s.low ?? "") === "1" ? { low: 1 } : {}),
  head: () => ({ meta: [
    { title: "Uniform Stock — Radiant" },
    { name: "description", content: "Who holds which uniform stock, at HQ, branches, field officers and guards." },
  ] }),
  component: StockPage,
});

type Tab = "warehouse" | "branch" | "field_officer" | "guard" | "defective" | "low";
const TAB_LABEL: Record<Tab, string> = {
  warehouse: "HQ store",
  branch: "Branches",
  field_officer: "Field officers",
  guard: "Guards",
  defective: "Damaged stock",
  low: "Low stock",
};
/** Balance location types read for each tab (older rows may say security_guard). */
const TAB_TYPES: Record<Exclude<Tab, "low">, string[]> = {
  warehouse: ["warehouse"],
  branch: ["branch"],
  field_officer: ["field_officer"],
  guard: ["guard", "security_guard"],
  defective: ["defective"],
};

type Balance = { id: string; location_type: string; location_id: string; item_id: string; size_value: string; qty: number };
type Item = { id: string; name: string; colour: string | null; item_code: string | null; is_sized: boolean; enabled: boolean };
type Holder = { id: string; name: string; sub: string; pieces: number; lines: Balance[]; value: number | null };

async function fetchAllBalances(types: string[]): Promise<Balance[]> {
  const out: Balance[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase
      .from("inv_stock_balances" as never)
      .select("id,location_type,location_id,item_id,size_value,qty")
      .in("location_type", types)
      .neq("qty", 0)
      .order("id")
      .range(from, from + size - 1);
    if (error) throw error;
    const rows = (data as unknown as Balance[]) ?? [];
    out.push(...rows);
    if (rows.length < size) break;
  }
  return out;
}

type Person = { full_name: string; employee_code: string | null };
const NO_PEOPLE = new Map<string, Person>();

async function fetchPeople(ids: string[]): Promise<Map<string, { full_name: string; employee_code: string | null }>> {
  const map = new Map<string, { full_name: string; employee_code: string | null }>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("candidates" as never)
      .select("id,full_name,employee_code")
      .in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const c of (data as unknown as { id: string; full_name: string; employee_code: string | null }[]) ?? []) map.set(c.id, c);
  }
  return map;
}

function StockPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const perms = useCurrentPermissions();
  const hasSession = useHasSupabaseSession();
  const canCosts = useCanViewCosts();
  const canEdit = perms.canSub("inventory", "stock_report", "edit");
  const canDelete = perms.canSub("inventory", "stock_report", "delete");

  const [tab, setTab] = useSessionState<Tab>("admin.inventory.stock:tab", "warehouse");
  const [q, setQ] = useSessionState("admin.inventory.stock:q", "");
  const dq = useDeferredValue(q);

  // Dashboard / alert link ?low=1 opens Low stock once, then drops the flag.
  useEffect(() => {
    if (search.low === 1) {
      setTab("low");
      void navigate({ to: "/admin/inventory/stock", search: {}, replace: true });
    }
  }, [search.low, setTab, navigate]);

  const types = tab === "low" ? null : TAB_TYPES[tab];
  const balancesQ = useQuery({
    queryKey: ["inv", "stock-balances", tab],
    enabled: hasSession && !!types,
    queryFn: () => fetchAllBalances(types ?? []),
  });
  const balances = balancesQ.data ?? [];

  const lowQ = useQuery({
    queryKey: ["inv", "low-stock-rows"],
    enabled: hasSession,
    queryFn: lowStockRows,
  });
  const lowRows = lowQ.data ?? [];

  const { data: items = [] } = useQuery({
    queryKey: ["inv", "items-for-stock"],
    enabled: hasSession,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,name,colour,item_code,is_sized,enabled").order("name");
      if (error) throw error;
      return (data as unknown as Item[]) ?? [];
    },
  });
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const { data: costs = [] } = useQuery({
    queryKey: ["inv", "item-costs"],
    enabled: hasSession && canCosts,
    queryFn: itemCostList,
  });
  const costMap = useMemo(() => new Map(costs.map((c) => [c.item_id, Number(c.standard_cost || 0)])), [costs]);

  const { data: warehouses = [] } = useQuery({
    queryKey: ["inv", "warehouses-names"],
    enabled: hasSession,
    queryFn: async () => {
      const { data } = await supabase.from("inv_warehouses" as never).select("id,name").order("name");
      return (data as unknown as { id: string; name: string }[]) ?? [];
    },
  });
  const { data: branches = [] } = useQuery({
    queryKey: ["inv", "branches-names"],
    enabled: hasSession,
    queryFn: async () => {
      const { data } = await supabase.from("branches" as never).select("id,name,code").order("name");
      return (data as unknown as { id: string; name: string; code: string | null }[]) ?? [];
    },
  });
  const whMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w.name])), [warehouses]);
  const brMap = useMemo(() => new Map(branches.map((b) => [b.id, b.code ? `${b.code} – ${b.name}` : b.name])), [branches]);

  // Only fetch people who actually appear in the loaded balances.
  const personIds = useMemo(() => {
    const ids = new Set<string>();
    for (const b of balances) if (!whMap.has(b.location_id) && !brMap.has(b.location_id)) ids.add(b.location_id);
    return Array.from(ids).sort();
  }, [balances, whMap, brMap]);
  const { data: people = NO_PEOPLE } = useQuery({
    queryKey: ["inv", "stock-people", personIds],
    enabled: hasSession && personIds.length > 0,
    queryFn: () => fetchPeople(personIds),
  });

  const nameOf = (id: string): { name: string; sub: string } => {
    if (whMap.has(id)) return { name: whMap.get(id)!, sub: "HQ store" };
    if (brMap.has(id)) return { name: brMap.get(id)!, sub: "Branch" };
    const p = people.get(id);
    return p ? { name: p.full_name, sub: p.employee_code ?? "" } : { name: "…", sub: "" };
  };

  const holders: Holder[] = useMemo(() => {
    const m = new Map<string, Holder>();
    for (const b of balances) {
      let h = m.get(b.location_id);
      if (!h) {
        const n = nameOf(b.location_id);
        h = { id: b.location_id, name: n.name, sub: n.sub, pieces: 0, lines: [], value: canCosts ? 0 : null };
        m.set(b.location_id, h);
      }
      h.pieces += Number(b.qty);
      h.lines.push(b);
      if (h.value != null) h.value += Number(b.qty) * (costMap.get(b.item_id) ?? 0);
    }
    return Array.from(m.values())
      .filter((h) => matchesSearch(dq, [h.name, h.sub]))
      .sort((a, b) => b.pieces - a.pieces || a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balances, people, whMap, brMap, costMap, canCosts, dq]);

  const lowFiltered = useMemo(
    () => rankBySearch(lowRows, dq, (r) => [r.item_name, r.size_value]),
    [lowRows, dq],
  );

  const pg = usePagination(holders);
  const lowPg = usePagination(lowFiltered);
  const totalPieces = holders.reduce((s, h) => s + h.pieces, 0);
  const totalValue = canCosts ? holders.reduce((s, h) => s + (h.value ?? 0), 0) : null;

  const [openHolder, setOpenHolder] = useState<string | null>(null);
  const holder = openHolder ? holders.find((h) => h.id === openHolder) ?? null : null;
  const [adjustFor, setAdjustFor] = useState<{ type: PlaceType; id: string } | null>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);

  const tabs = (Object.keys(TAB_LABEL) as Tab[]).map((t) => ({
    value: t,
    label: TAB_LABEL[t],
    count: t === "low" ? lowRows.length : t === tab ? holders.length : null,
  }));

  const placeTypeForTab: PlaceType | null = tab === "low" ? "warehouse" : tab === "defective" ? "defective" : tab;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock"
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        primaryAction={canEdit ? { label: "Opening stock / count", icon: PackagePlus, onClick: () => { setAdjustFor(null); setAdjustOpen(true); } } : undefined}
        actions={
          <>
            <Button asChild variant="outline" className="rounded-full">
              <Link to="/admin/inventory/stock-ledger">Who got what</Link>
            </Button>
            <OldRecordsButton label="Old stock lists" kinds={["uniform_issue", "manager_issue", "product_return", "product", "purchase_order", "delivery_challan", "vendor"]} />
          </>
        }
        kpis={
          <>
            <PageStat label="Pieces" value={totalPieces.toLocaleString("en-IN")} sub={TAB_LABEL[tab]} />
            <PageStat label="Holders" value={holders.length.toLocaleString("en-IN")} sub={TAB_LABEL[tab]} />
            {totalValue != null && tab !== "low" && <PageStat label="Value" value={inr(totalValue)} sub="At purchase cost" />}
            <PageStat label="Low stock at HQ" value={lowRows.length.toLocaleString("en-IN")} tone="warning" onClick={() => setTab("low")} active={tab === "low"} />
          </>
        }
      />

      <RegisterCard
        title={tab === "low" ? "Low stock at HQ" : TAB_LABEL[tab]}
        subtitle={tab === "low" ? "Sizes at or below their reorder level. Order more from Purchase orders." : "Tap a row to see items and sizes."}
        tabs={<RegisterTabs label="Place" items={tabs} value={tab} onChange={(v) => setTab(v as Tab)} />}
        search={<RegisterSearch value={q} onChange={setQ} placeholder={tab === "low" ? "Search item or size…" : "Search name…"} />}
        count={tab === "low" ? `${lowFiltered.length.toLocaleString("en-IN")} sizes` : `${holders.length.toLocaleString("en-IN")} holders`}
      >
        {tab === "low" ? (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">Item</th>
                  <th className="px-5 py-3.5 font-medium">Size</th>
                  <th className="px-5 py-3.5 text-right font-medium">At HQ</th>
                  <th className="px-5 py-3.5 text-right font-medium">Reorder at</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lowPg.pageRows.map((r) => (
                  <tr key={`${r.item_id}-${r.size_value}`}>
                    <td className="px-5 py-3" data-label="Item"><RegisterNameCell name={productName(r.item_name, itemMap.get(r.item_id)?.colour)} /></td>
                    <td className="px-5 py-3" data-label="Size">{r.size_value || "—"}</td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums text-warning" data-label="At HQ">{Number(r.qty).toLocaleString("en-IN")}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-muted-foreground" data-label="Reorder at">{Number(r.reorder_level).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
                {!lowFiltered.length && (
                  <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground" data-label="">{lowQ.isLoading ? "Loading…" : lowQ.isError ? errorText(lowQ.error, "Could not load low stock") : "Nothing is low. Good."}</td></tr>
                )}
              </tbody>
            </table>
            <DataPagination {...lowPg} label="sizes" />
          </>
        ) : (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-5 py-3.5 font-medium">{tab === "defective" ? "Held at" : "Name"}</th>
                  <th className="px-5 py-3.5 text-right font-medium">Pieces</th>
                  <th className="px-5 py-3.5 text-right font-medium">Items</th>
                  {canCosts && <th className="px-5 py-3.5 text-right font-medium">Value</th>}
                  <th className="px-5 py-3.5" data-col="actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pg.pageRows.map((h) => (
                  <tr key={h.id} className="cursor-pointer hover:bg-secondary/70" onClick={() => setOpenHolder(h.id)}>
                    <td className="px-5 py-3" data-label={tab === "defective" ? "Held at" : "Name"}><RegisterNameCell name={h.name} secondary={h.sub || undefined} /></td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums" data-label="Pieces">{h.pieces.toLocaleString("en-IN")}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-muted-foreground" data-label="Items">{h.lines.length.toLocaleString("en-IN")}</td>
                    {canCosts && <td className="px-5 py-3 text-right tabular-nums" data-label="Value">{inr(h.value)}</td>}
                    <td className="px-5 py-3 text-right" data-col="actions" data-label="">
                      <Button variant="outline" size="sm" className="rounded-full" onClick={(e) => { e.stopPropagation(); setOpenHolder(h.id); }}>View</Button>
                    </td>
                  </tr>
                ))}
                {!holders.length && (
                  <tr><td colSpan={canCosts ? 5 : 4} className="px-5 py-8 text-center text-muted-foreground" data-label="">
                    {balancesQ.isLoading ? "Loading…" : balancesQ.isError ? errorText(balancesQ.error, "Could not load stock") : "No stock here."}
                  </td></tr>
                )}
              </tbody>
            </table>
            <DataPagination {...pg} label="holders" />
          </>
        )}
      </RegisterCard>

      <HolderDialog
        holder={holder}
        tab={tab}
        itemMap={itemMap}
        costMap={canCosts ? costMap : null}
        canEdit={canEdit}
        canDelete={canDelete}
        onClose={() => setOpenHolder(null)}
        onAdjust={() => {
          if (!holder || !placeTypeForTab) return;
          setAdjustFor({ type: placeTypeForTab, id: holder.id });
          setAdjustOpen(true);
        }}
      />

      {adjustOpen && (
        <AdjustDialog
          initial={adjustFor}
          tab={tab}
          holders={holders}
          warehouses={warehouses}
          branches={branches}
          items={items}
          onClose={() => setAdjustOpen(false)}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------ holder view --
function HolderDialog({
  holder, tab, itemMap, costMap, canEdit, canDelete, onClose, onAdjust,
}: {
  holder: Holder | null;
  tab: Tab;
  itemMap: Map<string, Item>;
  costMap: Map<string, number> | null;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onAdjust: () => void;
}) {
  const qc = useQueryClient();
  const [damaged, setDamaged] = useState<{ line: Balance; action: "repaired" | "write_off" } | null>(null);
  const [correction, setCorrection] = useState<{ line: Balance; remove: boolean } | null>(null);

  const lines = useMemo(() => {
    if (!holder) return [];
    return [...holder.lines].sort((a, b) => {
      const ia = itemMap.get(a.item_id)?.name ?? "";
      const ib = itemMap.get(b.item_id)?.name ?? "";
      return ia.localeCompare(ib) || a.size_value.localeCompare(b.size_value, undefined, { numeric: true });
    });
  }, [holder, itemMap]);

  const label = (l: Balance) => {
    const it = itemMap.get(l.item_id);
    return it ? productName(it.name, it.colour) : "Item";
  };

  return (
    <>
      <Dialog open={!!holder} onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent className="max-w-2xl sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{holder?.name}</DialogTitle>
            <DialogDescription>
              {holder ? `${holder.pieces.toLocaleString("en-IN")} pieces${holder.value != null ? ` · ${inr(holder.value)}` : ""}` : ""}
              {tab === "defective" ? " · Damaged stock: repair it back to stock or write it off." : ""}
            </DialogDescription>
            {tab === "defective" && holder && canEdit && (
              <Link
                to="/admin/inventory/goods-receipts"
                search={{ return: holder.id }}
                className="text-sm font-medium text-accent underline-offset-4 hover:underline"
              >
                Send damaged pieces back to the vendor →
              </Link>
            )}
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto rounded-2xl border border-border">
            <table className="ios-table w-full text-sm">
              <thead className="text-left text-[12px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 font-medium">Size</th>
                  <th className="px-4 py-3 text-right font-medium">Qty</th>
                  {costMap && <th className="px-4 py-3 text-right font-medium">Value</th>}
                  {(canEdit || canDelete) && <th className="px-4 py-3" data-col="actions" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5" data-label="Item">{label(l)}</td>
                    <td className="px-4 py-2.5" data-label="Size">{l.size_value || "—"}</td>
                    <td className="px-4 py-2.5 text-right font-medium tabular-nums" data-label="Qty">{Number(l.qty).toLocaleString("en-IN")}</td>
                    {costMap && <td className="px-4 py-2.5 text-right tabular-nums" data-label="Value">{inr(Number(l.qty) * (costMap.get(l.item_id) ?? 0))}</td>}
                    {(canEdit || canDelete) && (
                      <td className="px-4 py-2.5 text-right" data-col="actions" data-label="">
                        <div className="inline-flex items-center gap-1">
                          {tab === "defective" && canEdit ? (
                            <>
                              <Button size="sm" variant="outline" className="rounded-full" onClick={() => setDamaged({ line: l, action: "repaired" })}>
                                <Wrench className="h-3.5 w-3.5" />Repaired — back to stock
                              </Button>
                              <RowActionsMenu label={`More for ${label(l)}`} actions={[
                                { label: "Write off", icon: XCircle, destructive: true, onClick: () => setDamaged({ line: l, action: "write_off" }) },
                              ]} />
                            </>
                          ) : (
                            <>
                              {canEdit && (
                                <Button size="icon" variant="outline" title="Correct quantity" aria-label={`Correct quantity for ${label(l)}`} onClick={() => setCorrection({ line: l, remove: false })}>
                                  <Pencil className="h-4 w-4" />
                                </Button>
                              )}
                              {canDelete && (
                                <RowActionsMenu label={`More for ${label(l)}`} actions={[
                                  { label: "Remove stock", icon: Trash2, destructive: true, onClick: () => setCorrection({ line: l, remove: true }) },
                                ]} />
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DialogFooter>
            {canEdit && tab !== "defective" && (
              <Button variant="outline" onClick={onAdjust}><Plus className="h-4 w-4" />Opening stock / count</Button>
            )}
            <Button onClick={onClose}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {damaged && holder && (
        <DamagedDialog
          holderId={holder.id}
          line={damaged.line}
          action={damaged.action}
          itemLabel={label(damaged.line)}
          onClose={() => setDamaged(null)}
          onDone={() => {
            setDamaged(null);
            void qc.invalidateQueries({ queryKey: ["inv"] });
          }}
        />
      )}
      {correction && holder && (
        <CorrectionDialog
          line={correction.line}
          remove={correction.remove}
          label={`${label(correction.line)} · ${holder.name}`}
          onClose={() => setCorrection(null)}
        />
      )}
    </>
  );
}

function DamagedDialog({ holderId, line, action, itemLabel, onClose, onDone }: {
  holderId: string; line: Balance; action: "repaired" | "write_off"; itemLabel: string; onClose: () => void; onDone: () => void;
}) {
  const [qty, setQty] = useState(String(Number(line.qty)));
  const [note, setNote] = useState("");
  const mut = useMutation({
    mutationFn: () => defectiveAction(holderId, line.item_id, line.size_value ?? "", Number(qty), action, note.trim()),
    onSuccess: () => {
      toast.success(action === "repaired" ? "Moved back to stock" : "Written off");
      onDone();
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
  const n = Number(qty);
  const valid = Number.isFinite(n) && n > 0 && n <= Number(line.qty) && (action === "repaired" || note.trim().length >= 3);
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !mut.isPending) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{action === "repaired" ? "Repaired — back to stock" : "Write off"}</DialogTitle>
          <DialogDescription>{itemLabel} · Size {line.size_value || "—"} · {Number(line.qty)} damaged</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="dmg-qty">How many</Label>
            <Input id="dmg-qty" type="number" min="1" max={Number(line.qty)} value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dmg-note">{action === "repaired" ? "Note (optional)" : "Why (required)"}</Label>
            <Textarea id="dmg-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={mut.isPending} onClick={onClose}>Cancel</Button>
          <Button variant={action === "write_off" ? "destructive" : "default"} disabled={!valid || mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {action === "repaired" ? "Back to stock" : "Write off"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Existing correction RPC (correct_inventory_stock): set one balance to a counted quantity; history kept. */
function CorrectionDialog({ line, remove, label, onClose }: { line: Balance; remove: boolean; label: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [targetQty, setTargetQty] = useState(remove ? "0" : String(Number(line.qty)));
  const [reason, setReason] = useState("");
  const mut = useMutation({
    mutationFn: async () => {
      const target = remove ? 0 : Number(targetQty);
      stockCorrectionDelta(Number(line.qty), target);
      if (reason.trim().length < 3) throw new Error("Write the reason");
      const { error } = await supabase.rpc("correct_inventory_stock" as never, {
        _balance_id: line.id, _expected_qty: Number(line.qty), _new_qty: target, _reason: reason.trim(),
      } as never);
      if (error) throw new Error(cleanDbError(error.message));
      void logActivity({ module: "Uniform Stock Report", action: remove ? "delete" : "update", entityType: "inv_stock_balances", entityId: line.id, entityLabel: label,
        details: { previous_qty: Number(line.qty), corrected_qty: target, reason: reason.trim(), history_preserved: true } });
    },
    onSuccess: () => {
      toast.success(remove ? "Stock removed; history kept" : "Quantity corrected");
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onClose();
    },
    onError: (e: unknown) => toast.error(errorText(e, "Could not correct stock")),
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !mut.isPending) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{remove ? "Remove stock" : "Correct quantity"}</DialogTitle>
          <DialogDescription>{label} · Size {line.size_value || "—"}. Now {Number(line.qty)}. Past movements stay saved.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!remove && (
            <div className="space-y-1.5">
              <Label htmlFor="corr-qty">Correct quantity</Label>
              <Input id="corr-qty" type="number" min="0" value={targetQty} onChange={(e) => setTargetQty(e.target.value)} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="corr-reason">Reason</Label>
            <Textarea id="corr-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={mut.isPending} onClick={onClose}>Cancel</Button>
          <Button variant={remove ? "destructive" : "default"} disabled={mut.isPending || reason.trim().length < 3} onClick={() => mut.mutate()}>
            {mut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{remove ? "Remove stock" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------- opening stock / count --
type AdjLine = { key: string; item_id: string; size_value: string; qty: string };

function AdjustDialog({ initial, tab, holders, warehouses, branches, items, onClose }: {
  initial: { type: PlaceType; id: string } | null;
  tab: Tab;
  holders: Holder[];
  warehouses: { id: string; name: string }[];
  branches: { id: string; name: string; code: string | null }[];
  items: Item[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const hasSession = useHasSupabaseSession();
  // Places: HQ stores and branches always; officers/guards that are listed on the open tab.
  const places = useMemo(() => {
    const out: { key: string; type: PlaceType; id: string; label: string }[] = [];
    for (const w of warehouses) out.push({ key: `warehouse:${w.id}`, type: "warehouse", id: w.id, label: `HQ store · ${w.name}` });
    for (const b of branches) out.push({ key: `branch:${b.id}`, type: "branch", id: b.id, label: `Branch · ${b.code ? `${b.code} – ${b.name}` : b.name}` });
    if (tab === "field_officer" || tab === "guard") {
      for (const h of holders) out.push({ key: `${tab}:${h.id}`, type: tab, id: h.id, label: `${tab === "guard" ? "Guard" : "Field officer"} · ${h.name}` });
    }
    if (initial && !out.some((p) => p.key === `${initial.type}:${initial.id}`)) {
      out.push({ key: `${initial.type}:${initial.id}`, type: initial.type, id: initial.id, label: holders.find((h) => h.id === initial.id)?.name ?? "Selected place" });
    }
    return out;
  }, [warehouses, branches, holders, tab, initial]);

  const [placeKey, setPlaceKey] = useState(initial ? `${initial.type}:${initial.id}` : places[0]?.key ?? "");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<AdjLine[]>([{ key: crypto.randomUUID(), item_id: "", size_value: "", qty: "" }]);

  const activeItems = useMemo(() => items.filter((i) => i.enabled), [items]);
  const itemIds = useMemo(() => Array.from(new Set(lines.map((l) => l.item_id).filter(Boolean))).sort(), [lines]);
  const { data: sizes = [] } = useQuery({
    queryKey: ["inv", "item-sizes", itemIds],
    enabled: hasSession && itemIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_item_sizes" as never).select("item_id,size_value,enabled,sort_order").in("item_id", itemIds).order("sort_order");
      if (error) throw error;
      return (data as unknown as { item_id: string; size_value: string; enabled: boolean }[]) ?? [];
    },
  });

  const place = places.find((p) => p.key === placeKey) ?? null;
  const valid = !!place && reason.trim().length >= 3 && lines.some((l) => l.item_id && Number(l.qty) !== 0 && Number.isFinite(Number(l.qty)))
    && lines.every((l) => !l.item_id || !itemsSized(l.item_id) || l.size_value);

  function itemsSized(id: string) { return !!items.find((i) => i.id === id)?.is_sized; }

  const mut = useMutation({
    mutationFn: () => adjustStock({
      location_type: place!.type,
      location_id: place!.id,
      reason: reason.trim(),
      lines: lines.filter((l) => l.item_id && Number(l.qty) !== 0).map((l) => ({ item_id: l.item_id, size_value: l.size_value, qty_change: Number(l.qty) })),
    }),
    onSuccess: (n) => {
      toast.success(`Saved ${n} line${n === 1 ? "" : "s"}`);
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onClose();
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });

  const setLine = (key: string, patch: Partial<AdjLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !mut.isPending) onClose(); }}>
      <DialogContent className="max-w-2xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Opening stock / count</DialogTitle>
          <DialogDescription>Add stock that was already there, or fix a count. Type + to add, − to take away.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Place</Label>
            <Select value={placeKey} onValueChange={setPlaceKey}>
              <SelectTrigger className="[&>span]:truncate"><SelectValue placeholder="Choose the place" /></SelectTrigger>
              <SelectContent>
                {places.map((p) => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            {lines.map((l) => {
              const sized = itemsSized(l.item_id);
              const itemSizes = sizes.filter((s) => s.item_id === l.item_id && s.enabled);
              return (
                <div key={l.key} className="grid grid-cols-1 gap-2 rounded-2xl border border-border p-2 sm:grid-cols-[1fr_120px_110px_auto]">
                  <Select value={l.item_id} onValueChange={(v) => setLine(l.key, { item_id: v, size_value: "" })}>
                    <SelectTrigger className="[&>span]:truncate"><SelectValue placeholder="Item" /></SelectTrigger>
                    <SelectContent>
                      {activeItems.map((i) => <SelectItem key={i.id} value={i.id}>{productName(i.name, i.colour)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Select value={l.size_value || "_none"} onValueChange={(v) => setLine(l.key, { size_value: v === "_none" ? "" : v })} disabled={!sized}>
                    <SelectTrigger><SelectValue placeholder="Size" /></SelectTrigger>
                    <SelectContent>
                      {!sized && <SelectItem value="_none">No size</SelectItem>}
                      {sized && <SelectItem value="_none" disabled>Choose size</SelectItem>}
                      {itemSizes.map((s) => <SelectItem key={s.size_value} value={s.size_value}>{s.size_value}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Input type="number" inputMode="numeric" placeholder="+ / −" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} aria-label="Change" />
                  <Button variant="ghost" size="icon" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
            <Button variant="outline" size="sm" className="rounded-full" onClick={() => setLines((ls) => [...ls, { key: crypto.randomUUID(), item_id: "", size_value: "", qty: "" }])}>
              <Plus className="h-4 w-4" />Add item
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="adj-reason">Reason</Label>
            <Textarea id="adj-reason" placeholder="e.g. Opening stock on 1 Dec / Count on 12 Dec" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={mut.isPending} onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
