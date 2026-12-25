// Dashboard card for finance and leadership (widget dashboard::w_invoice_payments, needs Invoice view):
// what is still to come after an invoice is generated — client payment pending / part paid / complete,
// and invoices whose real invoice copy is not attached yet. Reads the same rows as the invoice page.
import { useMemo, useState } from "react";
import { CardInfo } from "@/components/WhyHint";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleDollarSign, FileWarning } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/supabase-batch";
import { INVOICE_PAYMENTS_QK } from "@/lib/invoice-payments";
import { summariseInvoicePayments, type BoardInvoice, type BoardLink, type BoardPayment } from "@/lib/invoice-payment-board";
import { cn } from "@/lib/utils";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
type View = "pending" | "part" | "copy";

async function load() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as unknown as { from: (t: string) => any };
  const [invoices, links, payments, copies] = await Promise.all([
    fetchAllPages<BoardInvoice>((a, b) => db.from("final_invoices").select("id, invoice_no, party_name, total_value, invoice_date, part_key").order("id").range(a, b)),
    fetchAllPages<BoardLink>((a, b) => db.from("final_invoice_units").select("id, final_invoice_id, unit_id, period_start, period_end").order("id").range(a, b)),
    fetchAllPages<BoardPayment>((a, b) => db.from("invoice_payments").select("id, final_invoice_id, amount, tds, closes_invoice, received_on").not("final_invoice_id", "is", null).order("id").range(a, b)),
    fetchAllPages<{ unit_id: string; period_start: string; period_end: string }>((a, b) =>
      db.from("attendance_sheets").select("id, unit_id, period_start, period_end").not("tally_invoice_path", "is", null).neq("tally_invoice_path", "").order("id").range(a, b)),
  ]);
  return summariseInvoicePayments(invoices, links, payments, copies);
}

/** Shared by the dashboard card and the Morning brief, so both always show the same invoices. */
export function useInvoicePaymentBoard(enabled = true) {
  return useQuery({ queryKey: [INVOICE_PAYMENTS_QK, "board"], queryFn: load, enabled, staleTime: 60_000, refetchOnWindowFocus: true });
}

export function InvoicePaymentBoard() {
  const [view, setView] = useState<View>("pending");
  const [all, setAll] = useState(false);
  const q = useInvoicePaymentBoard();
  const s = q.data;
  const rows = useMemo(() => (s ? (view === "pending" ? s.unpaid : view === "part" ? s.part : s.copyMissing) : []), [s, view]);
  const shown = all ? rows : rows.slice(0, 6);
  const tiles: { key: View | null; label: string; value: number | undefined; note: string; tone: string }[] = [
    { key: "pending", label: "Payment pending", value: s?.unpaid.length, note: s ? `${money(s.unpaidDue)} to come` : "", tone: "text-amber-600" },
    { key: "part", label: "Part paid", value: s?.part.length, note: s ? `${money(s.partDue)} still due` : "", tone: "text-sky-600" },
    { key: "copy", label: "Real invoice not attached", value: s?.copyMissing.length, note: "Generated, copy pending", tone: "text-destructive" },
    { key: null, label: "Paid — complete", value: s?.paidCount, note: s ? `${money(s.paidAmount)} received` : "", tone: "text-emerald-600" },
  ];
  return (
    <section className="rounded-3xl border border-border/60 bg-card p-4 sm:p-5" data-invoice-payments>
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Invoices generated</p>
      <h3 className="mt-0.5 text-base font-semibold">Payment and paperwork pending<CardInfo k="invoice_payments" /></h3>
      {q.isError ? (
        <p className="mt-4 rounded-xl border border-dashed border-destructive/40 px-3 py-4 text-center text-xs text-destructive">
          Could not load the payments. <button type="button" className="font-semibold underline" onClick={() => void q.refetch()}>Try again</button>
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
            {tiles.map((t) => {
              const body = (
                <>
                  <span className="block text-xs text-muted-foreground">{t.label}</span>
                  <span className={cn("mt-1 block text-2xl font-semibold tabular-nums", t.tone)}>{t.value ?? "–"}</span>
                  <span className="block text-[11px] tabular-nums text-muted-foreground">{t.note}</span>
                </>
              );
              const box = "min-w-0 rounded-2xl border p-3 text-left";
              return t.key ? (
                <button key={t.label} type="button" data-panel aria-pressed={view === t.key} onClick={() => { setView(t.key as View); setAll(false); }}
                  className={cn(box, view === t.key ? "border-foreground/50 bg-muted/50" : "border-border/60 hover:bg-muted/40")}>{body}</button>
              ) : (
                <div key={t.label} className={cn(box, "border-emerald-500/30 bg-emerald-500/5")}>{body}</div>
              );
            })}
          </div>
          {s && rows.length === 0 ? (
            <p className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-dashed border-emerald-500/40 bg-emerald-500/5 px-3 py-4 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4" /> Nothing here.
            </p>
          ) : null}
          {shown.length > 0 && (
            <ul className="mt-3 divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
              {shown.map((r) => (
                <li key={r.id}>
                  <Link to="/admin/invoice/$unitId" params={{ unitId: r.unit_id }} search={{ start: r.period_start, end: r.period_end } as never}
                    className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted/50">
                    {view === "copy" ? <FileWarning className="h-4 w-4 shrink-0 text-destructive" /> : <CircleDollarSign className="h-4 w-4 shrink-0 text-amber-600" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium" title={r.party_name}>{r.party_name || r.invoice_no}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{r.invoice_no} · {day(r.invoice_date)}</span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{money(view === "copy" ? r.total : r.due)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {rows.length > 6 && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs font-medium text-primary hover:underline">
              {all ? "Show fewer" : `Show all ${rows.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
