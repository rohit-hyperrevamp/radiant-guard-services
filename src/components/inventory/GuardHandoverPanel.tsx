// Guided "Give to guard" flow, shared by the HQ / branch counter page and the
// field officer screen. Every stock change goes through the hand-over RPCs in
// inventory-api: the guard reads a 6-digit code from his own phone and the
// issuer types it here — nothing moves until the server accepts the code.

import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Loader2,
  Minus,
  PackageMinus,
  PackagePlus,
  Plus,
  Search,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useItemSizeOptions } from "@/lib/inv-sizes";
import {
  PLACE_LABEL,
  REQUEST_REASONS,
  RETURN_REASONS,
  cancelHandover,
  createRequest,
  guardCounter,
  handoverBatch,
  inr,
  newRequestKey,
  productName,
  returnReasonLabel,
  searchGuards,
  exchangePreview,
  startHandover,
  verifyHandover,
  type BatchLine,
  type HandoverBatch,
  type HolderType,
  type QtyLine,
  type ReturnReason,
  type VerifyResult,
} from "@/lib/inventory-api";
import { confirmAction } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// ------------------------------------------------------------ shared data --

export type InvItem = {
  id: string;
  name: string;
  item_code: string;
  colour: string | null;
  is_sized: boolean;
  unit: string | null;
  standard_issue_price: number | null;
};

/** Enabled products (issue price is public, cost is not read here). */
export function useInvItems() {
  const hasSession = useHasSupabaseSession();
  return useQuery({
    queryKey: ["inv", "items-simple"],
    enabled: hasSession,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inv_items" as never)
        .select("id,name,item_code,colour,is_sized,unit,standard_issue_price")
        .eq("enabled", true)
        .order("name");
      if (error) throw error;
      return (data as unknown as InvItem[]) ?? [];
    },
  });
}

export type StockRow = { item_id: string; size_value: string; qty: number };

/** Live stock of one place (HQ store, branch, field officer or his damaged shelf). */
export function useHolderStock(type: string | null | undefined, id: string | null | undefined) {
  const hasSession = useHasSupabaseSession();
  return useQuery({
    queryKey: ["inv", "holder-stock", type, id],
    enabled: hasSession && !!type && !!id,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inv_stock_balances" as never)
        .select("item_id,size_value,qty")
        .eq("location_type", type!)
        .eq("location_id", id!)
        .gt("qty", 0);
      if (error) throw error;
      return ((data as unknown as StockRow[]) ?? []).map((r) => ({
        item_id: r.item_id,
        size_value: r.size_value ?? "",
        qty: Number(r.qty) || 0,
      }));
    },
  });
}

const stockKey = (itemId: string, size: string) => `${itemId}|${size}`;

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ------------------------------------------------------------------ panel --

export type HandoverHolder = { type: HolderType; id: string; name: string };

type GiveRow = { key: string; item_id: string; size_value: string; qty: number };
type BackRow = { key: string; pick: string; qty: number; reason: ReturnReason | ""; note: string };

let rowSeq = 0;
const nextRowKey = () => `r${++rowSeq}`;

/**
 * Remount (change `key`) to start a new guard / resume another batch.
 */
export function GuardHandoverPanel({
  holder,
  holderChoices,
  initialGuardId,
  requestId,
  prefillGive,
  resumeBatchId,
  onDone,
  className,
}: {
  /** Fixed stock owner (a field officer hands over from his own stock). */
  holder?: HandoverHolder;
  /** HQ store / branch staff pick whose stock is used. */
  holderChoices?: HandoverHolder[];
  initialGuardId?: string | null;
  /** The guard's request this hand-over fulfils. */
  requestId?: string | null;
  prefillGive?: QtyLine[];
  /** Continue a hand-over that is already waiting for the guard's code. */
  resumeBatchId?: string | null;
  onDone?: () => void;
  className?: string;
}) {
  const qc = useQueryClient();
  const hasSession = useHasSupabaseSession();
  const [guardId, setGuardId] = useState<string | null>(initialGuardId ?? null);
  const [batchId, setBatchId] = useState<string | null>(resumeBatchId ?? null);
  const [done, setDone] = useState<{ batch: HandoverBatch | null } | null>(null);
  // ?preview=handover (training videos): the code step with a sample guard — nothing is read or saved.
  const [sample, setSample] = useState<HandoverBatch | null>(null);
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get("preview") === "handover") setSample(PREVIEW_BATCH);
    } catch {
      /* ignore */
    }
  }, []);

  const choices = useMemo(() => (holder ? [holder] : holderChoices ?? []), [holder, holderChoices]);
  const [holderKey, setHolderKey] = useState<string>("");
  const chosen = useMemo(
    () => choices.find((c) => `${c.type}:${c.id}` === holderKey) ?? choices[0] ?? null,
    [choices, holderKey],
  );

  const reset = () => {
    setGuardId(null);
    setBatchId(null);
    setDone(null);
  };

  const finish = (b: HandoverBatch | null) => {
    setDone({ batch: b });
    void qc.invalidateQueries({ queryKey: ["inv"] });
    onDone?.();
  };

  let body: React.ReactNode;
  if (done) {
    body = <DoneStep batch={done.batch} onNext={reset} />;
  } else if (sample) {
    body = <WaitingStep batchId="preview" sample={sample} onCompleted={(b) => setDone({ batch: b })} onCancelled={() => setSample(null)} />;
  } else if (batchId) {
    body = (
      <WaitingStep
        batchId={batchId}
        onCompleted={finish}
        onCancelled={() => {
          setBatchId(null);
          void qc.invalidateQueries({ queryKey: ["inv"] });
        }}
      />
    );
  } else if (!guardId) {
    body = <FindGuardStep hasSession={hasSession} onPick={setGuardId} />;
  } else {
    body = (
      <GuardStep
        guardId={guardId}
        holder={chosen}
        choices={holder ? [] : choices}
        onHolderChange={setHolderKey}
        requestId={requestId ?? null}
        prefillGive={prefillGive}
        onBack={reset}
        onStarted={setBatchId}
        onResume={setBatchId}
      />
    );
  }

  return (
    <section className={cn("min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-6", className)} data-handover-panel>
      {body}
    </section>
  );
}

// ----------------------------------------------------------- step 1: find --

function FindGuardStep({ hasSession, onPick }: { hasSession: boolean; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 300);
  const hits = useQuery({
    queryKey: ["inv", "guard-search", dq],
    enabled: hasSession && dq.length >= 2,
    queryFn: () => searchGuards(dq),
  });
  return (
    <div className="space-y-4">
      <StepTitle n={1} title="Find the guard" hint="Type his name, ID or phone number." />
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Name, ID or phone"
          aria-label="Find the guard"
          className="h-12 rounded-full !pl-12 text-base"
        />
      </div>
      {dq.length < 2 ? (
        <p className="text-sm text-muted-foreground">Type at least 2 letters.</p>
      ) : hits.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Looking…
        </p>
      ) : hits.isError ? (
        <p className="text-sm text-destructive">{(hits.error as Error).message}</p>
      ) : !hits.data?.length ? (
        <p className="text-sm text-muted-foreground">No guard found. Check the spelling, or he may not be in your area.</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-[var(--r-card)] border border-border">
          {hits.data.map((g) => (
            <li key={g.id}>
              <button
                type="button"
                data-no-pill
                onClick={() => onPick(g.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-secondary/60"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-soft text-accent">
                  <UserRound className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-foreground">{g.full_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[g.employee_code, g.unit_name, g.mobile_last4 ? `phone …${g.mobile_last4}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------- step 2–3: guard + items --

function GuardStep({
  guardId,
  holder,
  choices,
  onHolderChange,
  requestId,
  prefillGive,
  onBack,
  onStarted,
  onResume,
}: {
  guardId: string;
  holder: HandoverHolder | null;
  choices: HandoverHolder[];
  onHolderChange: (key: string) => void;
  requestId: string | null;
  prefillGive?: QtyLine[];
  onBack: () => void;
  onStarted: (batchId: string) => void;
  onResume: (batchId: string) => void;
}) {
  const hasSession = useHasSupabaseSession();
  const counter = useQuery({
    queryKey: ["inv", "guard-counter", guardId],
    enabled: hasSession,
    queryFn: () => guardCounter(guardId),
  });
  const items = useInvItems();
  const stock = useHolderStock(holder?.type, holder?.id);
  const sizes = useItemSizeOptions();

  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const stockMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of stock.data ?? []) m.set(stockKey(s.item_id, s.size_value), s.qty);
    return m;
  }, [stock.data]);

  const [give, setGive] = useState<GiveRow[]>(() =>
    (prefillGive ?? []).map((l) => ({ key: nextRowKey(), item_id: l.item_id, size_value: l.size_value ?? "", qty: l.qty })),
  );
  const [back, setBack] = useState<BackRow[]>([]);
  const requestKey = useRef(newRequestKey());

  const g = counter.data?.guard;
  const holdings = counter.data?.holdings ?? [];
  const holdingMap = useMemo(
    () => new Map(holdings.map((h) => [stockKey(h.item_id, h.size_value), h])),
    [holdings],
  );

  // Products that the chosen stock has (plus ones already on a prefilled line).
  const stockItems = useMemo(() => {
    const ids = new Set((stock.data ?? []).map((s) => s.item_id));
    for (const r of give) if (r.item_id) ids.add(r.item_id);
    return (items.data ?? []).filter((i) => ids.has(i.id));
  }, [items.data, stock.data, give]);

  const sizesFor = (itemId: string): string[] => {
    const inStock = (stock.data ?? []).filter((s) => s.item_id === itemId).map((s) => s.size_value).filter(Boolean);
    const ordered = sizes.data?.get(itemId)?.options ?? [];
    const out = [...ordered.filter((s) => inStock.includes(s) || give.some((r) => r.item_id === itemId && r.size_value === s))];
    for (const s of inStock) if (!out.includes(s)) out.push(s);
    for (const r of give) if (r.item_id === itemId && r.size_value && !out.includes(r.size_value)) out.push(r.size_value);
    return out;
  };

  const giveProblems = give.map((r) => {
    const it = itemMap.get(r.item_id);
    if (!r.item_id) return "Pick a product";
    if (it?.is_sized && !r.size_value) return "Pick a size";
    if (!(r.qty > 0)) return "Type how many";
    const have = stockMap.get(stockKey(r.item_id, r.size_value)) ?? 0;
    if (r.qty > have) return `Only ${have} in stock`;
    return "";
  });
  const backProblems = back.map((r) => {
    const h = holdingMap.get(r.pick);
    if (!h) return "Pick what he gives back";
    if (!(r.qty > 0)) return "Type how many";
    if (r.qty > Number(h.qty)) return `He has only ${h.qty}`;
    if (!r.reason) return "Pick a reason";
    if (r.reason === "other" && r.note.trim().length < 3) return "Write a short note";
    return "";
  });
  const hasLines = give.length + back.length > 0;
  const ready = hasLines && !!holder && giveProblems.every((p) => !p) && backProblems.every((p) => !p);

  const start = useMutation({
    mutationFn: () =>
      startHandover({
        request_key: requestKey.current,
        guard_id: guardId,
        holder_type: holder!.type,
        holder_id: holder!.id,
        give: give.map((r) => ({ item_id: r.item_id, size_value: r.size_value, qty: r.qty })),
        take_back: back.map((r) => {
          const h = holdingMap.get(r.pick)!;
          return {
            item_id: h.item_id,
            size_value: h.size_value,
            qty: r.qty,
            reason: r.reason as ReturnReason,
            note: r.note.trim() || undefined,
          };
        }),
        request_id: requestId,
      }),
    onSuccess: (batch) => onStarted(batch),
    onError: (e: Error) => {
      // A refused start never moved stock; a fresh key lets the next try go through.
      requestKey.current = newRequestKey();
      toast.error(e.message);
    },
  });

  // What he pays: a piece given back (wrong size, torn, defective) pays for the new one. Worked out by the database.
  const exGive = give.filter((r) => r.item_id && r.qty > 0).map((r) => ({ item_id: r.item_id, size_value: r.size_value, qty: r.qty }));
  const exBack = back.filter((r) => holdingMap.has(r.pick) && r.qty > 0 && r.reason).map((r) => {
    const h = holdingMap.get(r.pick)!;
    return { item_id: h.item_id, size_value: h.size_value, qty: r.qty, reason: r.reason as string };
  });
  const money = useQuery({
    queryKey: ["inv", "exchange-preview", guardId, exGive, exBack],
    enabled: exGive.length > 0,
    placeholderData: keepPreviousData,
    queryFn: () => exchangePreview(guardId, exGive, exBack),
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack} className="rounded-full">
          <ArrowLeft className="h-4 w-4" /> Another guard
        </Button>
      </div>

      {/* Guard card */}
      {counter.isLoading ? (
        <div className="h-28 animate-pulse rounded-[var(--r-card)] bg-muted" />
      ) : counter.isError ? (
        <p className="rounded-[var(--r-card)] bg-destructive/10 px-4 py-3 text-sm text-destructive">{(counter.error as Error).message}</p>
      ) : g ? (
        <div className="rounded-[var(--r-card)] border border-border p-4">
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand-soft text-accent">
              <UserRound className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-lg font-medium leading-tight text-foreground">{g.full_name}</div>
              <div className="mt-0.5 text-sm text-muted-foreground">
                {[g.employee_code && `ID ${g.employee_code}`, g.unit_name, g.client_name].filter(Boolean).join(" · ")}
              </div>
              {g.field_officer && <div className="text-sm text-muted-foreground">Field officer: {g.field_officer}</div>}
              <div className="mt-2 flex flex-wrap gap-2">
                {g.first_kit_pending && (
                  <span className="rounded-full bg-[rgb(var(--tint-amber))] px-2.5 py-1 text-xs font-medium text-foreground">
                    First uniform kit pending
                  </span>
                )}
                {g.uniform_included === false && (
                  <span className="rounded-full bg-[rgb(var(--tint-rose))] px-2.5 py-1 text-xs font-medium text-foreground">
                    Uniform charged to guard
                  </span>
                )}
              </div>
            </div>
          </div>

          {counter.data!.pending.length > 0 && (
            <div className="mt-3 flex flex-col gap-2 rounded-[var(--r-inner)] bg-[rgb(var(--tint-blue))] px-3 py-3 sm:flex-row sm:items-center">
              <Clock className="h-5 w-5 shrink-0 text-accent" />
              <div className="min-w-0 flex-1 text-sm text-foreground">A hand-over is already waiting for his code.</div>
              <Button type="button" size="sm" className="rounded-full" onClick={() => onResume(counter.data!.pending[0])}>
                Continue it
              </Button>
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <div className="mb-1.5 text-xs font-medium text-muted-foreground">He has now</div>
              {holdings.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing yet.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {holdings.map((h) => (
                    <li key={stockKey(h.item_id, h.size_value)} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">
                        {productName(h.item_name, h.colour)}
                        {h.size_value ? ` · ${h.size_value}` : ""}
                      </span>
                      <span className="tabular-nums font-medium">{Number(h.qty)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="min-w-0">
              <div className="mb-1.5 text-xs font-medium text-muted-foreground">Recent</div>
              {(counter.data!.history ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No hand-overs yet.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {counter.data!.history.slice(0, 5).map((h, i) => (
                    <li key={`${h.number}-${i}`} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">
                        {h.kind === "issue" ? "Got" : h.kind === "return" ? "Gave back" : "Collected"} {h.item_name}
                        {h.size_value ? ` · ${h.size_value}` : ""} × {Number(h.qty)}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{shortDate(h.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Whose stock */}
      {choices.length > 1 && holder && (
        <div className="grid gap-1.5">
          <Label>Give from</Label>
          <Select value={`${holder.type}:${holder.id}`} onValueChange={onHolderChange}>
            <SelectTrigger className="h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map((c) => (
                <SelectItem key={`${c.type}:${c.id}`} value={`${c.type}:${c.id}`}>
                  {c.name} ({PLACE_LABEL[c.type]})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {!holder && <p className="text-sm text-destructive">No stock place is set up for you yet.</p>}

      {/* Give */}
      <div className="space-y-3">
        <StepTitle n={2} title="Give" hint={holder ? `From ${holder.name}` : undefined} icon={PackagePlus} />
        {give.map((r, idx) => {
          const it = itemMap.get(r.item_id);
          const have = stockMap.get(stockKey(r.item_id, r.size_value)) ?? 0;
          const sizeList = r.item_id ? sizesFor(r.item_id) : [];
          return (
            <div key={r.key} className="space-y-2 rounded-[var(--r-inner)] border border-border p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                <Select
                  value={r.item_id || undefined}
                  onValueChange={(v) =>
                    setGive((rows) => rows.map((x) => (x.key === r.key ? { ...x, item_id: v, size_value: "" } : x)))
                  }
                >
                  <SelectTrigger className="h-11" aria-label="Product">
                    <SelectValue placeholder="Pick a product" />
                  </SelectTrigger>
                  <SelectContent>
                    {stockItems.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {productName(i.name, i.colour)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {it?.is_sized ? (
                  <Select
                    value={r.size_value || undefined}
                    onValueChange={(v) =>
                      setGive((rows) => rows.map((x) => (x.key === r.key ? { ...x, size_value: v } : x)))
                    }
                  >
                    <SelectTrigger className="h-11" aria-label="Size">
                      <SelectValue placeholder="Size" />
                    </SelectTrigger>
                    <SelectContent>
                      {sizeList.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s} ({stockMap.get(stockKey(r.item_id, s)) ?? 0} in stock)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="hidden sm:block" />
                )}
                <QtyStepper
                  value={r.qty}
                  onChange={(n) => setGive((rows) => rows.map((x) => (x.key === r.key ? { ...x, qty: n } : x)))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {r.item_id && (!it?.is_sized || r.size_value) && (
                  <span className="text-muted-foreground">{have} in stock</span>
                )}
                {it?.standard_issue_price ? (
                  <span className="text-muted-foreground">{inr(it.standard_issue_price)} each</span>
                ) : null}
                {giveProblems[idx] && <span className="font-medium text-destructive">{giveProblems[idx]}</span>}
                <button
                  type="button"
                  data-no-pill
                  onClick={() => setGive((rows) => rows.filter((x) => x.key !== r.key))}
                  className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              </div>
            </div>
          );
        })}
        <Button
          type="button"
          variant="outline"
          className="w-full rounded-full sm:w-auto"
          onClick={() => setGive((rows) => [...rows, { key: nextRowKey(), item_id: "", size_value: "", qty: 1 }])}
        >
          <Plus className="h-4 w-4" /> Add item to give
        </Button>
      </div>

      {/* Take back */}
      <div className="space-y-3">
        <StepTitle n={3} title="Take back" hint="Only if he gives something back. Wrong size, torn or defective: he pays only the extra amount." icon={PackageMinus} />
        {back.map((r, idx) => {
          const reason = RETURN_REASONS.find((x) => x.value === r.reason);
          return (
            <div key={r.key} className="space-y-2 rounded-[var(--r-inner)] border border-border p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_auto]">
                <Select
                  value={r.pick || undefined}
                  onValueChange={(v) => setBack((rows) => rows.map((x) => (x.key === r.key ? { ...x, pick: v } : x)))}
                >
                  <SelectTrigger className="h-11" aria-label="What he gives back">
                    <SelectValue placeholder="What does he give back?" />
                  </SelectTrigger>
                  <SelectContent>
                    {holdings.map((h) => (
                      <SelectItem key={stockKey(h.item_id, h.size_value)} value={stockKey(h.item_id, h.size_value)}>
                        {productName(h.item_name, h.colour)}
                        {h.size_value ? ` · ${h.size_value}` : ""} (has {Number(h.qty)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <QtyStepper
                  value={r.qty}
                  onChange={(n) => setBack((rows) => rows.map((x) => (x.key === r.key ? { ...x, qty: n } : x)))}
                />
              </div>
              <Select
                value={r.reason || undefined}
                onValueChange={(v) =>
                  setBack((rows) => rows.map((x) => (x.key === r.key ? { ...x, reason: v as ReturnReason } : x)))
                }
              >
                <SelectTrigger className="h-11" aria-label="Why">
                  <SelectValue placeholder="Why?" />
                </SelectTrigger>
                <SelectContent>
                  {RETURN_REASONS.map((x) => (
                    <SelectItem key={x.value} value={x.value}>
                      {x.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {r.reason === "other" && (
                <Input
                  value={r.note}
                  onChange={(e) => setBack((rows) => rows.map((x) => (x.key === r.key ? { ...x, note: e.target.value } : x)))}
                  placeholder="Write a short note"
                  className="h-11"
                />
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {reason && <span className="text-muted-foreground">Goes to: {reason.goesTo}</span>}
                {backProblems[idx] && <span className="font-medium text-destructive">{backProblems[idx]}</span>}
                <button
                  type="button"
                  data-no-pill
                  onClick={() => setBack((rows) => rows.filter((x) => x.key !== r.key))}
                  className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              </div>
            </div>
          );
        })}
        <Button
          type="button"
          variant="outline"
          className="w-full rounded-full sm:w-auto"
          disabled={holdings.length === 0}
          onClick={() => setBack((rows) => [...rows, { key: nextRowKey(), pick: "", qty: 1, reason: "", note: "" }])}
        >
          <Plus className="h-4 w-4" /> Add item to take back
        </Button>
      </div>

      {exGive.length > 0 && money.data && money.data.new_value > 0 && (
        <div data-testid="exchange-money" className="rounded-[var(--r-inner)] bg-muted/50 px-4 py-3 text-sm" aria-live="polite">
          <MoneyLine label="New items" value={inr(money.data.new_value)} />
          {money.data.old_value > 0 && <MoneyLine label="Given back" value={`− ${inr(money.data.old_value)}`} />}
          {money.data.charged
            ? <MoneyLine strong label="Guard pays" value={money.data.pays > 0 ? inr(money.data.pays) : "Nothing"} />
            : <p className="mt-1 font-medium text-foreground">No charge: this client includes the uniform.</p>}
        </div>
      )}
      {exGive.length > 0 && money.isError && <p className="text-sm text-destructive">The amount could not be worked out. Check the internet and try again.</p>}

      <Button
        type="button"
        size="lg"
        className="h-14 w-full rounded-full text-base"
        disabled={!ready || start.isPending}
        onClick={() => start.mutate()}
      >
        {start.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
        Ask guard for code
      </Button>
      {!hasLines && <p className="-mt-3 text-center text-xs text-muted-foreground">Add something to give or take back first.</p>}
    </div>
  );
}

// ------------------------------------------------------- step 4: waiting --

function MoneyLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? "mt-1 border-t border-border pt-1.5 font-semibold text-foreground" : "text-muted-foreground"}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

const PREVIEW_BATCH: HandoverBatch = {
  batch_id: "preview", guard_id: "preview", guard_name: "Sample Guard", holder_type: "field_officer", holder_id: "preview",
  holder_name: "My stock", status: "waiting", created_at: new Date(0).toISOString(), code_shown: true,
  lines: [
    { kind: "issue", item_id: "a", item_name: "Full Shirt", colour: "Black", size_value: "40", qty: 2, reason: "", issue_price: null },
    { kind: "issue", item_id: "b", item_name: "Trouser", colour: "Black", size_value: "34", qty: 2, reason: "", issue_price: null },
  ],
};

function WaitingStep({
  batchId,
  sample,
  onCompleted,
  onCancelled,
}: {
  batchId: string;
  sample?: HandoverBatch;
  onCompleted: (b: HandoverBatch | null) => void;
  onCancelled: () => void;
}) {
  const hasSession = useHasSupabaseSession();
  const batch = useQuery({
    queryKey: ["inv", "handover-batch", batchId],
    enabled: hasSession && !sample,
    refetchInterval: 10_000,
    queryFn: () => handoverBatch(batchId),
  });
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<{ error: string; attempts_left?: number } | null>(null);
  const finished = useRef(false);

  const b = sample ?? batch.data ?? null;
  useEffect(() => {
    if (!b || finished.current) return;
    if (b.status === "completed") {
      finished.current = true;
      onCompleted(b);
    } else if (b.status === "cancelled") {
      finished.current = true;
      toast.message("This hand-over was cancelled.");
      onCancelled();
    }
  }, [b, onCompleted, onCancelled]);

  const verify = useMutation({
    mutationFn: () => (sample ? Promise.resolve({ ok: true } as VerifyResult) : verifyHandover(batchId, code)),
    onSuccess: async (res) => {
      if (res.ok && sample) {
        finished.current = true;
        onCompleted({ ...sample, status: "completed" });
      } else if (res.ok) {
        finished.current = true;
        const fresh = await handoverBatch(batchId).catch(() => b);
        toast.success("Done — hand-over complete");
        onCompleted(fresh ?? b);
      } else {
        setProblem({ error: res.error ?? "Wrong code", attempts_left: res.attempts_left });
        setCode("");
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancel = useMutation({
    mutationFn: () => cancelHandover(batchId, "Cancelled at the counter"),
    onSuccess: () => {
      finished.current = true;
      toast.success("Hand-over cancelled — nothing was moved");
      onCancelled();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!sample && batch.isLoading) return <div className="h-48 animate-pulse rounded-[var(--r-card)] bg-muted" />;
  if (batch.isError || !b) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-destructive">{batch.isError ? (batch.error as Error).message : "Hand-over not found."}</p>
        <Button variant="outline" className="rounded-full" onClick={onCancelled}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
      </div>
    );
  }

  const first = b.guard_name?.split(" ")[0] || "the guard";

  return (
    <div className="space-y-5">
      <StepTitle n={4} title="Get the code" />
      <div className="rounded-[var(--r-card)] bg-[rgb(var(--tint-blue))] p-4 text-center">
        <p className="text-base font-medium text-foreground">
          Ask {b.guard_name} to open <b>My Uniform</b> and tap <b>Show my code</b>.
        </p>
        <p
          className={cn(
            "mt-2 inline-flex items-center gap-1.5 text-sm",
            b.code_shown ? "font-medium text-emerald-700 dark:text-emerald-400" : "text-muted-foreground",
          )}
        >
          {b.code_shown ? <CheckCircle2 className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
          {b.code_shown ? `${first} has opened his code` : `Waiting for ${first} to open his code…`}
        </p>
      </div>

      <BatchLines lines={b.lines} />

      <div className="flex flex-col items-center gap-3">
        <Label className="text-sm">Type the 6 numbers he tells you</Label>
        <InputOTP
          maxLength={6}
          value={code}
          onChange={(v) => {
            setCode(v);
            setProblem(null);
          }}
          pattern={REGEXP_ONLY_DIGITS}
          inputMode="numeric"
          autoFocus
          containerClassName="justify-center"
        >
          <InputOTPGroup className="gap-1.5 sm:gap-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <InputOTPSlot
                key={i}
                index={i}
                className="h-12 w-10 rounded-xl border text-xl font-semibold first:rounded-l-xl last:rounded-r-xl sm:h-14 sm:w-12 sm:text-2xl"
              />
            ))}
          </InputOTPGroup>
        </InputOTP>
        {problem && (
          <p className="text-center text-sm font-medium text-destructive">
            {problem.error}
            {problem.attempts_left != null ? ` — ${problem.attempts_left} ${problem.attempts_left === 1 ? "try" : "tries"} left` : ""}
          </p>
        )}
        <Button
          type="button"
          size="lg"
          className="h-14 w-full rounded-full text-base"
          disabled={code.length !== 6 || verify.isPending}
          onClick={() => verify.mutate()}
        >
          {verify.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />}
          Confirm
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="rounded-full text-muted-foreground"
          disabled={cancel.isPending}
          onClick={async () => {
            const ok = await confirmAction({
              title: "Cancel this hand-over?",
              description: "Nothing will be given or taken back.",
              confirmText: "Cancel hand-over",
            });
            if (ok) cancel.mutate();
          }}
        >
          <X className="h-4 w-4" /> Cancel hand-over
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------- step 5: done --

function DoneStep({ batch, onNext }: { batch: HandoverBatch | null; onNext: () => void }) {
  return (
    <div className="space-y-5 text-center">
      <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-600 dark:text-emerald-400" />
      <div>
        <h3 className="text-xl font-medium text-foreground">Done</h3>
        {batch && <p className="mt-1 text-sm text-muted-foreground">{batch.guard_name}</p>}
      </div>
      {batch && (
        <div className="text-left">
          <BatchLines lines={batch.lines} done />
        </div>
      )}
      <Button type="button" size="lg" className="h-12 w-full rounded-full" onClick={onNext}>
        Next guard
      </Button>
    </div>
  );
}

/** "He will get / He will give back" lists for a batch. */
export function BatchLines({ lines, done, who = "He" }: { lines: BatchLine[] | null | undefined; done?: boolean; who?: string }) {
  const give = (lines ?? []).filter((l) => l.kind === "issue");
  const back = (lines ?? []).filter((l) => l.kind === "return");
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {give.length > 0 && (
        <div className="rounded-[var(--r-inner)] border border-border p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <PackagePlus className="h-4 w-4" /> {done ? "Given" : `${who} will get`}
          </div>
          <ul className="space-y-1 text-sm">
            {give.map((l, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="min-w-0">
                  {productName(l.item_name, l.colour)}
                  {l.size_value ? ` · ${l.size_value}` : ""}
                </span>
                <span className="font-medium tabular-nums">× {Number(l.qty)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {back.length > 0 && (
        <div className="rounded-[var(--r-inner)] border border-border p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <PackageMinus className="h-4 w-4" /> {done ? "Taken back" : `${who} will give back`}
          </div>
          <ul className="space-y-1 text-sm">
            {back.map((l, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="min-w-0">
                  {productName(l.item_name, l.colour)}
                  {l.size_value ? ` · ${l.size_value}` : ""}
                  {l.reason ? <span className="text-muted-foreground"> — {returnReasonLabel(l.reason)}</span> : null}
                </span>
                <span className="font-medium tabular-nums">× {Number(l.qty)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------- small bits --

function StepTitle({
  n,
  title,
  hint,
  icon: Icon,
}: {
  n: number;
  title: string;
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold text-accent-foreground">
        {n}
      </span>
      <div className="min-w-0">
        <h3 className="flex items-center gap-1.5 text-base font-medium leading-8 text-foreground">
          {Icon && <Icon className="h-4 w-4 text-muted-foreground" />}
          {title}
        </h3>
        {hint && <p className="-mt-1 text-sm text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

export function QtyStepper({ value, onChange, max }: { value: number; onChange: (n: number) => void; max?: number }) {
  const clamp = (n: number) => Math.max(0, max != null ? Math.min(max, n) : n);
  return (
    <div className="flex h-11 items-center justify-between gap-1 rounded-full border border-border px-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        data-icon-only
        className="h-9 w-9 rounded-full"
        aria-label="One less"
        onClick={() => onChange(clamp((value || 0) - 1))}
      >
        <Minus className="h-4 w-4" />
      </Button>
      <input
        value={value ? String(value) : ""}
        onChange={(e) => onChange(clamp(Number(e.target.value.replace(/\D/g, "")) || 0))}
        inputMode="numeric"
        aria-label="How many"
        placeholder="0"
        className="w-10 bg-transparent text-center text-base font-medium tabular-nums outline-none"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        data-icon-only
        className="h-9 w-9 rounded-full"
        aria-label="One more"
        onClick={() => onChange(clamp((value || 0) + 1))}
      >
        <Plus className="h-4 w-4" />
      </Button>
    </div>
  );
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

// ------------------------------------------------- ask for stock (shared) --

type AskRow = { key: string; item_id: string; size_value: string; qty: number };

/**
 * "Ask for new uniform" — the request goes to the person's field officer /
 * branch / HQ store automatically (decided by the server).
 */
export function AskForStockDialog({
  open,
  onOpenChange,
  title = "Ask for new uniform",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title?: string;
}) {
  const qc = useQueryClient();
  const items = useInvItems();
  const sizes = useItemSizeOptions();
  const [rows, setRows] = useState<AskRow[]>([]);
  const [reason, setReason] = useState<string>("");
  const [note, setNote] = useState("");
  const requestKey = useRef(newRequestKey());

  useEffect(() => {
    if (!open) return;
    setRows([{ key: nextRowKey(), item_id: "", size_value: "", qty: 1 }]);
    setReason("");
    setNote("");
    requestKey.current = newRequestKey();
  }, [open]);

  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const valid =
    !!reason &&
    rows.length > 0 &&
    rows.every((r) => r.item_id && r.qty > 0 && (!itemMap.get(r.item_id)?.is_sized || r.size_value)) &&
    (reason !== "other" || note.trim().length >= 3);

  const save = useMutation({
    mutationFn: () =>
      createRequest({
        request_key: requestKey.current,
        reason,
        note: note.trim(),
        lines: rows.map((r) => ({ item_id: r.item_id, size_value: r.size_value, qty: r.qty })),
      }),
    onSuccess: () => {
      toast.success("Request sent");
      void qc.invalidateQueries({ queryKey: ["inv"] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Pick what you need. It goes to the right person by itself.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {rows.map((r) => {
            const it = itemMap.get(r.item_id);
            const opts = sizes.data?.get(r.item_id);
            return (
              <div key={r.key} className="space-y-2 rounded-[var(--r-inner)] border border-border p-3">
                <Select
                  value={r.item_id || undefined}
                  onValueChange={(v) => setRows((xs) => xs.map((x) => (x.key === r.key ? { ...x, item_id: v, size_value: "" } : x)))}
                >
                  <SelectTrigger className="h-11" aria-label="Product">
                    <SelectValue placeholder="What do you need?" />
                  </SelectTrigger>
                  <SelectContent>
                    {(items.data ?? []).map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {productName(i.name, i.colour)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  {it?.is_sized ? (
                    opts?.options.length ? (
                      <Select
                        value={r.size_value || undefined}
                        onValueChange={(v) => setRows((xs) => xs.map((x) => (x.key === r.key ? { ...x, size_value: v } : x)))}
                      >
                        <SelectTrigger className="h-11" aria-label="Size">
                          <SelectValue placeholder="Size" />
                        </SelectTrigger>
                        <SelectContent>
                          {opts.options.map((s) => (
                            <SelectItem key={s} value={s}>
                              {s}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={r.size_value}
                        onChange={(e) => setRows((xs) => xs.map((x) => (x.key === r.key ? { ...x, size_value: e.target.value } : x)))}
                        placeholder="Size"
                        className="h-11"
                      />
                    )
                  ) : (
                    <div />
                  )}
                  <QtyStepper value={r.qty} onChange={(n) => setRows((xs) => xs.map((x) => (x.key === r.key ? { ...x, qty: n } : x)))} />
                </div>
                {rows.length > 1 && (
                  <button
                    type="button"
                    data-no-pill
                    onClick={() => setRows((xs) => xs.filter((x) => x.key !== r.key))}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                )}
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            onClick={() => setRows((xs) => [...xs, { key: nextRowKey(), item_id: "", size_value: "", qty: 1 }])}
          >
            <Plus className="h-4 w-4" /> Another item
          </Button>
          <div className="grid gap-1.5">
            <Label>Why?</Label>
            <Select value={reason || undefined} onValueChange={setReason}>
              <SelectTrigger className="h-11">
                <SelectValue placeholder="Pick a reason" />
              </SelectTrigger>
              <SelectContent>
                {REQUEST_REASONS.map((x) => (
                  <SelectItem key={x.value} value={x.value}>
                    {x.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Note {reason === "other" ? "" : "(optional)"}</Label>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Anything to add" />
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            size="lg"
            className="w-full rounded-full"
            disabled={!valid || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Send request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
