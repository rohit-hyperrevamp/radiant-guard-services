// "Payment from the client" on an invoice (final or arrears): record the money received with its proof;
// once it covers the total the invoice shows "Paid — complete" (the loop from invoice to money is closed).
import { FormField } from "@/components/FormField";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, CircleDollarSign, Loader2, Paperclip, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { openFileInViewer } from "@/components/FileViewer";
import { INVOICE_PAYMENTS_QK, overpaidBy, paymentStatus, useInvoicePayments, type InvoicePayment, type PaymentStatus } from "@/lib/invoice-payments";
import { logActivity } from "@/lib/activity-log";
import { ReopenRequest } from "@/components/ReopenRequest";
import { notifyApprovers } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const BUCKET = "invoice-payments";
/** "1,20,000.50" typed with commas or ₹ is read as the number it shows. */
const num = (v: string) => Number(v.replace(/[,\s₹]/g, ""));
const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d?: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { rpc: (fn: string, args?: Record<string, unknown>) => any };

/** Small pill for registers: Paid ✓ / Part paid / Payment pending. */
export function PaymentBadge({ status }: { status: PaymentStatus | null | undefined }) {
  if (!status) return null;
  if (status.state === "unpaid")
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
        Payment pending
      </span>
    );
  return status.state === "paid" ? (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
      <CheckCircle2 className="h-3 w-3" /> Paid
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
      Part paid · {money(status.due)} due
    </span>
  );
}

export function InvoicePaymentsCard({ finalInvoiceId, arrearsInvoiceId, invoiceNo, total, canEdit }: {
  finalInvoiceId?: string | null;
  arrearsInvoiceId?: string | null;
  invoiceNo: string;
  total: number;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const q = useInvoicePayments({ finalIds: finalInvoiceId ? [finalInvoiceId] : [], arrearsIds: arrearsInvoiceId ? [arrearsInvoiceId] : [] });
  const payments = q.data ?? [];
  const st = paymentStatus(total, payments);
  const [adding, setAdding] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: [INVOICE_PAYMENTS_QK] });

  async function openProof(p: InvoicePayment) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(p.proof_path, 300);
    if (error || !data?.signedUrl) return toast.error(error?.message ?? "Could not open the proof");
    const name = p.proof_path.split("/").pop() ?? "payment proof";
    if (!openFileInViewer({ url: data.signedUrl, name })) window.open(data.signedUrl, "_blank", "noopener");
  }
  return (
    <section data-testid="invoice-payments" className={cn("rounded-2xl border p-4", st.state === "paid" ? "border-emerald-500/50 bg-emerald-500/10" : "border-border bg-card")}>
      <div className="flex flex-wrap items-center gap-2">
        <CircleDollarSign className={cn("h-5 w-5", st.state === "paid" ? "text-emerald-600" : "text-muted-foreground")} />
        <div className="mr-auto">
          <div className="font-semibold">
            {st.state === "paid" ? "Paid — complete" : q.isPending ? "Checking payments…" : st.state === "part" ? `Part paid — ${money(st.due)} still due` : "Payment from the client"}
          </div>
          <div className="text-xs text-muted-foreground">
            {st.state === "paid"
              ? `Invoice ${invoiceNo} is closed: received ${money(st.received)}${st.tds ? ` + TDS ${money(st.tds)}` : ""}${st.lastOn ? ` · last on ${day(st.lastOn)}` : ""}.`
              : `Invoice ${invoiceNo} · total ${money(total)}. When the client pays, attach the proof here.`}
          </div>
        </div>
        {q.isError ? <Button size="sm" variant="outline" className="rounded-full" onClick={() => void q.refetch()}>Payments did not load · Retry</Button> : null}
        {canEdit && q.isSuccess && st.state !== "paid" ? (
          <Button size="sm" className="rounded-full" onClick={() => setAdding(true)}><Plus className="mr-1 h-4 w-4" /> Payment received</Button>
        ) : null}
      </div>
      {payments.length > 0 && (
        <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card text-sm">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium tabular-nums">{money(p.amount)}{p.tds ? <span className="text-muted-foreground"> + TDS {money(p.tds)}</span> : null}</div>
                <div className="truncate text-xs text-muted-foreground">{day(p.received_on)}{p.reference ? ` · ${p.reference}` : ""}{p.closes_invoice ? " · closed as fully paid" : ""}{p.note ? ` · ${p.note}` : ""}</div>
              </div>
              <Button size="sm" variant="outline" className="h-7 rounded-full text-xs" onClick={() => void openProof(p)}><Paperclip className="mr-1 h-3.5 w-3.5" /> Proof</Button>
              {canEdit ? (
                <ReopenRequest target="payment" unitId={p.unit_id} paymentId={p.id} label={`${money(p.amount)} received on ${day(p.received_on)}, invoice ${invoiceNo}`}
                  trigger={(open) => <Button size="sm" variant="ghost" className="h-7 rounded-full text-xs text-muted-foreground" onClick={open}>Undo</Button>} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {adding ? <RecordPaymentDialog finalInvoiceId={finalInvoiceId} arrearsInvoiceId={arrearsInvoiceId} invoiceNo={invoiceNo} due={st.due || total} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} /> : null}
    </section>
  );
}

function RecordPaymentDialog({ finalInvoiceId, arrearsInvoiceId, invoiceNo, due, onClose, onSaved }: {
  finalInvoiceId?: string | null; arrearsInvoiceId?: string | null; invoiceNo: string; due: number; onClose: () => void; onSaved: () => void;
}) {
  const [amount, setAmount] = useState(String(due));
  const [tds, setTds] = useState("0");
  const [on, setOn] = useState(todayIst());
  const [ref, setRef] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const covers = (num(amount) || 0) + (num(tds) || 0) >= due - 1;
  const over = overpaidBy(due, num(amount), num(tds));
  const [closeShort, setCloseShort] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!(num(amount) > 0)) return toast.error("Enter the amount received");
    if (!file) return toast.error("Attach the payment proof (bank statement, UTR screenshot, cheque)");
    if (!covers && closeShort && !note.trim()) return toast.error("Write why it is closed on a short payment");
    if (over && !note.trim()) return toast.error("More than the invoice: check the amount, or write why in the note");
    setBusy(true);
    const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80);
    const path = `payments/${finalInvoiceId ?? arrearsInvoiceId}/${Date.now()}-${safe}`;
    const up = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false });
    if (up.error) { setBusy(false); return toast.error(up.error.message); }
    const { data, error } = await db.rpc("invoice_payment_record", {
      _final_invoice: finalInvoiceId ?? null, _arrears_invoice: arrearsInvoiceId ?? null, _received_on: on,
      _amount: num(amount), _tds: num(tds) || 0, _reference: ref.trim(), _proof_path: path, _closes: covers ? false : closeShort, _note: note.trim(),
    });
    setBusy(false);
    if (error) { void supabase.storage.from(BUCKET).remove([path]); return toast.error(error.message); }
    void logActivity({ module: "Invoice", action: "create", entityType: "invoice_payments", entityId: String(data ?? ""), entityLabel: `Payment received · ${invoiceNo}`, details: { amount: num(amount), tds: num(tds) || 0, on } });
    if (covers || closeShort) {
      // Finance and leadership (Invoice approvers) hear that the invoice is closed.
      void notifyApprovers({
        moduleKey: "invoice", type: "invoice_paid", title: `Paid — complete · ${invoiceNo}`,
        message: `The client's payment for invoice ${invoiceNo} is complete.`, link: "/admin/invoice",
        entityType: "invoice_payments", entityId: String(data ?? ""),
      }).catch(() => undefined);
    }
    toast.success(covers || closeShort ? "Payment saved — invoice complete" : "Payment saved");
    onSaved();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Payment received</DialogTitle>
          <DialogDescription>Invoice {invoiceNo} · {money(due)} to receive</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Amount received" required htmlFor="pay-amt"><Input id="pay-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
            <FormField label="TDS kept by client" htmlFor="pay-tds"><Input id="pay-tds" inputMode="decimal" value={tds} onChange={(e) => setTds(e.target.value)} /></FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Received on" required htmlFor="pay-on"><Input id="pay-on" type="date" max={todayIst()} value={on} onChange={(e) => setOn(e.target.value)} /></FormField>
            <FormField label="UTR / cheque no." htmlFor="pay-ref"><Input id="pay-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. UTR 1234…" /></FormField>
          </div>
          <FormField label="Payment proof" required htmlFor="pay-proof">
            <label htmlFor="pay-proof" className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm hover:bg-muted/50">
              <Paperclip className="h-4 w-4" /> {file ? file.name : "Choose a PDF or photo"}
            </label>
            <input id="pay-proof" type="file" accept="application/pdf,image/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </FormField>
          {over ? (
            <div role="alert" className="rounded-lg bg-amber-500/10 p-2 text-sm text-amber-800 dark:text-amber-200">This is {money(over)} more than what is due ({money(due)}). Check the amount. If the client really paid more, write why in the note.</div>
          ) : covers ? (
            <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-2 text-sm text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" /> This covers the invoice — it will show as Paid, complete.</div>
          ) : (
            <label className="flex items-start gap-2 rounded-lg bg-muted/50 p-2 text-sm">
              <Checkbox checked={closeShort} onCheckedChange={(v) => setCloseShort(v === true)} className="mt-0.5" />
              <span>Client will not pay the rest — close this invoice as fully paid</span>
            </label>
          )}
          <FormField label="Note" required={over > 0 || (!covers && closeShort)} htmlFor="pay-note"><Input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></FormField>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button data-no-confirm="true" disabled={busy} onClick={() => void save()}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null} Save payment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
