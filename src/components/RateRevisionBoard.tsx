import { ReadFailed } from "@/components/ReadFailed";
// Dashboard card "Rate revisions & arrears" (widget dashboard::w_rate_revisions, owner 22-Dec):
//  • In progress — every open rate revision with its stage and one "Open" button (continues where it stopped).
//  • Arrears to settle — clients with arrears from backdated revisions; "Settle" opens one simple screen:
//    client arrears → Arrears invoice now | Add to next invoice; staff arrears → Paid separately | Add to next payroll.
//    One way each: choosing one locks the other (database status).
import { useEffect, useState } from "react";
import { CardInfo } from "@/components/WhyHint";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, FileText, Loader2, Plus, Receipt, TrendingUp, Undo2, Wallet } from "lucide-react";
import { pollMs } from "@/lib/device-perf";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PayArrearsPanel, PAY_ARREARS_QK, usePayArrears } from "@/components/PayArrearsPanel";
import { ARREARS_INVOICES_QK, ArrearsInvoiceDialog, useSupplyFor, type ArrearsInvoice } from "@/components/ArrearsInvoice";
import { PaymentBadge } from "@/components/InvoicePayments";
import { paymentStatus, useInvoicePayments } from "@/lib/invoice-payments";
import { revisionStage, type BoardArrears, type BoardRevision } from "@/lib/rate-revision-board";
import type { ArrearsRow } from "@/lib/rate-arrears";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { logActivity } from "@/lib/activity-log";
import { cn } from "@/lib/utils";
import { useKeptHeight } from "@/lib/kept-height";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };
export const BOARD_QK = "rate-revision-board";
const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export function RateRevisionBoard({ openArrears }: { openArrears?: string | null }) {
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: [BOARD_QK],
    enabled: session,
    refetchInterval: () => pollMs(60_000),
    queryFn: async (): Promise<{ revisions: BoardRevision[]; arrears: BoardArrears[] }> => {
      const { data, error } = await db.rpc("rate_revision_board");
      if (error) throw new Error(error.message);
      return (data ?? { revisions: [], arrears: [] }) as { revisions: BoardRevision[]; arrears: BoardArrears[] };
    },
  });
  const navigate = useNavigate();
  const [settle, setSettle] = useState<BoardArrears | null>(null);
  const revisions = q.data?.revisions ?? [];
  const arrears = q.data?.arrears ?? [];
  // Notification link /admin/dashboard?arrears=<unit> opens that client's screen straight away.
  useEffect(() => {
    if (!openArrears || !q.data) return;
    const hit = arrears.find((a) => a.unit_id === openArrears) ?? (openArrears === "1" ? arrears[0] : undefined);
    if (hit) setSettle(hit);
    document.getElementById("rate-revision-board")?.scrollIntoView({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openArrears, !!q.data]);
  const empty = !revisions.length && !arrears.length;
  const kept = useKeptHeight("rate-revisions", 0, !!q.data && empty);
  // Its place is kept only where it was showing last time; most people have nothing here.
  if (q.isLoading && kept.height) return <section aria-busy="true" style={{ height: kept.height }} className="rounded-3xl border border-border bg-card shadow-sm" />;
  if (empty) return null;

  return (
    <section ref={kept.ref} id="rate-revision-board" data-testid="rate-revision-board" className="rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/15 text-amber-600"><TrendingUp className="h-5 w-5" /></span>
        <div>
          <h2 className="text-base font-semibold">Rate revisions & arrears<CardInfo k="rate_revisions" /></h2>
          <p className="text-xs text-muted-foreground">{revisions.length} in progress · {arrears.length} {arrears.length === 1 ? "client" : "clients"} with arrears to settle</p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">In progress</div>
          {revisions.length === 0 ? <p className="rounded-xl bg-muted/40 p-3 text-sm text-muted-foreground">No rate revision is open.</p> : (
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {revisions.map((r) => {
                const st = revisionStage(r.status, r.mine, r.sent_back);
                return (
                  <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium" title={r.unit_name}>{r.unit_name}</div>
                      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <span className={cn("shrink-0 rounded-full px-2 py-0.5 font-semibold", st.tone === "you" ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-muted text-foreground/70")}>{st.label}</span>
                        <span className="truncate">{[r.unit_code, r.by].filter(Boolean).join(" · ")}</span>
                      </div>
                    </div>
                    <Button size="sm" variant={st.tone === "you" ? "default" : "outline"} className="h-8 shrink-0 rounded-full"
                      onClick={() => void navigate({ to: "/admin/sales/clients/$unitId", params: { unitId: r.unit_id }, search: { contract: r.contract_id, ...(r.status === "drafting" && r.mine ? { revise: true } : {}) } as never })}>
                      {st.action} <ArrowRight className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Arrears to settle</div>
          {arrears.length === 0 ? <p className="rounded-xl bg-muted/40 p-3 text-sm text-muted-foreground">Nothing to settle.</p> : (
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {arrears.map((a) => (
                <li key={a.unit_id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium" title={a.unit_name}>{a.unit_name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {[
                        a.client_pending ? `Bill client ${money(a.client_pending)}` : null,
                        a.staff_pending ? `Pay ${a.staff_pending_people} staff ${money(a.staff_pending)}` : null,
                        a.invoices_unpaid ? `${a.invoices_unpaid} arrears invoice${a.invoices_unpaid === 1 ? "" : "s"} unpaid` : null,
                        a.client_next ? `On next invoice ${money(a.client_next)}` : null,
                        a.staff_next ? `On next payroll ${money(a.staff_next)}` : null,
                      ].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <Button size="sm" variant={a.client_pending || a.staff_pending ? "default" : "outline"} className="h-8 shrink-0 rounded-full" onClick={() => setSettle(a)}>
                    {a.client_pending || a.staff_pending ? "Settle" : "View"} <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {settle ? <ArrearsSettleDialog unitId={settle.unit_id} unitName={settle.unit_name} onClose={() => setSettle(null)} /> : null}
    </section>
  );
}

/** One client's arrears on one screen: what the client owes, what staff are owed, and the two ways for each. */
export function ArrearsSettleDialog({ unitId, unitName, onClose }: { unitId: string; unitName: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { can } = useCurrentPermissions();
  const canInvoice = can("invoice", "edit");
  const canPay = can("payroll", "edit");
  const sup = useSupplyFor(unitId);
  const [busy, setBusy] = useState<string | null>(null);
  const [openInvoice, setOpenInvoice] = useState<string | null>(null);
  const arrQ = useQuery({
    queryKey: ["contract-rate-arrears", unitId, "settle"],
    queryFn: async (): Promise<ArrearsRow[]> => {
      const { data, error } = await db.from("contract_rate_arrears").select("*").eq("unit_id", unitId).order("period_start");
      if (error) throw new Error(error.message);
      return (data ?? []) as ArrearsRow[];
    },
  });
  const invQ = useQuery({
    queryKey: [ARREARS_INVOICES_QK, "unit", unitId],
    queryFn: async (): Promise<ArrearsInvoice[]> => {
      const { data, error } = await db.from("arrears_invoices").select("*").eq("unit_id", unitId).order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as ArrearsInvoice[];
    },
  });
  const invoices = invQ.data ?? [];
  const payQ = useInvoicePayments({ arrearsIds: invoices.filter((i) => i.status === "issued").map((i) => i.id) });
  const rows = arrQ.data ?? [];
  const pending = rows.filter((r) => r.status === "pending");
  const added = rows.filter((r) => r.status === "added");
  const pendingTotal = pending.reduce((s, r) => s + Number(r.amount), 0);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["contract-rate-arrears"] });
    void qc.invalidateQueries({ queryKey: [ARREARS_INVOICES_QK] });
    void qc.invalidateQueries({ queryKey: [BOARD_QK] });
    void qc.invalidateQueries({ queryKey: [PAY_ARREARS_QK] });
    void qc.invalidateQueries({ queryKey: ["invoice-extra-charges"] });
  };

  async function invoiceNow() {
    setBusy("invoice");
    const { data, error } = await db.rpc("arrears_make_invoice", { _ids: pending.map((r) => r.id), _intra_state: sup.intraState });
    setBusy(null);
    refresh();
    if (error) return toast.error(error.message);
    void logActivity({ module: "Invoice", action: "create", entityType: "arrears_invoices", entityId: String(data ?? ""), entityLabel: `Arrears invoice · ${unitName}`, details: { total: pendingTotal } });
    toast.success("Arrears invoice made — print it and send it to the client");
    setOpenInvoice(String(data));
  }
  async function nextInvoice() {
    setBusy("next");
    const { data, error } = await db.rpc("arrears_add_to_next_invoice", { _ids: pending.map((r) => r.id) });
    setBusy(null);
    refresh();
    if (error) return toast.error(error.message);
    void logActivity({ module: "Invoice", action: "update", entityType: "contract_rate_arrears", entityId: unitId, entityLabel: `Arrears added to next invoice · ${unitName}`, details: { count: data, total: pendingTotal } });
    toast.success("Added to the next invoice as an arrears line");
  }
  async function takeOff(r: ArrearsRow) {
    const { error } = await db.rpc("arrears_remove_from_invoice", { _id: r.id });
    refresh();
    if (error) return toast.error(error.message);
    toast.success("Taken off that invoice — pending again");
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-record-view="" className="max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Arrears · {unitName}</DialogTitle>
          <DialogDescription>A higher rate was approved for days already invoiced and paid. Settle each side one way — the other way locks.</DialogDescription>
        </DialogHeader>

        <section className="rounded-2xl border-2 border-sky-500/40 p-4">
          <div className="flex items-center gap-2 font-semibold"><Receipt className="h-5 w-5 text-sky-600" /> 1. Client pays the difference</div>
          {arrQ.isLoading ? <div className="py-3 text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" /> Loading…</div> : arrQ.error ? <ReadFailed what="The arrears" onRetry={() => void arrQ.refetch()} /> : pending.length > 0 ? (
            <>
              <ul className="mt-2 divide-y divide-border rounded-xl border border-border text-sm">
                {pending.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 px-3 py-2">
                    <span className="flex-1">{day(r.period_start)} – {day(r.period_end)}{r.role_label ? ` · ${r.role_label}` : ""}</span>
                    <b className="tabular-nums">{money(r.amount)}</b>
                  </li>
                ))}
                <li className="flex justify-between px-3 py-2 font-semibold"><span>Total (before GST)</span><span className="tabular-nums">{money(pendingTotal)}</span></li>
              </ul>
              {canInvoice ? (
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <ChoiceButton icon={FileText} title="Arrears invoice now" text="A separate invoice with its own number. Print it and send it to the client." busy={busy === "invoice"} disabled={!!busy || !sup.ready || pendingTotal <= 0} onClick={() => void invoiceNow()} />
                  <ChoiceButton icon={Plus} title="Add to next invoice" text="Goes on the client's next monthly invoice as an arrears line." busy={busy === "next"} disabled={!!busy} onClick={() => void nextInvoice()} />
                </div>
              ) : <p className="mt-2 text-xs text-muted-foreground">Finance (Invoice edit) settles these.</p>}
            </>
          ) : <p className="mt-2 text-sm text-muted-foreground">Nothing left to bill.</p>}

          {(added.length > 0 || invoices.length > 0) && (
            <ul className="mt-3 space-y-1.5 text-sm">
              {added.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-sky-500/10 px-3 py-2">
                  <CheckCircle2 className="h-4 w-4 text-sky-600" />
                  <span className="flex-1">{day(r.period_start)} – {day(r.period_end)}{r.role_label ? ` · ${r.role_label}` : ""} · on the invoice of {day(r.billed_period_start)} – {day(r.billed_period_end)}</span>
                  <b className="tabular-nums">{money(r.amount)}</b>
                  <Link to="/admin/invoice/$unitId" params={{ unitId }} search={{ start: r.billed_period_start, end: r.billed_period_end } as never} className="text-xs font-medium text-primary hover:underline">Open invoice</Link>
                  {canInvoice ? <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => void takeOff(r)}><Undo2 className="mr-1 h-3.5 w-3.5" /> Take off</Button> : null}
                </li>
              ))}
              {invoices.map((i) => {
                const st = i.status === "issued" ? paymentStatus(Number(i.total), (payQ.data ?? []).filter((p) => p.arrears_invoice_id === i.id)) : null;
                return (
                  <li key={i.id} className={cn("flex flex-wrap items-center gap-2 rounded-xl px-3 py-2", i.status === "cancelled" ? "bg-muted/50 text-muted-foreground line-through" : "bg-sky-500/10")}>
                    <FileText className="h-4 w-4 text-sky-600" />
                    <span className="flex-1">Arrears invoice <b>{i.invoice_no}</b> · {day(i.invoice_date)}</span>
                    <b className="tabular-nums">{money(Number(i.total))}</b>
                    <PaymentBadge status={st} />
                    <Button size="sm" variant="outline" className="h-7 rounded-full text-xs" onClick={() => setOpenInvoice(i.id)}>View · PDF · Payment</Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border-2 border-emerald-500/40 p-4">
          <div className="mb-2 flex items-center gap-2 font-semibold"><Wallet className="h-5 w-5 text-emerald-600" /> 2. Staff get the difference</div>
          <PayArrearsPanel unitId={unitId} periodStart="9999-12-31" canPay={canPay} />
          <StaffEmptyNote unitId={unitId} />
        </section>

        <DialogFooter><Button variant="outline" onClick={onClose}>Done</Button></DialogFooter>
        {openInvoice ? <ArrearsInvoiceDialog invoiceId={openInvoice} onClose={() => { setOpenInvoice(null); refresh(); }} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function StaffEmptyNote({ unitId }: { unitId: string }) {
  const q = usePayArrears(unitId);
  if (q.isLoading || (q.data ?? []).length > 0) return null;
  return <p className="text-sm text-muted-foreground">No staff arrears (the new rate gives staff nothing extra, or a lower rate never recovers pay).</p>;
}

function ChoiceButton({ icon: Icon, title, text, busy, disabled, onClick }: {
  icon: React.ComponentType<{ className?: string }>; title: string; text: string; busy: boolean; disabled: boolean; onClick: () => void;
}) {
  return (
    <button type="button" data-no-confirm="true" disabled={disabled} onClick={onClick}
      className="flex items-start gap-3 rounded-xl border-2 border-border bg-card p-3 text-left transition hover:border-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-60">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}</span>
      <span><span className="block font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{text}</span></span>
    </button>
  );
}
