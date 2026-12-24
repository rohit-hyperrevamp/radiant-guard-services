// Field officer's Uniform Manager: everything on one simple screen, in the
// order he works — receive stock, give to guards, answer guard requests, see
// his stock, send stock back, ask for more. All stock changes go through the
// RPCs in inventory-api (atomic, idempotent, permission-checked server-side).

import { useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Inbox, Loader2, Package, Plus, Send, Truck, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { useUserBranchScope } from "@/lib/use-user-branch-scope";
import {
  REQUEST_REASONS,
  TRANSFER_REJECT_REASONS,
  closeRequest,
  forwardRequest,
  listRequests,
  newRequestKey,
  productName,
  receiveTransfer,
  requestSuggestion,
  sendTransfer,
  transferRejectTarget,
  type HolderType,
  type QtyLine,
  type RequestRow,
} from "@/lib/inventory-api";
import {
  AskForStockDialog,
  GuardHandoverPanel,
  QtyStepper,
  shortDate,
  useHolderStock,
  useInvItems,
  type InvItem,
  type StockRow,
} from "@/components/inventory/GuardHandoverPanel";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { confirmAction } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type TransferLine = { id: string; item_id: string; size_value: string; dispatched_qty: number; sort_order: number };
type IncomingTransfer = {
  id: string;
  transfer_number: string;
  source_type: string;
  source_id: string;
  transfer_date: string | null;
  dispatched_at: string | null;
  vehicle_number: string | null;
  driver_name: string | null;
  notes: string | null;
  inv_transfer_lines: TransferLine[] | null;
};

const itemLabel = (m: Map<string, InvItem>, itemId: string, size: string) => {
  const it = m.get(itemId);
  return `${it ? productName(it.name, it.colour) : "Item"}${size ? ` · ${size}` : ""}`;
};

export function FieldOfficerInventoryDashboard() {
  const qc = useQueryClient();
  const hasSession = useHasSupabaseSession();
  const role = useCurrentUserRole();
  const scope = useUserBranchScope();
  const me = role.candidateId;
  const items = useInvItems();
  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const giveRef = useRef<HTMLDivElement>(null);

  // Places (names for "from", and where he can send stock back).
  const { data: warehouses = [] } = useQuery({
    queryKey: ["inv", "warehouses-enabled"],
    enabled: hasSession,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_warehouses" as never).select("id,name").eq("enabled", true).order("name");
      if (error) throw error;
      return (data as unknown as { id: string; name: string }[]) ?? [];
    },
  });
  const { data: branches = [] } = useQuery({
    queryKey: ["branches-list"],
    enabled: hasSession,
    queryFn: async () => {
      const { data, error } = await supabase.from("branches" as never).select("id,name").order("name");
      if (error) throw error;
      return (data as unknown as { id: string; name: string }[]) ?? [];
    },
  });
  const placeName = (type: string, id: string) =>
    type === "warehouse"
      ? warehouses.find((w) => w.id === id)?.name ?? "HQ store"
      : type === "branch"
        ? branches.find((b) => b.id === id)?.name ?? "Branch"
        : "Field officer";

  // (a) stock coming to me
  const incoming = useQuery({
    queryKey: ["inv", "fo-incoming", me],
    enabled: hasSession && !!me,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inv_transfers" as never)
        .select(
          "id,transfer_number,source_type,source_id,transfer_date,dispatched_at,vehicle_number,driver_name,notes,inv_transfer_lines(id,item_id,size_value,dispatched_qty,sort_order)",
        )
        .eq("destination_type", "field_officer")
        .eq("destination_id", me!)
        .eq("status", "in_transit")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data as unknown as IncomingTransfer[]) ?? [];
    },
  });

  // (c) requests from my guards
  const inbox = useQuery({
    queryKey: ["inv", "requests", "inbox"],
    enabled: hasSession && !!me,
    refetchInterval: 60_000,
    queryFn: () => listRequests("inbox"),
  });

  // (d) my stock + my damaged shelf
  const myStock = useHolderStock("field_officer", me);
  const myDamaged = useHolderStock("defective", me);

  // (b) the give panel, relaunched by "Give now"
  const [launch, setLaunch] = useState<{ n: number; guardId?: string; requestId?: string; prefill?: QtyLine[] }>({ n: 0 });

  const [receiving, setReceiving] = useState<IncomingTransfer | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [sayNo, setSayNo] = useState<RequestRow | null>(null);

  const forward = useMutation({
    mutationFn: (id: string) => forwardRequest(id),
    onSuccess: () => {
      toast.success("Sent up");
      void qc.invalidateQueries({ queryKey: ["inv"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (role.isLoading) return <div className="min-h-[40vh] animate-pulse rounded-2xl bg-muted" />;
  if (!me) {
    return (
      <div className="space-y-4">
        <PageHeader title="Uniform Manager" crumbs={[{ label: "Uniform Manager" }]} />
        <div className="rounded-[var(--r-card)] bg-card p-6 text-sm text-muted-foreground">Your employee profile was not found.</div>
      </div>
    );
  }

  const stockPieces = (myStock.data ?? []).reduce((t, r) => t + r.qty, 0);
  const requests = inbox.data ?? [];
  const giveNow = (r: RequestRow) => {
    setLaunch((l) => ({
      n: l.n + 1,
      guardId: r.requester_id,
      requestId: r.id,
      prefill: r.lines.map((x) => ({ item_id: x.item_id, size_value: x.size_value, qty: Number(x.qty) })),
    }));
    giveRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Uniform Manager"
        crumbs={[{ label: "Uniform Manager" }]}
        primaryAction={{
          label: "Give to a guard",
          icon: Package,
          onClick: () => giveRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
        }}
        kpis={
          <>
            <PageStat label="My stock" value={stockPieces.toLocaleString("en-IN")} sub="pieces with me" />
            <PageStat label="Coming to me" value={(incoming.data?.length ?? 0).toLocaleString("en-IN")} />
            <PageStat label="Guard requests" value={requests.length.toLocaleString("en-IN")} />
          </>
        }
      />

      {/* (a) Stock coming to you */}
      {(incoming.data?.length ?? 0) > 0 && (
        <section className="rounded-[var(--r-card)] border-2 border-accent/40 bg-card p-4 sm:p-6">
          <SectionTitle icon={Truck} title="Stock coming to you" hint="Count it when it arrives, then tap Receive." />
          <div className="space-y-3">
            {incoming.data!.map((t) => {
              const lines = [...(t.inv_transfer_lines ?? [])].sort((a, b) => a.sort_order - b.sort_order);
              return (
                <div key={t.id} className="flex flex-col gap-3 rounded-[var(--r-inner)] border border-border p-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-foreground">
                      From {placeName(t.source_type, t.source_id)} · {t.transfer_number}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {lines.map((l) => `${itemLabel(itemMap, l.item_id, l.size_value)} × ${Number(l.dispatched_qty)}`).join(", ")}
                    </div>
                    {(t.vehicle_number || t.driver_name) && (
                      <div className="text-xs text-muted-foreground">
                        {[t.vehicle_number, t.driver_name].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                  <Button className="h-11 rounded-full" onClick={() => setReceiving(t)}>
                    Receive
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* (b) Give to a guard */}
      <div ref={giveRef} className="scroll-mt-24 space-y-2">
        <h2 className="px-1 text-lg font-medium text-foreground">Give to a guard</h2>
        <GuardHandoverPanel
          key={launch.n}
          holder={{ type: "field_officer", id: me, name: "My stock" }}
          initialGuardId={launch.guardId}
          requestId={launch.requestId}
          prefillGive={launch.prefill}
        />
      </div>

      {/* (c) Requests from your guards */}
      <section className="rounded-[var(--r-card)] bg-card p-4 sm:p-6">
        <SectionTitle icon={Inbox} title="Requests from your guards" />
        {inbox.isLoading ? (
          <div className="h-16 animate-pulse rounded-xl bg-muted" />
        ) : inbox.isError ? (
          <p className="text-sm text-destructive">{(inbox.error as Error).message}</p>
        ) : requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests right now.</p>
        ) : (
          <div className="space-y-3">
            {requests.map((r) => {
              const tip = requestSuggestion(r);
              const isGuard = r.requester_type === "guard";
              const reason = REQUEST_REASONS.find((x) => x.value === r.reason)?.label ?? r.reason;
              return (
                <div key={r.id} className="rounded-[var(--r-inner)] border border-border p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="text-[15px] font-medium text-foreground">{r.requester_name}</div>
                    <div className="text-xs text-muted-foreground">
                      {reason} · {shortDate(r.created_at)}
                    </div>
                  </div>
                  <ul className="mt-2 space-y-1 text-sm">
                    {r.lines.map((l, i) => {
                      const enough = Number(l.holder_has) >= Number(l.qty);
                      return (
                        <li key={i} className="flex justify-between gap-2">
                          <span className="min-w-0">
                            {productName(l.item_name, l.colour)}
                            {l.size_value ? ` · ${l.size_value}` : ""} × {Number(l.qty)}
                          </span>
                          <span className={enough ? "text-muted-foreground" : "font-medium text-destructive"}>
                            you have {Number(l.holder_has)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {r.note && <p className="mt-1 text-xs text-muted-foreground">“{r.note}”</p>}
                  <p className="mt-2 text-xs text-muted-foreground">
                    {tip === "give"
                      ? "You have enough — give it now."
                      : tip === "forward"
                        ? "You do not have enough — send it up."
                        : tip === "send"
                          ? "You have enough to send."
                          : "Not enough stock anywhere near — it needs ordering."}
                  </p>
                  {r.can_act && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {isGuard && (
                        <Button
                          size="sm"
                          variant={tip === "give" ? "default" : "outline"}
                          className="h-10 rounded-full px-4"
                          onClick={() => giveNow(r)}
                        >
                          <Package className="h-4 w-4" /> Give now
                        </Button>
                      )}
                      {r.can_forward && (
                        <Button
                          size="sm"
                          variant={tip === "forward" ? "default" : "outline"}
                          className="h-10 rounded-full px-4"
                          disabled={forward.isPending}
                          onClick={async () => {
                            const ok = await confirmAction({
                              title: "Send this request up?",
                              description: "Your branch / HQ store will handle it.",
                              confirmText: "Send up",
                            });
                            if (ok) forward.mutate(r.id);
                          }}
                        >
                          <ArrowUpRight className="h-4 w-4" /> Send up
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" className="h-10 rounded-full px-4" onClick={() => setSayNo(r)}>
                        Say no
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* (d) My stock */}
      <section className="rounded-[var(--r-card)] bg-card p-4 sm:p-6">
        <SectionTitle icon={Package} title="My stock" />
        {myStock.isLoading ? (
          <div className="h-16 animate-pulse rounded-xl bg-muted" />
        ) : myStock.isError ? (
          <p className="text-sm text-destructive">{(myStock.error as Error).message}</p>
        ) : (myStock.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">You have no stock.</p>
        ) : (
          <StockList rows={myStock.data!} itemMap={itemMap} />
        )}
        {(myDamaged.data ?? []).length > 0 && (
          <div className="mt-4">
            <div className="mb-1 text-xs font-medium text-muted-foreground">Damaged pieces with you</div>
            <StockList rows={myDamaged.data!} itemMap={itemMap} />
          </div>
        )}
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Button variant="outline" className="h-12 rounded-full" disabled={stockPieces === 0} onClick={() => setSendOpen(true)}>
            <Undo2 className="h-4 w-4" /> Send back
          </Button>
          <Button className="h-12 rounded-full" onClick={() => setAskOpen(true)}>
            <Plus className="h-4 w-4" /> Ask for stock
          </Button>
        </div>
      </section>

      <Link
        to="/admin/inventory/collections"
        className="flex items-center justify-between gap-3 rounded-[var(--r-card)] bg-card px-4 py-4 text-sm font-medium text-foreground hover:bg-secondary/60 sm:px-6"
      >
        Collect uniform from guards who are leaving
        <ArrowRight className="h-4 w-4 text-accent" />
      </Link>

      <ReceiveDialog transfer={receiving} itemMap={itemMap} onClose={() => setReceiving(null)} />
      <SendBackDialog
        open={sendOpen}
        onOpenChange={setSendOpen}
        me={me}
        stock={myStock.data ?? []}
        itemMap={itemMap}
        destinations={[
          ...(scope.branchId
            ? [{ type: "branch" as const, id: scope.branchId, name: placeName("branch", scope.branchId) + " (my branch)" }]
            : []),
          ...warehouses.map((w) => ({ type: "warehouse" as const, id: w.id, name: w.name })),
        ]}
      />
      <AskForStockDialog open={askOpen} onOpenChange={setAskOpen} title="Ask for stock" />
      <SayNoDialog request={sayNo} onClose={() => setSayNo(null)} />
    </div>
  );
}

function SectionTitle({ icon: Icon, title, hint }: { icon: React.ComponentType<{ className?: string }>; title: string; hint?: string }) {
  return (
    <div className="mb-3">
      <h2 className="flex items-center gap-2 text-lg font-medium text-foreground">
        <Icon className="h-5 w-5 text-accent" /> {title}
      </h2>
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

function StockList({ rows, itemMap }: { rows: StockRow[]; itemMap: Map<string, InvItem> }) {
  const sorted = [...rows].sort((a, b) =>
    itemLabel(itemMap, a.item_id, a.size_value).localeCompare(itemLabel(itemMap, b.item_id, b.size_value)),
  );
  return (
    <ul className="divide-y divide-border">
      {sorted.map((r) => (
        <li key={`${r.item_id}|${r.size_value}`} className="flex items-center justify-between gap-3 py-2.5">
          <span className="min-w-0 truncate text-sm text-foreground">{itemLabel(itemMap, r.item_id, r.size_value)}</span>
          <span className="rounded-full bg-secondary px-3 py-0.5 text-sm font-medium tabular-nums">{r.qty}</span>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------- receive --

type RecvState = Record<string, { bad: number; reason: string }>;

function ReceiveDialog({
  transfer,
  itemMap,
  onClose,
}: {
  transfer: IncomingTransfer | null;
  itemMap: Map<string, InvItem>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [state, setState] = useState<RecvState>({});
  const [forId, setForId] = useState<string | null>(null);
  if (transfer && forId !== transfer.id) {
    setForId(transfer.id);
    setState({});
  }
  const lines = [...(transfer?.inv_transfer_lines ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const problems = lines.map((l) => {
    const s = state[l.id];
    if (!s || !s.bad) return "";
    if (s.bad > Number(l.dispatched_qty)) return `Only ${Number(l.dispatched_qty)} were sent`;
    if (!s.reason) return "Pick what was wrong";
    return "";
  });

  const save = useMutation({
    mutationFn: () =>
      receiveTransfer(
        transfer!.id,
        lines.map((l) => {
          const bad = state[l.id]?.bad ?? 0;
          return {
            line_id: l.id,
            accepted_qty: Number(l.dispatched_qty) - bad,
            rejected_qty: bad,
            reject_reason: bad ? state[l.id]?.reason : undefined,
          };
        }),
      ),
    onSuccess: () => {
      toast.success("Received — added to your stock");
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={!!transfer} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Receive stock</DialogTitle>
          <DialogDescription>
            Everything is taken as OK. If some pieces are bad or missing, type how many and why.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {lines.map((l, i) => {
            const s = state[l.id] ?? { bad: 0, reason: "" };
            const target = s.reason ? transferRejectTarget(s.reason) : null;
            return (
              <div key={l.id} className="space-y-2 rounded-[var(--r-inner)] border border-border p-3">
                <div className="flex justify-between gap-2 text-sm">
                  <span className="min-w-0 font-medium">{itemLabel(itemMap, l.item_id, l.size_value)}</span>
                  <span className="tabular-nums text-muted-foreground">sent {Number(l.dispatched_qty)}</span>
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                  <span className="text-sm text-muted-foreground">Not OK / missing</span>
                  <QtyStepper
                    value={s.bad}
                    max={Number(l.dispatched_qty)}
                    onChange={(n) => setState((x) => ({ ...x, [l.id]: { ...s, bad: n } }))}
                  />
                </div>
                {s.bad > 0 && (
                  <Select value={s.reason || undefined} onValueChange={(v) => setState((x) => ({ ...x, [l.id]: { ...s, reason: v } }))}>
                    <SelectTrigger className="h-11">
                      <SelectValue placeholder="What was wrong?" />
                    </SelectTrigger>
                    <SelectContent>
                      {TRANSFER_REJECT_REASONS.map((r) => (
                        <SelectItem key={r} value={r}>
                          {r}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <div className="text-xs text-muted-foreground">
                  You keep {Number(l.dispatched_qty) - (s.bad || 0)}
                  {s.bad > 0 && target
                    ? ` · ${s.bad} ${target === "written_off" ? "marked lost" : target === "sender_damaged" ? "go back as damaged" : "go back to the sender"}`
                    : ""}
                </div>
                {problems[i] && <div className="text-xs font-medium text-destructive">{problems[i]}</div>}
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button
            size="lg"
            className="w-full rounded-full"
            disabled={save.isPending || problems.some(Boolean)}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Receive
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ----------------------------------------------------------- send back --

function SendBackDialog({
  open,
  onOpenChange,
  me,
  stock,
  itemMap,
  destinations,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  me: string;
  stock: StockRow[];
  itemMap: Map<string, InvItem>;
  destinations: { type: HolderType; id: string; name: string }[];
}) {
  const qc = useQueryClient();
  const [dest, setDest] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const requestKey = useRef(newRequestKey());
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDest("");
      setQty({});
      setNote("");
      requestKey.current = newRequestKey();
    }
  }
  const chosen = destinations.find((d) => `${d.type}:${d.id}` === dest) ?? destinations[0] ?? null;
  const lines = stock
    .map((s) => ({ item_id: s.item_id, size_value: s.size_value, qty: qty[`${s.item_id}|${s.size_value}`] ?? 0 }))
    .filter((l) => l.qty > 0);

  const save = useMutation({
    mutationFn: () =>
      sendTransfer({
        request_key: requestKey.current,
        source_type: "field_officer",
        source_id: me,
        destination_type: chosen!.type,
        destination_id: chosen!.id,
        lines,
        notes: note.trim(),
      }),
    onSuccess: () => {
      toast.success(`Sent to ${chosen?.name ?? "the store"}`);
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send stock back</DialogTitle>
          <DialogDescription>Pick where it goes and how many of each.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-1.5">
            <Label>Send to</Label>
            {destinations.length === 0 ? (
              <p className="text-sm text-destructive">No branch or HQ store found for you.</p>
            ) : (
              <Select value={chosen ? `${chosen.type}:${chosen.id}` : undefined} onValueChange={setDest}>
                <SelectTrigger className="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {destinations.map((d) => (
                    <SelectItem key={`${d.type}:${d.id}`} value={`${d.type}:${d.id}`}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-2">
            {stock.map((s) => {
              const k = `${s.item_id}|${s.size_value}`;
              return (
                <div key={k} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[var(--r-inner)] border border-border px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{itemLabel(itemMap, s.item_id, s.size_value)}</div>
                    <div className="text-xs text-muted-foreground">you have {s.qty}</div>
                  </div>
                  <QtyStepper value={qty[k] ?? 0} max={s.qty} onChange={(n) => setQty((x) => ({ ...x, [k]: n }))} />
                </div>
              );
            })}
          </div>
          <div className="grid gap-1.5">
            <Label>Note (optional)</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. extra stock" className="h-11" />
          </div>
        </div>
        <DialogFooter>
          <Button
            size="lg"
            className="w-full rounded-full"
            disabled={!chosen || lines.length === 0 || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------- say no --

const SAY_NO_REASONS = ["He already has enough", "Not due yet", "Wrong request", "Other"];

function SayNoDialog({ request, onClose }: { request: RequestRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  const [forId, setForId] = useState<string | null>(null);
  if (request && forId !== request.id) {
    setForId(request.id);
    setPick("");
    setNote("");
  }
  const text = pick === "Other" ? note.trim() : [pick, note.trim()].filter(Boolean).join(" — ");
  const save = useMutation({
    mutationFn: () => closeRequest(request!.id, "reject", text),
    onSuccess: () => {
      toast.success("Request closed — he will see why");
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Say no to {request?.requester_name}</DialogTitle>
          <DialogDescription>He will see the reason.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Select value={pick || undefined} onValueChange={setPick}>
            <SelectTrigger className="h-11">
              <SelectValue placeholder="Why?" />
            </SelectTrigger>
            <SelectContent>
              {SAY_NO_REASONS.map((r) => (
                <SelectItem key={r} value={r}>
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={pick === "Other" ? "Write the reason" : "Add a note (optional)"}
            className="h-11"
          />
        </div>
        <DialogFooter>
          <Button
            size="lg"
            variant="destructive"
            className="w-full rounded-full"
            disabled={text.length < 3 || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Say no
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
