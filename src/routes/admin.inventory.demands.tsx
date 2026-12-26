import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { ArrowUp, Ban, Check, HandHelping, Link2, Minus, Plus, ShoppingCart, Truck, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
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
import { useItemSizeOptions } from "@/lib/inv-sizes";
import { cn } from "@/lib/utils";
import {
  REQUEST_EVENT_LABEL,
  REQUEST_REASONS,
  REQUEST_STATUS_LABEL,
  closeRequest,
  createRequest,
  forwardRequest,
  linkRequestPo,
  listRequests,
  newRequestKey,
  productName,
  requestSuggestion,
  sendStockForRequest,
  type RequestRow,
} from "@/lib/inventory-api";
import { errorText } from "@/lib/form-copy";

type RequestsSearch = { id?: string; new?: "1" };

export const Route = createFileRoute("/admin/inventory/demands")({
  validateSearch: (s: Record<string, unknown>): RequestsSearch => ({
    id: typeof s.id === "string" && s.id ? s.id : undefined,
    ...(s.new === "1" || s.new === 1 || s.new === true ? { new: "1" as const } : {}),
  }),
  component: RequestsPage,
});

type Box = "inbox" | "all" | "mine";

const REQUESTER_LABEL: Record<RequestRow["requester_type"], string> = {
  guard: "Guard",
  field_officer: "Field officer",
  branch: "Branch",
};

const STATUS_CLS: Record<RequestRow["status"], string> = {
  open: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  on_the_way: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  fulfilled: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  rejected: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  cancelled: "bg-secondary text-muted-foreground",
};

const errText = (e: unknown) => (errorText(e, "Something went wrong"));
const reasonLabel = (v: string) => REQUEST_REASONS.find((r) => r.value === v)?.label ?? v;
const fmtDateTime = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

function age(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return mins <= 1 ? "just now" : `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

const linesSummary = (r: RequestRow) =>
  (r.lines ?? []).map((l) => `${productName(l.item_name, l.colour)}${l.size_value ? ` ${l.size_value}` : ""} × ${Number(l.qty)}`).join(", ");

/** Who receives "Send stock": the officer/branch who asked, or the team that passed it up. */
function sendTarget(r: RequestRow): { name: string; viaTeam: boolean } | null {
  if (r.requester_type !== "guard") return { name: r.requester_name, viaTeam: false };
  const steps = (r.events ?? []).filter((e) => (e.action === "raised" || e.action === "forwarded") && e.holder_name);
  const firstHere = steps.findIndex((e) => e.holder_name === r.holder_name);
  if (firstHere <= 0) return null;
  return { name: steps[firstHere - 1].holder_name ?? "the team below", viaTeam: true };
}

// --------------------------------------------------------------- page --
function RequestsPage() {
  const hasSession = useHasSupabaseSession();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/inventory/demands" });
  const [tab, setTab] = useSessionState<Box>("admin.inventory.demands:tab", "inbox");
  const [query, setQuery] = useSessionState("admin.inventory.demands:query", "");
  const deferredQuery = useDeferredValue(query);
  const [askOpen, setAskOpen] = useState(false);
  // Dashboard "Ask for stock" lands here with ?new=1: open the request form once.
  useEffect(() => {
    if (search.new !== "1") return;
    setAskOpen(true);
    void navigate({ search: {}, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.new]);

  const inbox = useQuery({ queryKey: ["inv", "requests", "inbox"], enabled: hasSession, queryFn: () => listRequests("inbox", "active") });
  const all = useQuery({ queryKey: ["inv", "requests", "all"], enabled: hasSession, queryFn: () => listRequests("all", "all") });
  const mine = useQuery({ queryKey: ["inv", "requests", "mine"], enabled: hasSession, queryFn: () => listRequests("mine", "all") });
  const lists: Record<Box, RequestRow[]> = { inbox: inbox.data ?? [], all: all.data ?? [], mine: mine.data ?? [] };
  const current = tab === "inbox" ? inbox : tab === "all" ? all : mine;

  const rows = useMemo(() => (lists[tab] ?? []).filter((r) => matchesSearch(deferredQuery, [
    r.request_number, r.requester_name, r.holder_name, REQUEST_STATUS_LABEL[r.status], linesSummary(r),
  ])), [lists, tab, deferredQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  const stats = useMemo(() => {
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const a = all.data ?? [];
    return {
      waiting: (inbox.data ?? []).length,
      open: a.filter((r) => r.status === "open").length,
      onWay: a.filter((r) => r.status === "on_the_way").length,
      doneMonth: a.filter((r) => r.status === "fulfilled" && r.closed_at && new Date(r.closed_at) >= monthStart).length,
    };
  }, [all.data, inbox.data]);

  const selected = useMemo(() => {
    if (!search.id) return null;
    return lists.inbox.find((r) => r.id === search.id) ?? lists.all.find((r) => r.id === search.id)
      ?? lists.mine.find((r) => r.id === search.id) ?? null;
  }, [search.id, lists]); // eslint-disable-line react-hooks/exhaustive-deps
  const mineIds = useMemo(() => new Set((mine.data ?? []).map((r) => r.id)), [mine.data]);
  const stillLoading = inbox.isLoading || all.isLoading || mine.isLoading;

  const openRequest = (id: string) => void navigate({ search: { id } });
  const closeDetail = () => void navigate({ search: {}, replace: true });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Requests"
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        primaryAction={{ label: "Ask for stock", icon: Plus, onClick: () => setAskOpen(true) }}
        kpis={
          <>
            <PageStat label="Waiting with me" value={stats.waiting.toLocaleString("en-IN")} sub="you need to act" tone={stats.waiting ? "warning" : "default"} />
            <PageStat label="Waiting" value={stats.open.toLocaleString("en-IN")} sub="all open requests" />
            <PageStat label="On the way" value={stats.onWay.toLocaleString("en-IN")} />
            <PageStat label="Done this month" value={stats.doneMonth.toLocaleString("en-IN")} tone="success" />
          </>
        }
      />

      <RegisterCard
        title="Uniform requests"
        subtitle="A guard asks his field officer; if they don't have it, it goes up to the branch, then HQ."
        tabs={
          <RegisterTabs
            label="Request lists"
            value={tab}
            onChange={(v) => setTab(v as Box)}
            items={[
              { value: "inbox", label: "Waiting with me", count: inbox.data?.length ?? null },
              { value: "all", label: "All", count: all.data?.length ?? null },
              { value: "mine", label: "Asked by me", count: mine.data?.length ?? null },
            ]}
          />
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search number, name, item…" />}
        count={`${rows.length.toLocaleString("en-IN")} request${rows.length === 1 ? "" : "s"}`}
      >
        <table className="ios-table w-full text-sm">
          <thead className="text-left text-[12px] text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-5 py-3.5 font-medium">Request</th>
              <th className="px-5 py-3.5 font-medium">Who asked</th>
              <th className="px-5 py-3.5 font-medium">What</th>
              <th className="px-5 py-3.5 font-medium">Now with</th>
              <th className="px-5 py-3.5 font-medium">Status</th>
              <th className="px-5 py-3.5" data-col="actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-secondary/70">
                <td className="px-5 py-3" data-label="Request">
                  <button type="button" data-no-pill className="text-left" onClick={() => openRequest(r.id)}>
                    <RegisterNameCell name={r.request_number} avatarText={r.requester_name} secondary={age(r.created_at)} />
                  </button>
                </td>
                <td className="px-5 py-3" data-label="Who asked">
                  <div className="font-medium">{r.requester_name}</div>
                  <div className="text-[12px] text-muted-foreground">{REQUESTER_LABEL[r.requester_type]}</div>
                </td>
                <td className="max-w-[280px] px-5 py-3" data-label="What"><span className="line-clamp-2">{linesSummary(r)}</span></td>
                <td className="px-5 py-3" data-label="Now with">{r.status === "open" ? r.holder_name : "—"}</td>
                <td className="px-5 py-3" data-label="Status">
                  <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_CLS[r.status])}>{REQUEST_STATUS_LABEL[r.status]}</span>
                </td>
                <td className="px-5 py-3 text-right" data-col="actions" data-label="">
                  <Button size="sm" variant={r.status === "open" && r.can_act ? "default" : "outline"} className="rounded-full" onClick={() => openRequest(r.id)}>
                    {r.status === "open" && r.can_act ? "Act" : "Open"}
                  </Button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-sm text-muted-foreground" data-label="">
                  {current.isLoading ? "Loading…" : current.error ? errText(current.error) : tab === "inbox" ? "Nothing is waiting with you." : "No requests here."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </RegisterCard>

      <OlderDemands />

      <AskDialog open={askOpen} onOpenChange={setAskOpen} onCreated={openRequest} />
      <RequestSheet
        id={search.id ?? null}
        request={selected}
        loading={stillLoading}
        isMine={!!selected && mineIds.has(selected.id)}
        onClose={closeDetail}
      />
    </div>
  );
}

// ------------------------------------------------------------- detail --
type ActionKind = "send" | "forward" | "reject" | "cancel" | "link" | null;

function RequestSheet({ id, request: r, loading, isMine, onClose }: {
  id: string | null; request: RequestRow | null; loading: boolean; isMine: boolean; onClose: () => void;
}) {
  const navigate = useNavigate();
  const [action, setAction] = useState<ActionKind>(null);
  useEffect(() => { setAction(null); }, [id]);

  const open = r?.status === "open";
  const act = open && !!r?.can_act;
  const target = r ? sendTarget(r) : null;
  const best = r && act ? requestSuggestion(r) : null;
  // A guard's request passed up by his officer goes back down the same way: send it to them, they hand it over.
  const suggestion = best === "give" && target ? "send" : best;

  const give = () => r && void navigate({ to: "/admin/inventory/issuances", search: { guard: r.requester_id, request: r.id } as never });
  const order = () => r && void navigate({ to: "/admin/inventory/purchase-orders", search: { request: r.id } as never });

  type Act = { key: string; label: string; icon: typeof Truck; run: () => void; show: boolean };
  const actions: Act[] = r ? [
    { key: "give", label: "Give now", icon: HandHelping, run: give, show: act && r.requester_type === "guard" },
    { key: "send", label: "Send stock", icon: Truck, run: () => setAction("send"), show: act && !!target },
    { key: "forward", label: "Send up", icon: ArrowUp, run: () => setAction("forward"), show: act && r.can_forward },
    { key: "order", label: "Order from vendor", icon: ShoppingCart, run: order, show: act && r.holder_type === "warehouse" },
  ] : [];
  const visible = actions.filter((a) => a.show);
  const primary = visible.find((a) => a.key === suggestion) ?? visible[0] ?? null;
  const others = visible.filter((a) => a !== primary);

  return (
    <Sheet open={!!id} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader className="pr-10">
          <SheetTitle>{r ? `Request ${r.request_number}` : "Request"}</SheetTitle>
          <SheetDescription>{r ? `${REQUESTER_LABEL[r.requester_type]} ${r.requester_name} asked ${age(r.created_at)}` : loading ? "Loading…" : ""}</SheetDescription>
        </SheetHeader>
        {!r ? (
          <p className="mt-6 text-sm text-muted-foreground">{loading ? "Loading…" : "This request was not found, or you cannot see it."}</p>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full px-2.5 py-1 text-[12px] font-medium", STATUS_CLS[r.status])}>{REQUEST_STATUS_LABEL[r.status]}</span>
              {r.status === "open" && <span className="text-sm text-muted-foreground">Now with <b className="text-foreground">{r.holder_name}</b></span>}
            </div>
            {(r.reason || r.note) && (
              <div className="rounded-xl bg-secondary/60 px-3 py-2 text-sm">
                {r.reason && <div><span className="text-muted-foreground">Why: </span>{reasonLabel(r.reason)}</div>}
                {r.note && <div className="mt-0.5">{r.note}</div>}
              </div>
            )}
            {r.po_number && <p className="text-sm"><span className="text-muted-foreground">Ordered on </span><b>{r.po_number}</b></p>}
            {r.closed_note && <p className="text-sm"><span className="text-muted-foreground">Note: </span>{r.closed_note}</p>}

            <div className="divide-y divide-border rounded-xl border border-border">
              {r.lines.map((l, i) => {
                const enough = Number(l.holder_has) >= Number(l.qty);
                return (
                  <div key={`${l.item_id}|${l.size_value}|${i}`} className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{productName(l.item_name, l.colour)}</div>
                      <div className="text-[12px] text-muted-foreground">{l.size_value ? `Size ${l.size_value} · ` : ""}needs {Number(l.qty)}</div>
                    </div>
                    {open && (
                      <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[12px] font-medium tabular-nums",
                        enough ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/15 text-rose-700 dark:text-rose-300")}>
                        {act ? "you have" : "they have"} {Number(l.holder_has)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {act && primary && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  {suggestion === "give" && "You have everything. Give it to the guard."}
                  {suggestion === "send" && `You have everything. Send it to ${target?.name ?? "them"}.`}
                  {suggestion === "forward" && "You don't have enough. Send the request up."}
                  {suggestion === "order" && "Not enough stock at HQ. Order it from a vendor."}
                </p>
                <Button className="h-12 w-full rounded-full text-base" onClick={primary.run}>
                  <primary.icon className="h-5 w-5" />{primary.label}
                </Button>
                {(others.length > 0) && (
                  <div className="flex flex-wrap gap-2">
                    {others.map((a) => (
                      <Button key={a.key} size="sm" variant="outline" className="rounded-full" onClick={a.run}>
                        <a.icon className="h-4 w-4" />{a.label}
                      </Button>
                    ))}
                    {r.holder_type === "warehouse" && (
                      <Button size="sm" variant="outline" className="rounded-full" onClick={() => setAction("link")}>
                        <Link2 className="h-4 w-4" />Already ordered
                      </Button>
                    )}
                  </div>
                )}
                {!others.length && r.holder_type === "warehouse" && (
                  <Button size="sm" variant="outline" className="rounded-full" onClick={() => setAction("link")}>
                    <Link2 className="h-4 w-4" />Already ordered
                  </Button>
                )}
              </div>
            )}

            {open && (act || isMine) && (
              <div className="flex flex-wrap gap-2">
                {act && (
                  <Button size="sm" variant="ghost" className="rounded-full text-destructive" onClick={() => setAction("reject")}>
                    <Ban className="h-4 w-4" />Say no
                  </Button>
                )}
                {isMine && (
                  <Button size="sm" variant="ghost" className="rounded-full text-destructive" onClick={() => setAction("cancel")}>
                    <X className="h-4 w-4" />Cancel request
                  </Button>
                )}
              </div>
            )}

            <div>
              <h3 className="mb-2 text-sm font-medium">What happened</h3>
              <ol className="space-y-2 border-l border-border pl-4">
                {(r.events ?? []).map((e, i) => (
                  <li key={i} className="relative text-sm">
                    <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-accent" />
                    <div>
                      <span className="font-medium">{REQUEST_EVENT_LABEL[e.action] ?? e.action}</span>
                      {e.holder_name && !["fulfilled", "rejected", "cancelled", "po_raised"].includes(e.action) && <span> {e.holder_name}</span>}
                    </div>
                    <div className="text-[12px] text-muted-foreground">{fmtDateTime(e.at)}{e.note ? ` · ${e.note}` : ""}</div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
        {r && <ActionDialog kind={action} request={r} target={target} onClose={() => setAction(null)} />}
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------- action dialogs --
type PoRow = { id: string; po_number: string; status: string; po_date: string | null };

function ActionDialog({ kind, request: r, target, onClose }: {
  kind: ActionKind; request: RequestRow; target: { name: string; viaTeam: boolean } | null; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [driver, setDriver] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [poId, setPoId] = useState("");
  const [key, setKey] = useState(newRequestKey);
  useEffect(() => {
    if (!kind) return;
    setNote(""); setVehicle(""); setDriver(""); setDriverPhone(""); setPoId(""); setKey(newRequestKey());
  }, [kind]);

  const { data: pos = [] } = useQuery({
    queryKey: ["inv", "requests", "open-pos"],
    enabled: kind === "link",
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_purchase_orders" as never).select("id,po_number,status,po_date")
        .in("status", ["draft", "pending_approval", "open", "partially_received"]).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data as unknown as PoRow[]) ?? [];
    },
  });

  const run = useMutation({
    mutationFn: async () => {
      if (kind === "send") return sendStockForRequest(r.id, { request_key: key, vehicle_number: vehicle.trim(), driver_name: driver.trim(), driver_phone: driverPhone.trim(), notes: note.trim() });
      if (kind === "forward") return forwardRequest(r.id, note.trim());
      if (kind === "reject") return closeRequest(r.id, "reject", note.trim());
      if (kind === "cancel") return closeRequest(r.id, "cancel", note.trim());
      if (kind === "link") return linkRequestPo(r.id, poId);
    },
    onSuccess: () => {
      const msg = kind === "send" ? `Stock sent to ${target?.name ?? "them"}`
        : kind === "forward" ? "Sent up" : kind === "reject" ? "Request closed — they will be told why"
        : kind === "cancel" ? "Request cancelled" : "Order linked to the request";
      toast.success(msg);
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });

  const title = kind === "send" ? "Send stock" : kind === "forward" ? "Send the request up" : kind === "reject" ? "Say no"
    : kind === "cancel" ? "Cancel this request" : "Link an order already placed";
  const needsNote = kind === "reject";
  const disabled = run.isPending || (needsNote && note.trim().length < 3) || (kind === "link" && !poId);

  return (
    <Dialog open={!!kind} onOpenChange={(o) => { if (!o && !run.isPending) onClose(); }}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {kind === "send" && (target?.viaTeam
              ? `The items go down to ${target.name}, who will give them to ${r.requester_name}.`
              : `The items go to ${target?.name ?? r.requester_name}. They press Receive when it arrives.`)}
            {kind === "forward" && "The next level up gets this request and is told you don't have it."}
            {kind === "reject" && `${r.requester_name} will see your reason.`}
            {kind === "cancel" && "You no longer need these items."}
            {kind === "link" && "Pick the vendor order that covers this request. It stays open until the stock arrives."}
          </DialogDescription>
        </DialogHeader>

        {kind === "send" && (
          <div className="grid gap-3">
            <div className="rounded-xl bg-secondary/60 px-3 py-2 text-sm">{linesSummary(r)}</div>
            <div className="grid gap-3 min-[420px]:grid-cols-2">
              <div className="grid gap-1.5"><Label>Vehicle number (optional)</Label><Input value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} /></div>
              <div className="grid gap-1.5"><Label>Driver name (optional)</Label><Input value={driver} onChange={(e) => setDriver(e.target.value)} /></div>
              <div className="grid gap-1.5"><Label>Driver phone (optional)</Label><Input inputMode="tel" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} /></div>
            </div>
          </div>
        )}
        {kind === "link" && (
          <div className="grid gap-1.5">
            <Label>Vendor order</Label>
            <Select value={poId} onValueChange={setPoId}>
              <SelectTrigger><SelectValue placeholder={pos.length ? "Choose an order" : "No open orders"} /></SelectTrigger>
              <SelectContent>
                {pos.map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.po_number} · {p.status.replace(/_/g, " ")}{p.po_date ? ` · ${p.po_date}` : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {kind !== "link" && (
          <div className="grid gap-1.5">
            <Label>{needsNote ? "Why? (they will see this)" : "Note (optional)"}</Label>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        )}

        <DialogFooter className="flex-row justify-end gap-2">
          <Button type="button" variant="ghost" disabled={run.isPending} onClick={onClose}>Back</Button>
          <Button type="button" variant={kind === "reject" || kind === "cancel" ? "destructive" : "default"} disabled={disabled} onClick={() => run.mutate()}>
            {run.isPending ? "Saving…" : kind === "send" ? "Send" : kind === "forward" ? "Send up" : kind === "reject" ? "Say no"
              : kind === "cancel" ? "Cancel request" : "Link order"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------- ask for stock --
type AskLine = { item_id: string; size_value: string; qty: number };
type ItemRow = { id: string; name: string; colour: string | null; is_sized: boolean };
type BranchRow = { id: string; name: string; code: string | null };

function AskDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const hasSession = useHasSupabaseSession();
  const scope = useUserBranchScope();
  const role = useCurrentUserRole();
  const { data: sizeOptions } = useItemSizeOptions();
  const [forWho, setForWho] = useState<"me" | "branch">("branch");
  const [branchId, setBranchId] = useState("");
  const [branchQ, setBranchQ] = useState("");
  const [lines, setLines] = useState<AskLine[]>([]);
  const [pickItem, setPickItem] = useState("");
  const [pickSize, setPickSize] = useState("");
  const [pickQty, setPickQty] = useState("1");
  const [reason, setReason] = useState<string>("");
  const [note, setNote] = useState("");
  const [key, setKey] = useState(newRequestKey);

  useEffect(() => {
    if (!open) return;
    setForWho(role.isFieldOfficer ? "me" : "branch");
    setBranchId(scope.isScoped && scope.branchId ? scope.branchId : "");
    setBranchQ(""); setLines([]); setPickItem(""); setPickSize(""); setPickQty("1"); setReason(""); setNote("");
    setKey(newRequestKey());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const { data: items = [] } = useQuery({
    queryKey: ["inv", "items-for-request"],
    enabled: hasSession && open,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_items" as never).select("id,name,colour,is_sized").eq("enabled", true).order("name");
      if (error) throw error;
      return (data as unknown as ItemRow[]) ?? [];
    },
  });
  const { data: branches = [] } = useQuery({
    queryKey: ["inv", "transfer-places", "branches"],
    enabled: hasSession && open,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("branches" as never).select("id,name,code").order("name");
      if (error) throw error;
      return (data as unknown as BranchRow[]) ?? [];
    },
  });
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const sizes = pickItem ? sizeOptions?.get(pickItem)?.options ?? [] : [];
  const sized = !!itemMap.get(pickItem)?.is_sized;
  const shownBranches = branchQ.trim() ? rankBySearch(branches, branchQ, (b) => [b.name, b.code]) : branches;

  const addLine = () => {
    const qty = Math.floor(Number(pickQty) || 0);
    if (!pickItem) { toast.error("Choose a product"); return; }
    if (sized && !pickSize.trim()) { toast.error("Choose a size"); return; }
    if (qty <= 0) { toast.error("Type how many"); return; }
    setLines((ls) => {
      const sz = pickSize.trim();
      const i = ls.findIndex((l) => l.item_id === pickItem && l.size_value === sz);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + qty } : l));
      return [...ls, { item_id: pickItem, size_value: sz, qty }];
    });
    setPickItem(""); setPickSize(""); setPickQty("1");
  };

  const create = useMutation({
    mutationFn: () => createRequest({
      request_key: key, reason, note: note.trim(),
      branch_id: forWho === "branch" ? branchId : null,
      lines: lines.map((l) => ({ item_id: l.item_id, size_value: l.size_value, qty: l.qty })),
    }),
    onSuccess: (id) => {
      toast.success("Request sent");
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onOpenChange(false);
      if (id) onCreated(id);
    },
    onError: (e) => toast.error(errText(e)),
  });
  const ready = lines.length > 0 && !!reason && (forWho === "me" || !!branchId);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!create.isPending) onOpenChange(o); }}>
      <DialogContent className="flex max-h-[94dvh] w-[calc(100vw-1rem)] max-w-lg flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 pb-3 pt-5">
          <DialogTitle>Ask for stock</DialogTitle>
          <DialogDescription>Say what you need. It goes to the next level up, who sends it or passes it on.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {role.isFieldOfficer && (
            <div className="grid grid-cols-2 gap-2">
              {(["me", "branch"] as const).map((v) => (
                <button key={v} type="button" data-no-pill onClick={() => setForWho(v)}
                  className={cn("rounded-2xl border px-3 py-3 text-sm font-medium", forWho === v ? "border-accent bg-accent/10 text-accent" : "border-border")}>
                  {v === "me" ? "For me" : "For a branch"}
                </button>
              ))}
            </div>
          )}

          {forWho === "branch" && (
            <div className="grid gap-1.5">
              <Label>1. Which branch needs it?</Label>
              <Input value={branchQ} onChange={(e) => setBranchQ(e.target.value)} placeholder="Search branch…" />
              <div className="max-h-44 overflow-y-auto rounded-xl border border-border">
                {shownBranches.map((b) => (
                  <button key={b.id} type="button" data-no-pill onClick={() => setBranchId(b.id)}
                    className={cn("flex w-full items-center justify-between border-b border-border px-3 py-2 text-left text-sm last:border-b-0",
                      branchId === b.id ? "bg-accent/10 text-accent" : "hover:bg-secondary/60")}>
                    <span className="truncate">{b.name}{b.code ? <span className="text-muted-foreground"> · {b.code}</span> : null}</span>
                    {branchId === b.id && <Check className="h-4 w-4 shrink-0" />}
                  </button>
                ))}
                {!shownBranches.length && <p className="px-3 py-3 text-center text-sm text-muted-foreground">Nothing found.</p>}
              </div>
              <p className="text-[12px] text-muted-foreground">You can only ask for a branch you are posted to.</p>
            </div>
          )}

          <div className="grid gap-2">
            <Label>{forWho === "branch" ? "2." : "1."} What do you need?</Label>
            <div className="space-y-2 rounded-xl border border-border p-3">
              <Select value={pickItem} onValueChange={(v) => { setPickItem(v); setPickSize(""); }}>
                <SelectTrigger><SelectValue placeholder="Choose a product" /></SelectTrigger>
                <SelectContent>{items.map((i) => <SelectItem key={i.id} value={i.id}>{productName(i.name, i.colour)}</SelectItem>)}</SelectContent>
              </Select>
              {pickItem && sized && (sizes.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {sizes.map((s) => (
                    <button key={s} type="button" data-no-pill onClick={() => setPickSize(s)}
                      className={cn("rounded-full border px-3 py-1.5 text-sm", pickSize === s ? "border-accent bg-accent/10 text-accent" : "border-border")}>{s}</button>
                  ))}
                </div>
              ) : (
                <Input value={pickSize} onChange={(e) => setPickSize(e.target.value)} placeholder="Size" />
              ))}
              {pickItem && (
                <div className="flex gap-2">
                  <Input type="number" inputMode="numeric" min={1} value={pickQty} onChange={(e) => setPickQty(e.target.value)} aria-label="How many" />
                  <Button type="button" onClick={addLine}><Plus className="h-4 w-4" />Add</Button>
                </div>
              )}
            </div>
            {lines.length > 0 && (
              <div className="divide-y divide-border rounded-xl border border-border">
                {lines.map((l, idx) => (
                  <div key={`${l.item_id}|${l.size_value}`} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1 truncate text-sm">
                      <span className="font-medium">{productName(itemMap.get(l.item_id)?.name ?? "Item", itemMap.get(l.item_id)?.colour)}</span>
                      {l.size_value && <span className="text-muted-foreground"> · {l.size_value}</span>}
                    </div>
                    <Button type="button" size="icon" variant="outline" className="h-8 w-8 rounded-full" data-icon-only aria-label="One less"
                      onClick={() => setLines((ls) => ls.map((x, j) => (j === idx ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}><Minus className="h-3.5 w-3.5" /></Button>
                    <span className="w-8 text-center tabular-nums">{l.qty}</span>
                    <Button type="button" size="icon" variant="outline" className="h-8 w-8 rounded-full" data-icon-only aria-label="One more"
                      onClick={() => setLines((ls) => ls.map((x, j) => (j === idx ? { ...x, qty: x.qty + 1 } : x)))}><Plus className="h-3.5 w-3.5" /></Button>
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8 rounded-full" data-icon-only aria-label="Remove"
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== idx))}><X className="h-4 w-4" /></Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label>{forWho === "branch" ? "3." : "2."} Why?</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger><SelectValue placeholder="Choose a reason" /></SelectTrigger>
              <SelectContent>{REQUEST_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
            </Select>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" />
          </div>
        </div>
        <DialogFooter className="flex-row justify-end gap-2 border-t border-border px-5 py-3">
          <Button type="button" variant="ghost" disabled={create.isPending} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={!ready || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "Sending…" : "Send request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------- older demands (read-only) --
type OldDemand = { id: string; demand_number: string; demand_date: string; status: string; notes: string };

function OlderDemands() {
  const hasSession = useHasSupabaseSession();
  const [open, setOpen] = useState(false);
  const { data = [], isLoading } = useQuery({
    queryKey: ["inv", "legacy-demands"],
    enabled: hasSession && open,
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_demands" as never).select("id,demand_number,demand_date,status,notes")
        .order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return (data as unknown as OldDemand[]) ?? [];
    },
  });
  return (
    <details className="rounded-[var(--r-card)] bg-card px-4 py-3 sm:px-6" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-sm text-muted-foreground">Older demands (before requests, read only)</summary>
      <div className="mt-3 divide-y divide-border text-sm">
        {isLoading && <p className="py-2 text-muted-foreground">Loading…</p>}
        {!isLoading && !data.length && <p className="py-2 text-muted-foreground">None.</p>}
        {data.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="font-medium">{d.demand_number}</span>
            <span className="text-muted-foreground">{d.demand_date}</span>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] capitalize">{d.status.replace(/_/g, " ")}</span>
          </div>
        ))}
      </div>
    </details>
  );
}

