import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { ArrowRight, Building2, Check, ChevronLeft, FileText, Minus, PackageCheck, Plus, Printer, Truck, Undo2, User, Warehouse as WarehouseIcon, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { useUserBranchScope } from "@/lib/use-user-branch-scope";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { cn } from "@/lib/utils";
import {
  PLACE_LABEL,
  TRANSFER_REJECT_REASONS,
  branchRequirement,
  cancelTransfer,
  newRequestKey,
  productName,
  receiveTransfer,
  sendTransfer,
  transferRejectTarget,
  useCanViewCosts,
  type HolderType,
  placesICanActFor,
  type MyPlace,
} from "@/lib/inventory-api";
import { printDocument } from "@/lib/print-document";
import { errorText } from "@/lib/form-copy";

type TransfersSearch = { id?: string; new?: "1" };

export const Route = createFileRoute("/admin/inventory/transfers")({
  validateSearch: (s: Record<string, unknown>): TransfersSearch => ({
    id: typeof s.id === "string" && s.id ? s.id : undefined,
    ...(s.new === "1" || s.new === 1 || s.new === true ? { new: "1" as const } : {}),
  }),
  component: TransfersPage,
});

// ------------------------------------------------------------------ types --
type TransferLine = {
  id: string; item_id: string; size_value: string; dispatched_qty: number; received_qty: number;
  rejected_qty: number; reject_reason: string; sort_order: number;
};
type Transfer = {
  id: string; transfer_number: string; transfer_date: string; status: string; created_at: string;
  source_type: string; source_id: string; destination_type: string; destination_id: string;
  vehicle_number: string; driver_name: string; driver_phone: string; notes: string;
  dispatched_by: string | null; dispatched_at: string | null; received_by: string | null; received_at: string | null;
  cancelled_at: string | null; cancel_reason: string; receive_notes: string; request_id: string | null;
  inv_transfer_lines: TransferLine[] | null;
};
type WarehouseRow = { id: string; name: string; is_default: boolean };
type BranchRow = { id: string; name: string; code: string | null };
type OfficerRow = { id: string; full_name: string; employee_code: string | null; status: string | null };
type ItemRow = { id: string; name: string; colour: string | null; item_code: string | null };
type Place = { type: HolderType; id: string };

const TRANSFER_COLUMNS =
  "id,transfer_number,transfer_date,status,created_at,source_type,source_id,destination_type,destination_id,vehicle_number,driver_name,driver_phone,notes,dispatched_by,dispatched_at,received_by,received_at,cancelled_at,cancel_reason,receive_notes,request_id,inv_transfer_lines(id,item_id,size_value,dispatched_qty,received_qty,rejected_qty,reject_reason,sort_order)";

const ON_THE_WAY = new Set(["in_transit", "dispatched"]);
const RECEIVED = new Set(["received", "partially_received", "completed"]);

function statusInfo(status: string): { label: string; cls: string } {
  if (ON_THE_WAY.has(status)) return { label: "On the way", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" };
  if (status === "partially_received") return { label: "Received · some rejected", cls: "bg-orange-500/15 text-orange-700 dark:text-orange-300" };
  if (RECEIVED.has(status)) return { label: "Received", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  if (status === "cancelled") return { label: "Called back", cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300" };
  if (status === "draft") return { label: "Not sent (old draft)", cls: "bg-secondary text-muted-foreground" };
  return { label: status.replace(/_/g, " "), cls: "bg-secondary text-muted-foreground" };
}

const pieces = (lines: TransferLine[] | null | undefined, key: "dispatched_qty" | "received_qty" | "rejected_qty" = "dispatched_qty") =>
  (lines ?? []).reduce((s, l) => s + Number(l[key] ?? 0), 0);

const fmtDateTime = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const fmtDate = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

const errText = (e: unknown) => (errorText(e, "Something went wrong"));

// ------------------------------------------------------- places (names) --
function usePlaces() {
  const hasSession = useHasSupabaseSession();
  const warehouses = useQuery({
    queryKey: ["inv", "transfer-places", "warehouses"],
    enabled: hasSession,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_warehouses" as never).select("id,name,is_default").eq("enabled", true)
        .order("is_default", { ascending: false }).order("name");
      if (error) throw error;
      return (data as unknown as WarehouseRow[]) ?? [];
    },
  });
  const branches = useQuery({
    queryKey: ["inv", "transfer-places", "branches"],
    enabled: hasSession,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("branches" as never).select("id,name,code").order("name");
      if (error) throw error;
      return (data as unknown as BranchRow[]) ?? [];
    },
  });
  // Field officers only (a few hundred at most) — never the guard workforce.
  const officers = useQuery({
    queryKey: ["inv", "transfer-places", "field-officers"],
    enabled: hasSession,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("candidates" as never).select("id,full_name,employee_code,status")
        .eq("role_key", "field_officer").order("full_name").limit(2000);
      if (error) throw error;
      return (data as unknown as OfficerRow[]) ?? [];
    },
  });
  const w = warehouses.data ?? [];
  const b = branches.data ?? [];
  const o = officers.data ?? [];
  const name = useMemo(() => {
    const wm = new Map(w.map((x) => [x.id, x.name]));
    const bm = new Map(b.map((x) => [x.id, `${x.name} branch`]));
    const om = new Map(o.map((x) => [x.id, x.employee_code ? `${x.full_name} · ${x.employee_code}` : x.full_name]));
    return (type: string, id: string): string => {
      if (type === "warehouse") return wm.get(id) ?? "HQ store";
      if (type === "branch") return bm.get(id) ?? "A branch";
      if (type === "field_officer") return om.get(id) ?? "A field officer";
      return PLACE_LABEL[type as HolderType] ?? type;
    };
  }, [w, b, o]);
  return { warehouses: w, branches: b, officers: o, name };
}

function useItems() {
  const hasSession = useHasSupabaseSession();
  return useQuery({
    queryKey: ["inv", "items-names"],
    enabled: hasSession,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,name,colour,item_code").order("name");
      if (error) throw error;
      return (data as unknown as ItemRow[]) ?? [];
    },
  });
}

// --------------------------------------------------------------- page --
function TransfersPage() {
  const hasSession = useHasSupabaseSession();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/inventory/transfers" });
  const places = usePlaces();
  const items = useItems();
  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);

  const [tab, setTab] = useSessionState<"way" | "received" | "cancelled" | "all">("admin.inventory.transfers:tab", "way");
  const [query, setQuery] = useSessionState("admin.inventory.transfers:query", "");
  const deferredQuery = useDeferredValue(query);
  const [sendOpen, setSendOpen] = useState(false);
  // Dashboard "Send stock" lands here with ?new=1: open the send form once.
  useEffect(() => {
    if (search.new !== "1") return;
    setSendOpen(true);
    void navigate({ search: {}, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.new]);
  const [receiving, setReceiving] = useState<Transfer | null>(null);
  const [callingBack, setCallingBack] = useState<Transfer | null>(null);

  const { data: transfers = [], isLoading, error: listError } = useQuery({
    queryKey: ["inv", "transfers", "list"],
    enabled: hasSession,
    queryFn: async () => {
      // Newest 300, plus every parcel still on the way however old it is.
      const [recent, way] = await Promise.all([
        supabase.from("inv_transfers" as never).select(TRANSFER_COLUMNS).order("created_at", { ascending: false }).limit(300),
        supabase.from("inv_transfers" as never).select(TRANSFER_COLUMNS).in("status", [...ON_THE_WAY]).order("created_at", { ascending: false }),
      ]);
      if (recent.error) throw recent.error;
      if (way.error) throw way.error;
      const list = (recent.data as unknown as Transfer[]) ?? [];
      const seen = new Set(list.map((t) => t.id));
      return [...list, ...((way.data as unknown as Transfer[]) ?? []).filter((t) => !seen.has(t.id))];
    },
  });

  // Only the place a parcel is sent to may receive it (the server refuses anyone else).
  const myPlacesQ = useQuery({ queryKey: ["inv", "my-places", "transfers"], enabled: hasSession, queryFn: () => placesICanActFor("transfers"), staleTime: 5 * 60_000 });
  const canReceive = (t: Transfer) => !myPlacesQ.data || myPlacesQ.data.some((p) => p.location_type === t.destination_type && p.location_id === t.destination_id);

  const counts = useMemo(() => {
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    let way = 0, received = 0, cancelled = 0, receivedMonth = 0, partly = 0;
    for (const t of transfers) {
      if (ON_THE_WAY.has(t.status)) way += 1;
      else if (RECEIVED.has(t.status)) {
        received += 1;
        if (t.received_at && new Date(t.received_at) >= monthStart) receivedMonth += 1;
      } else if (t.status === "cancelled") cancelled += 1;
      if (t.status === "partially_received") partly += 1;
    }
    return { way, received, cancelled, receivedMonth, partly, all: transfers.length };
  }, [transfers]);

  const rows = useMemo(() => transfers.filter((t) => {
    if (tab === "way" && !ON_THE_WAY.has(t.status)) return false;
    if (tab === "received" && !RECEIVED.has(t.status)) return false;
    if (tab === "cancelled" && t.status !== "cancelled") return false;
    if (!deferredQuery.trim()) return true;
    const itemNames = (t.inv_transfer_lines ?? []).map((l) => itemMap.get(l.item_id)?.name ?? "");
    return matchesSearch(deferredQuery, [
      t.transfer_number, places.name(t.source_type, t.source_id), places.name(t.destination_type, t.destination_id),
      t.vehicle_number, t.driver_name, ...itemNames,
    ]);
  }), [transfers, tab, deferredQuery, itemMap, places]);

  const openChallan = (id: string) => void navigate({ search: { id } });
  const closeChallan = () => void navigate({ search: {}, replace: true });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Transfers"
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        primaryAction={{ label: "Send stock", icon: Truck, onClick: () => setSendOpen(true) }}
        kpis={
          <>
            <PageStat label="On the way" value={counts.way.toLocaleString("en-IN")} sub="waiting to be received" />
            <PageStat label="Received this month" value={counts.receivedMonth.toLocaleString("en-IN")} />
            <PageStat label="Partly rejected" value={counts.partly.toLocaleString("en-IN")} sub="some pieces sent back" tone={counts.partly ? "warning" : "default"} />
          </>
        }
      />

      <RegisterCard
        title="Stock sent between places"
        subtitle="HQ store, branches and field officers. Press Receive when a parcel arrives."
        tabs={
          <RegisterTabs
            label="Transfer status"
            value={tab}
            onChange={(v) => setTab(v as typeof tab)}
            items={[
              { value: "way", label: "On the way", count: counts.way },
              { value: "received", label: "Received", count: counts.received },
              { value: "cancelled", label: "Called back", count: counts.cancelled },
              { value: "all", label: "All", count: counts.all },
            ]}
          />
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search number, place, item…" />}
        count={`${rows.length.toLocaleString("en-IN")} transfer${rows.length === 1 ? "" : "s"}`}
      >
        <table className="ios-table w-full text-sm">
          <thead className="text-left text-[12px] text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-5 py-3.5 font-medium">Challan</th>
              <th className="px-5 py-3.5 font-medium">From → To</th>
              <th className="px-5 py-3.5 text-right font-medium">Pieces</th>
              <th className="px-5 py-3.5 font-medium">Status</th>
              <th className="px-5 py-3.5" data-col="actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((t) => {
              const st = statusInfo(t.status);
              const onWay = ON_THE_WAY.has(t.status);
              const from = places.name(t.source_type, t.source_id);
              const to = places.name(t.destination_type, t.destination_id);
              return (
                <tr key={t.id} className="hover:bg-secondary/70">
                  <td className="px-5 py-3" data-label="Challan">
                    <button type="button" data-no-pill className="text-left" onClick={() => openChallan(t.id)}>
                      <RegisterNameCell name={t.transfer_number} avatarText={to} secondary={fmtDate(t.dispatched_at ?? t.created_at)} />
                    </button>
                  </td>
                  <td className="px-5 py-3" data-label="From → To">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{from}</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="font-medium">{to}</span>
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Pieces">{pieces(t.inv_transfer_lines).toLocaleString("en-IN")}</td>
                  <td className="px-5 py-3" data-label="Status">
                    <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", st.cls)}>{st.label}</span>
                  </td>
                  <td className="px-5 py-3 text-right" data-col="actions" data-label="">
                    <div className="inline-flex items-center gap-1">
                      {onWay && canReceive(t) ? (
                        <Button size="sm" className="rounded-full" onClick={() => setReceiving(t)}>
                          <PackageCheck className="h-4 w-4" />Receive
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" className="rounded-full" onClick={() => openChallan(t.id)}>Open</Button>
                      )}
                      <RowActionsMenu
                        label={`More for ${t.transfer_number}`}
                        actions={[
                          { label: "Open challan", icon: FileText, onClick: () => openChallan(t.id) },
                          { label: "Call back", icon: Undo2, destructive: true, hidden: !onWay, onClick: () => setCallingBack(t) },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={5} className="px-5 py-10 text-center text-sm text-muted-foreground" data-label="">
                  {isLoading ? "Loading…" : listError ? errText(listError) : tab === "way" ? "Nothing is on the way right now." : "No transfers here yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </RegisterCard>

      <SendStockDialog open={sendOpen} onOpenChange={setSendOpen} places={places} items={items.data ?? []} onSent={(id) => openChallan(id)} />
      <ReceiveDialog transfer={receiving} onClose={() => setReceiving(null)} itemMap={itemMap} placeName={places.name} />
      <CallBackDialog transfer={callingBack} onClose={() => setCallingBack(null)} />
      <ChallanSheet
        id={search.id ?? null}
        onClose={closeChallan}
        itemMap={itemMap}
        placeName={places.name}
        onReceive={(t) => setReceiving(t)}
        onCallBack={(t) => setCallingBack(t)}
      />
    </div>
  );
}

// ------------------------------------------------------- place picker --
const PLACE_KINDS: { type: HolderType; label: string; icon: typeof WarehouseIcon }[] = [
  { type: "warehouse", label: "HQ store", icon: WarehouseIcon },
  { type: "branch", label: "A branch", icon: Building2 },
  { type: "field_officer", label: "A field officer", icon: User },
];

function PlacePicker({ value, onChange, exclude, places, only }: {
  value: Place | null;
  onChange: (p: Place | null) => void;
  exclude?: Place | null;
  places: ReturnType<typeof usePlaces>;
  /** When given, only these places can be picked (the server's "places I can act for"). */
  only?: MyPlace[];
}) {
  const [kind, setKind] = useState<HolderType | null>(value?.type ?? null);
  const [q, setQ] = useState("");
  useEffect(() => { if (value?.type) setKind(value.type); }, [value?.type]);

  const options = useMemo(() => {
    if (!kind) return [] as { id: string; label: string; sub?: string }[];
    let list: { id: string; label: string; sub?: string }[] = [];
    if (only) {
      list = only.filter((p) => p.location_type === kind)
        .map((p) => ({ id: p.location_id, label: p.label, sub: p.sub ?? undefined }));
    } else if (kind === "warehouse") list = places.warehouses.map((w) => ({ id: w.id, label: w.name, sub: w.is_default ? "Main store" : undefined }));
    else if (kind === "branch") list = places.branches.map((b) => ({ id: b.id, label: b.name, sub: b.code ?? undefined }));
    else if (kind === "field_officer") {
      list = places.officers.filter((o) => (o.status ?? "active") === "active")
        .map((o) => ({ id: o.id, label: o.full_name, sub: o.employee_code ?? undefined }));
    }
    list = list.filter((o) => !(exclude && exclude.type === kind && exclude.id === o.id));
    return q.trim() ? rankBySearch(list, q, (o) => [o.label, o.sub]) : list;
  }, [kind, places, exclude, q, only]);
  const warehouseList = only
    ? only.filter((p) => p.location_type === "warehouse").map((p) => ({ id: p.location_id, name: p.label }))
    : places.warehouses;
  const kinds = only ? PLACE_KINDS.filter((k) => only.some((p) => p.location_type === k.type)) : PLACE_KINDS;

  const pickKind = (t: HolderType) => {
    setKind(t); setQ("");
    if (t === "warehouse") {
      const firstOk = warehouseList.filter((w) => !(exclude?.type === "warehouse" && exclude.id === w.id));
      if (firstOk.length === 1) { onChange({ type: t, id: firstOk[0].id }); return; }
    }
    if (value?.type !== t) onChange(null);
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-3">
        {kinds.map((k) => {
          const on = kind === k.type;
          return (
            <button
              key={k.type}
              type="button"
              data-no-pill
              onClick={() => pickKind(k.type)}
              className={cn(
                "flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-3 text-sm font-medium transition-colors",
                on ? "border-accent bg-accent/10 text-accent" : "border-border bg-card hover:bg-secondary/60",
              )}
            >
              <k.icon className="h-5 w-5" />
              {k.label}
            </button>
          );
        })}
      </div>
      {only && kinds.length === 0 && (
        <p className="text-sm text-muted-foreground">You can't send stock from any place yet. Ask your manager for access.</p>
      )}
      {kind && (kind !== "warehouse" || warehouseList.length > 1) && (
        <div className="space-y-2">
          {(kind !== "warehouse") && (
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === "branch" ? "Search branch…" : "Search name or ID…"} />
          )}
          <div className="max-h-60 overflow-y-auto rounded-xl border border-border">
            {options.map((o) => {
              const on = value?.type === kind && value.id === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  data-no-pill
                  onClick={() => onChange({ type: kind, id: o.id })}
                  className={cn("flex w-full items-center justify-between gap-2 border-b border-border px-3 py-2.5 text-left text-sm last:border-b-0",
                    on ? "bg-accent/10 text-accent" : "hover:bg-secondary/60")}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{o.label}</span>
                    {o.sub && <span className="block truncate text-[12px] text-muted-foreground">{o.sub}</span>}
                  </span>
                  {on && <Check className="h-4 w-4 shrink-0" />}
                </button>
              );
            })}
            {!options.length && <p className="px-3 py-4 text-center text-sm text-muted-foreground">Nothing found.</p>}
          </div>
        </div>
      )}
      {kind === "warehouse" && warehouseList.length === 1 && value?.type === "warehouse" && (
        <p className="text-sm text-muted-foreground">{warehouseList[0].name}</p>
      )}
    </div>
  );
}

// -------------------------------------------------------- send stock --
type SendLine = { item_id: string; size_value: string; qty: number };

function SendStockDialog({ open, onOpenChange, places, items, onSent }: {
  open: boolean; onOpenChange: (o: boolean) => void;
  places: ReturnType<typeof usePlaces>; items: ItemRow[]; onSent: (id: string) => void;
}) {
  const qc = useQueryClient();
  const canCost = useCanViewCosts();
  const scope = useUserBranchScope();
  const role = useCurrentUserRole();
  const [step, setStep] = useState(1);
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [lines, setLines] = useState<SendLine[]>([]);
  const [pickItem, setPickItem] = useState("");
  const [pickSize, setPickSize] = useState("");
  const [pickQty, setPickQty] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [driver, setDriver] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [note, setNote] = useState("");
  const [cost, setCost] = useState("");
  const [requestKey, setRequestKey] = useState(newRequestKey);
  const { data: myPlaces } = useQuery({
    queryKey: ["inv", "my-places", "transfers"],
    enabled: open,
    staleTime: 5 * 60_000,
    queryFn: () => placesICanActFor("transfers"),
  });

  // Reset each time the dialog opens; start from the person's own place when known.
  useEffect(() => {
    if (!open) return;
    setStep(1); setTo(null); setLines([]); setPickItem(""); setPickSize(""); setPickQty("");
    setVehicle(""); setDriver(""); setDriverPhone(""); setNote(""); setCost("");
    setRequestKey(newRequestKey());
    if (role.isFieldOfficer && role.candidateId) setFrom({ type: "field_officer", id: role.candidateId });
    else if (scope.isScoped && scope.branchId) setFrom({ type: "branch", id: scope.branchId });
    else if (places.warehouses.length === 1) setFrom({ type: "warehouse", id: places.warehouses[0].id });
    else setFrom(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Keep "From" inside the places the server allows; with only one, pick it.
  useEffect(() => {
    if (!open || !myPlaces) return;
    const ok = (p: Place | null) => !!p && myPlaces.some((m) => m.location_type === p.type && m.location_id === p.id);
    if (from && ok(from)) return;
    setFrom(myPlaces.length === 1 ? { type: myPlaces[0].location_type, id: myPlaces[0].location_id } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, myPlaces]);

  const { data: stock = [], isFetching: stockLoading } = useQuery({
    queryKey: ["inv", "place-stock", from?.type, from?.id],
    enabled: open && !!from,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_stock_balances" as never).select("item_id,size_value,qty")
        .eq("location_type", from!.type).eq("location_id", from!.id).gt("qty", 0);
      if (error) throw error;
      return ((data as unknown as { item_id: string; size_value: string | null; qty: number }[]) ?? [])
        .map((r) => ({ item_id: r.item_id, size_value: r.size_value ?? "", qty: Number(r.qty) || 0 }));
    },
  });
  const { data: hint } = useQuery({
    queryKey: ["inv", "branch-requirement", to?.id],
    enabled: open && to?.type === "branch",
    queryFn: () => branchRequirement(to!.id),
  });

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const has = (itemId: string, size: string) => stock.find((s) => s.item_id === itemId && s.size_value === size)?.qty ?? 0;
  const already = (itemId: string, size: string) => lines.filter((l) => l.item_id === itemId && l.size_value === size).reduce((s, l) => s + l.qty, 0);
  const stockItems = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of stock) m.set(s.item_id, (m.get(s.item_id) ?? 0) + s.qty);
    return Array.from(m.entries()).map(([id, qty]) => ({ id, qty, name: productName(itemMap.get(id)?.name ?? "Item", itemMap.get(id)?.colour) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [stock, itemMap]);
  const sizesForPick = stock.filter((s) => s.item_id === pickItem);
  const pickLeft = pickItem ? has(pickItem, pickSize) - already(pickItem, pickSize) : 0;

  // Changing From clears items (they were counted against the old place).
  useEffect(() => { setLines([]); setPickItem(""); setPickSize(""); setPickQty(""); }, [from?.type, from?.id]);
  useEffect(() => {
    if (sizesForPick.length === 1) setPickSize(sizesForPick[0].size_value);
    else setPickSize("");
    setPickQty("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickItem]);

  const addLine = () => {
    const qty = Math.floor(Number(pickQty) || 0);
    if (!pickItem) { toast.error("Choose a product"); return; }
    if (sizesForPick.length > 1 && !pickSize && !sizesForPick.some((s) => s.size_value === "")) { toast.error("Choose a size"); return; }
    if (qty <= 0) { toast.error("Type how many"); return; }
    if (qty > pickLeft) { toast.error(`Only ${pickLeft} left to send`); return; }
    setLines((ls) => {
      const i = ls.findIndex((l) => l.item_id === pickItem && l.size_value === pickSize);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + qty } : l));
      return [...ls, { item_id: pickItem, size_value: pickSize, qty }];
    });
    setPickItem(""); setPickSize(""); setPickQty("");
  };
  const bump = (idx: number, d: number) => setLines((ls) => ls.map((l, j) => {
    if (j !== idx) return l;
    const max = has(l.item_id, l.size_value);
    return { ...l, qty: Math.max(1, Math.min(max, l.qty + d)) };
  }));

  const totalPieces = lines.reduce((s, l) => s + l.qty, 0);
  const send = useMutation({
    mutationFn: () => sendTransfer({
      request_key: requestKey,
      source_type: from!.type, source_id: from!.id,
      destination_type: to!.type, destination_id: to!.id,
      lines: lines.map((l) => ({ item_id: l.item_id, size_value: l.size_value, qty: l.qty })),
      vehicle_number: vehicle.trim(), driver_name: driver.trim(), driver_phone: driverPhone.trim(), notes: note.trim(),
      transport_cost: canCost && Number(cost) > 0 ? Number(cost) : null,
    }),
    onSuccess: (id) => {
      toast.success(`Sent · ${totalPieces} pieces are on the way`);
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onOpenChange(false);
      if (id) onSent(id);
    },
    onError: (e) => toast.error(errText(e)),
  });

  const sameAsFrom = !!(from && to && from.type === to.type && from.id === to.id);
  const canNext = step === 1 ? !!from : step === 2 ? !!to && !sameAsFrom : step === 3 ? lines.length > 0 : true;
  const stepTitles = ["Send from", "Send to", "What to send", "Check and send"];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!send.isPending) onOpenChange(o); }}>
      <DialogContent className="flex max-h-[94dvh] w-[calc(100vw-1rem)] max-w-lg flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 pb-3 pt-5">
          <DialogTitle>Send stock</DialogTitle>
          <DialogDescription>Step {step} of 4 · {stepTitles[step - 1]}</DialogDescription>
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((n) => <span key={n} className={cn("h-1.5 rounded-full", n <= step ? "bg-accent" : "bg-secondary")} />)}
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {step === 1 && (
            <>
              <p className="text-sm text-muted-foreground">Where is the stock now?</p>
              <PlacePicker value={from} onChange={(p) => { setFrom(p); if (p && to && p.type === to.type && p.id === to.id) setTo(null); }} places={places} only={myPlaces} />
            </>
          )}

          {step === 2 && (
            <>
              <p className="text-sm text-muted-foreground">Where should it go? (Sending back up to a branch or HQ is fine too.)</p>
              <PlacePicker value={to} onChange={setTo} exclude={from} places={places} />
              {to?.type === "branch" && hint && (
                <div className="rounded-xl bg-[rgb(var(--tint-sky))] px-3 py-2.5 text-sm">
                  This branch has <b>{hint.active_guards}</b> guards, <b>{hint.field_officers}</b> field officers, holds <b>{hint.stock_pieces}</b> pieces.
                </div>
              )}
            </>
          )}

          {step === 3 && (
            <>
              <div className="rounded-xl bg-secondary/60 px-3 py-2 text-sm">
                <span className="font-medium">{from ? places.name(from.type, from.id) : ""}</span>
                <ArrowRight className="mx-1.5 inline h-3.5 w-3.5" />
                <span className="font-medium">{to ? places.name(to.type, to.id) : ""}</span>
              </div>
              {stockLoading && !stock.length ? (
                <p className="text-sm text-muted-foreground">Checking stock…</p>
              ) : !stockItems.length ? (
                <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                  {from ? places.name(from.type, from.id) : "This place"} has no stock to send.
                </p>
              ) : (
                <div className="space-y-2 rounded-xl border border-border p-3">
                  <div className="grid gap-1.5">
                    <Label>Product</Label>
                    <Select value={pickItem} onValueChange={setPickItem}>
                      <SelectTrigger><SelectValue placeholder="Choose a product" /></SelectTrigger>
                      <SelectContent>
                        {stockItems.map((s) => <SelectItem key={s.id} value={s.id}>{s.name} — {s.qty} here</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  {pickItem && sizesForPick.some((s) => s.size_value !== "") && (
                    <div className="grid gap-1.5">
                      <Label>Size</Label>
                      <div className="flex flex-wrap gap-1.5">
                        {sizesForPick.map((s) => {
                          const left = s.qty - already(pickItem, s.size_value);
                          return (
                            <button
                              key={s.size_value || "-"}
                              type="button"
                              data-no-pill
                              disabled={left <= 0}
                              onClick={() => setPickSize(s.size_value)}
                              className={cn("rounded-full border px-3 py-1.5 text-sm disabled:opacity-40",
                                pickSize === s.size_value ? "border-accent bg-accent/10 text-accent" : "border-border")}
                            >
                              {s.size_value || "No size"} <span className="text-muted-foreground">({left})</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {pickItem && (pickSize !== "" || !sizesForPick.some((s) => s.size_value !== "")) && (
                    <div className="grid gap-1.5">
                      <Label>How many? <span className="font-normal text-muted-foreground">({pickLeft} available)</span></Label>
                      <div className="flex gap-2">
                        <Input type="number" inputMode="numeric" min={1} max={pickLeft} value={pickQty}
                          onChange={(e) => {
                            const v = Math.floor(Number(e.target.value) || 0);
                            setPickQty(e.target.value === "" ? "" : String(Math.min(Math.max(0, v), Math.max(0, pickLeft))));
                          }}
                          onKeyDown={(e) => { if (e.key === "Enter") addLine(); }} />
                        <Button type="button" onClick={addLine} disabled={pickLeft <= 0}><Plus className="h-4 w-4" />Add</Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {lines.length > 0 && (
                <div className="divide-y divide-border rounded-xl border border-border">
                  {lines.map((l, idx) => (
                    <div key={`${l.item_id}|${l.size_value}`} className="flex items-center gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{productName(itemMap.get(l.item_id)?.name ?? "Item", itemMap.get(l.item_id)?.colour)}</div>
                        <div className="text-[12px] text-muted-foreground">{l.size_value ? `Size ${l.size_value} · ` : ""}{has(l.item_id, l.size_value)} here</div>
                      </div>
                      <Button type="button" size="icon" variant="outline" className="h-8 w-8 rounded-full" data-icon-only aria-label="One less" onClick={() => bump(idx, -1)}><Minus className="h-3.5 w-3.5" /></Button>
                      <span className="w-8 text-center tabular-nums">{l.qty}</span>
                      <Button type="button" size="icon" variant="outline" className="h-8 w-8 rounded-full" data-icon-only aria-label="One more" disabled={l.qty >= has(l.item_id, l.size_value)} onClick={() => bump(idx, 1)}><Plus className="h-3.5 w-3.5" /></Button>
                      <Button type="button" size="icon" variant="ghost" className="h-8 w-8 rounded-full" data-icon-only aria-label="Remove" onClick={() => setLines((ls) => ls.filter((_, j) => j !== idx))}><X className="h-4 w-4" /></Button>
                    </div>
                  ))}
                  <div className="flex justify-between px-3 py-2 text-sm font-medium"><span>Total</span><span className="tabular-nums">{totalPieces} pieces</span></div>
                </div>
              )}
            </>
          )}

          {step === 4 && (
            <>
              <div className="space-y-1 rounded-xl bg-secondary/60 px-3 py-3 text-sm">
                <div><span className="text-muted-foreground">From </span><b>{from ? places.name(from.type, from.id) : ""}</b></div>
                <div><span className="text-muted-foreground">To </span><b>{to ? places.name(to.type, to.id) : ""}</b></div>
                <div><span className="text-muted-foreground">Items </span><b>{totalPieces} pieces</b> ({lines.length} kind{lines.length === 1 ? "" : "s"})</div>
              </div>
              <p className="text-sm text-muted-foreground">Optional — fill if it goes by vehicle.</p>
              <div className="grid gap-3 min-[420px]:grid-cols-2">
                <div className="grid gap-1.5"><Label>Vehicle number</Label><Input value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} placeholder="MH12AB1234" /></div>
                <div className="grid gap-1.5"><Label>Driver name</Label><Input value={driver} onChange={(e) => setDriver(e.target.value)} /></div>
                <div className="grid gap-1.5"><Label>Driver phone</Label><Input inputMode="tel" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} /></div>
                {canCost && (
                  <div className="grid gap-1.5"><Label>Transport cost ₹</Label><Input type="number" inputMode="decimal" min={0} value={cost} onChange={(e) => setCost(e.target.value)} /></div>
                )}
              </div>
              <div className="grid gap-1.5"><Label>Note</Label><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
            </>
          )}
        </div>

        <DialogFooter className="flex-row justify-between gap-2 border-t border-border px-5 py-3 sm:justify-between">
          {step === 1 ? (
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          ) : (
            <Button type="button" variant="outline" disabled={send.isPending} onClick={() => setStep((s) => s - 1)}><ChevronLeft className="h-4 w-4" />Back</Button>
          )}
          {step < 4 ? (
            <Button type="button" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>Next<ArrowRight className="h-4 w-4" /></Button>
          ) : (
            <Button type="button" disabled={send.isPending || !from || !to || !lines.length} onClick={() => send.mutate()}>
              <Truck className="h-4 w-4" />{send.isPending ? "Sending…" : `Send ${totalPieces} pieces`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ----------------------------------------------------------- receive --
type RecvRow = { line_id: string; sent: number; accepted: number; reason: string };

function rejectNote(reason: string): string {
  const t = transferRejectTarget(reason);
  if (t === "written_off") return "Written off as lost";
  if (t === "sender_damaged") return "Goes to sender's damaged stock";
  return "Goes back to sender";
}

function ReceiveDialog({ transfer, onClose, itemMap, placeName }: {
  transfer: Transfer | null; onClose: () => void;
  itemMap: Map<string, ItemRow>; placeName: (type: string, id: string) => string;
}) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<RecvRow[]>([]);
  const [notes, setNotes] = useState("");
  const lines = useMemo(() => [...(transfer?.inv_transfer_lines ?? [])].sort((a, b) => a.sort_order - b.sort_order), [transfer]);
  useEffect(() => {
    setRows(lines.map((l) => ({ line_id: l.id, sent: Number(l.dispatched_qty) || 0, accepted: Number(l.dispatched_qty) || 0, reason: "" })));
    setNotes("");
  }, [lines]);

  const setAccepted = (i: number, v: number) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, accepted: Math.max(0, Math.min(r.sent, Math.floor(v || 0))) } : r)));
  const missingReason = rows.some((r) => r.sent - r.accepted > 0 && !r.reason);
  const totalRejected = rows.reduce((s, r) => s + (r.sent - r.accepted), 0);

  const receive = useMutation({
    mutationFn: () => receiveTransfer(transfer!.id, rows.map((r) => ({
      line_id: r.line_id, accepted_qty: r.accepted, rejected_qty: r.sent - r.accepted,
      reject_reason: r.sent - r.accepted > 0 ? r.reason : undefined,
    })), notes.trim()),
    onSuccess: () => {
      toast.success(totalRejected ? `Received · ${totalRejected} rejected` : "Received — added to your stock");
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });

  return (
    <Dialog open={!!transfer} onOpenChange={(o) => { if (!o && !receive.isPending) onClose(); }}>
      <DialogContent className="flex max-h-[94dvh] w-[calc(100vw-1rem)] max-w-lg flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 pb-3 pt-5">
          <DialogTitle>Receive {transfer?.transfer_number}</DialogTitle>
          <DialogDescription>
            From {transfer ? placeName(transfer.source_type, transfer.source_id) : ""}. Count what arrived. If something is wrong, lower "Good" and pick a reason.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {lines.map((l, i) => {
            const r = rows[i];
            if (!r) return null;
            const rejected = r.sent - r.accepted;
            const it = itemMap.get(l.item_id);
            return (
              <div key={l.id} className="space-y-2 rounded-xl border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{productName(it?.name ?? "Item", it?.colour)}</div>
                    {l.size_value && <div className="text-[12px] text-muted-foreground">Size {l.size_value}</div>}
                  </div>
                  <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[12px] tabular-nums">Sent {r.sent}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <Label className="text-[12px]">Good (accept)</Label>
                    <Input type="number" inputMode="numeric" min={0} max={r.sent} value={r.accepted} onChange={(e) => setAccepted(i, Number(e.target.value))} />
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-[12px]">Rejected</Label>
                    <Input type="number" inputMode="numeric" min={0} max={r.sent} value={rejected} onChange={(e) => setAccepted(i, r.sent - (Number(e.target.value) || 0))} />
                  </div>
                </div>
                {rejected > 0 && (
                  <div className="grid gap-1">
                    <Label className="text-[12px]">Why rejected?</Label>
                    <Select value={r.reason} onValueChange={(v) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, reason: v } : x)))}>
                      <SelectTrigger className={cn(!r.reason && "border-destructive")}><SelectValue placeholder="Choose a reason" /></SelectTrigger>
                      <SelectContent>{TRANSFER_REJECT_REASONS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                    </Select>
                    {r.reason && <p className="text-[12px] text-muted-foreground">{rejected} piece{rejected === 1 ? "" : "s"}: {rejectNote(r.reason).toLowerCase()}.</p>}
                  </div>
                )}
              </div>
            );
          })}
          <div className="grid gap-1.5"><Label>Note (optional)</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
        <DialogFooter className="flex-row justify-end gap-2 border-t border-border px-5 py-3">
          <Button type="button" variant="ghost" disabled={receive.isPending} onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={receive.isPending || missingReason || !rows.length} onClick={() => receive.mutate()}>
            <PackageCheck className="h-4 w-4" />{receive.isPending ? "Saving…" : "Receive"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// --------------------------------------------------------- call back --
function CallBackDialog({ transfer, onClose }: { transfer: Transfer | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  useEffect(() => { setReason(""); }, [transfer?.id]);
  const cancel = useMutation({
    mutationFn: () => cancelTransfer(transfer!.id, reason.trim()),
    onSuccess: () => {
      toast.success("Called back — the stock is back with the sender");
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Dialog open={!!transfer} onOpenChange={(o) => { if (!o && !cancel.isPending) onClose(); }}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>Call back {transfer?.transfer_number}?</DialogTitle>
          <DialogDescription>The pieces go back into the sender's stock. Only the sender can do this, and only while it is still on the way.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label>Why?</Label>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Sent to the wrong branch" />
        </div>
        <DialogFooter className="flex-row justify-end gap-2">
          <Button type="button" variant="ghost" disabled={cancel.isPending} onClick={onClose}>Keep it</Button>
          <Button type="button" variant="destructive" disabled={cancel.isPending || reason.trim().length < 3} onClick={() => cancel.mutate()}>
            {cancel.isPending ? "Calling back…" : "Call back"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------ challan --
async function userName(uid: string | null): Promise<string> {
  if (!uid) return "";
  const { data } = await supabase.rpc("get_user_display_name" as never, { _user_id: uid } as never);
  return ((data as unknown) as Array<{ full_name: string }> | null)?.[0]?.full_name ?? "";
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function ChallanSheet({ id, onClose, itemMap, placeName, onReceive, onCallBack }: {
  id: string | null; onClose: () => void;
  itemMap: Map<string, ItemRow>; placeName: (type: string, id: string) => string;
  onReceive: (t: Transfer) => void; onCallBack: (t: Transfer) => void;
}) {
  const hasSession = useHasSupabaseSession();
  const { data: t, isLoading, error } = useQuery({
    queryKey: ["inv", "transfers", "one", id],
    enabled: hasSession && !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_transfers" as never).select(TRANSFER_COLUMNS).eq("id", id!).maybeSingle();
      if (error) throw error;
      return (data as unknown as Transfer | null) ?? null;
    },
  });
  const { data: people } = useQuery({
    queryKey: ["inv", "transfers", "people", t?.dispatched_by, t?.received_by],
    enabled: !!t,
    staleTime: 10 * 60_000,
    queryFn: async () => ({ sender: await userName(t!.dispatched_by), receiver: await userName(t!.received_by) }),
  });

  const lines = useMemo(() => [...(t?.inv_transfer_lines ?? [])].sort((a, b) => a.sort_order - b.sort_order), [t]);
  const done = !!t && RECEIVED.has(t.status);
  const itemLabel = (l: TransferLine) => productName(itemMap.get(l.item_id)?.name ?? "Item", itemMap.get(l.item_id)?.colour);

  const print = () => {
    if (!t) return;
    const rowsHtml = lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(itemLabel(l))}</td><td>${esc(l.size_value || "—")}</td><td class="n">${l.dispatched_qty}</td>${done ? `<td class="n">${l.received_qty}</td><td class="n">${l.rejected_qty}</td><td>${esc(l.reject_reason || "")}</td>` : ""}</tr>`).join("");
    void printDocument(`Challan ${t.transfer_number}`, () => `<!doctype html><html><head><title>${esc(t.transfer_number)}</title><style>
      body{font-family:system-ui,Arial,sans-serif;color:#111;margin:32px;font-size:13px}
      h1{font-size:20px;margin:0 0 4px} .muted{color:#555} table{width:100%;border-collapse:collapse;margin-top:16px}
      th,td{border:1px solid #999;padding:6px 8px;text-align:left} th{background:#eee} .n{text-align:right}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;margin-top:16px} .sig{margin-top:56px;display:flex;justify-content:space-between}
      .sig div{border-top:1px solid #333;padding-top:4px;width:40%}
    </style></head><body>
      <h1>Delivery challan · ${esc(t.transfer_number)}</h1>
      <div class="muted">Sent ${esc(fmtDateTime(t.dispatched_at ?? t.created_at))} · ${esc(statusInfo(t.status).label)}</div>
      <div class="grid">
        <div><b>From:</b> ${esc(placeName(t.source_type, t.source_id))}</div>
        <div><b>To:</b> ${esc(placeName(t.destination_type, t.destination_id))}</div>
        <div><b>Vehicle:</b> ${esc(t.vehicle_number || "—")}</div>
        <div><b>Driver:</b> ${esc([t.driver_name, t.driver_phone].filter(Boolean).join(" · ") || "—")}</div>
        <div><b>Sent by:</b> ${esc(people?.sender || "—")}</div>
        <div><b>Received by:</b> ${esc(people?.receiver || "—")}${t.received_at ? ` · ${esc(fmtDateTime(t.received_at))}` : ""}</div>
      </div>
      <table><thead><tr><th>#</th><th>Item</th><th>Size</th><th class="n">Sent</th>${done ? "<th class=\"n\">Accepted</th><th class=\"n\">Rejected</th><th>Reason</th>" : ""}</tr></thead>
      <tbody>${rowsHtml}</tbody></table>
      ${t.notes ? `<p><b>Note:</b> ${esc(t.notes)}</p>` : ""}
      <div class="sig"><div>Sender signature</div><div>Receiver signature</div></div>
    </body></html>`);
  };

  const st = t ? statusInfo(t.status) : null;
  return (
    <Sheet open={!!id} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader className="pr-10">
          <SheetTitle>{t ? `Challan ${t.transfer_number}` : "Challan"}</SheetTitle>
          <SheetDescription>{t ? `Sent ${fmtDateTime(t.dispatched_at ?? t.created_at)}` : isLoading ? "Loading…" : ""}</SheetDescription>
        </SheetHeader>
        {!t ? (
          <p className="mt-6 text-sm text-muted-foreground">
            {isLoading ? "Loading…" : error ? errText(error) : "This transfer was not found, or you cannot see it."}
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {st && <span className={cn("rounded-full px-2.5 py-1 text-[12px] font-medium", st.cls)}>{st.label}</span>}
              <span className="text-sm text-muted-foreground tabular-nums">{pieces(lines)} pieces</span>
            </div>
            <div className="grid grid-cols-1 gap-3 rounded-xl bg-secondary/60 p-3 text-sm min-[420px]:grid-cols-2">
              <Field label="From" value={placeName(t.source_type, t.source_id)} />
              <Field label="To" value={placeName(t.destination_type, t.destination_id)} />
              <Field label="Vehicle" value={t.vehicle_number || "—"} />
              <Field label="Driver" value={[t.driver_name, t.driver_phone].filter(Boolean).join(" · ") || "—"} />
              <Field label="Sent by" value={`${people?.sender || "—"} · ${fmtDateTime(t.dispatched_at)}`} />
              <Field label="Received by" value={t.received_at ? `${people?.receiver || "—"} · ${fmtDateTime(t.received_at)}` : "Not yet"} />
              {t.status === "cancelled" && <Field label="Called back" value={`${fmtDateTime(t.cancelled_at)} · ${t.cancel_reason || "—"}`} />}
            </div>

            <div className="divide-y divide-border rounded-xl border border-border">
              {lines.map((l) => (
                <div key={l.id} className="px-3 py-2.5 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{itemLabel(l)}</div>
                      {l.size_value && <div className="text-[12px] text-muted-foreground">Size {l.size_value}</div>}
                    </div>
                    <span className="shrink-0 tabular-nums">Sent {l.dispatched_qty}</span>
                  </div>
                  {done && (
                    <div className="mt-1 flex flex-wrap gap-x-3 text-[12px]">
                      <span className="text-emerald-700 dark:text-emerald-300">Accepted {l.received_qty}</span>
                      {Number(l.rejected_qty) > 0 && (
                        <span className="text-rose-700 dark:text-rose-300">Rejected {l.rejected_qty}{l.reject_reason ? ` · ${l.reject_reason} (${rejectNote(l.reject_reason).toLowerCase()})` : ""}</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {t.notes && <p className="text-sm"><span className="text-muted-foreground">Note: </span>{t.notes}</p>}
            {t.receive_notes && <p className="text-sm"><span className="text-muted-foreground">Receiver's note: </span>{t.receive_notes}</p>}

            <div className="flex flex-wrap gap-2">
              {ON_THE_WAY.has(t.status) && (
                <Button className="rounded-full" onClick={() => onReceive(t)}><PackageCheck className="h-4 w-4" />Receive</Button>
              )}
              <Button variant="outline" className="rounded-full" onClick={print}><Printer className="h-4 w-4" />Print</Button>
              {ON_THE_WAY.has(t.status) && (
                <Button variant="ghost" className="rounded-full text-destructive" onClick={() => onCallBack(t)}><Undo2 className="h-4 w-4" />Call back</Button>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-muted-foreground">{label}</div>
      <div className="break-words font-medium">{value}</div>
    </div>
  );
}
