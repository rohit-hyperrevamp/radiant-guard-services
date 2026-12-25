// Client payments against an invoice (final invoice or arrears invoice) — owner 22-Dec: attach the payment
// proof, and the invoice shows "Paid — complete" once the money (plus TDS the client kept) covers the
// total, or when finance closes it on a short payment with a note.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type InvoicePayment = {
  id: string;
  final_invoice_id: string | null;
  arrears_invoice_id: string | null;
  unit_id: string | null;
  received_on: string;
  amount: number;
  tds: number;
  reference: string;
  proof_path: string;
  closes_invoice: boolean;
  note: string;
  created_at: string;
};

export type PaymentState = "unpaid" | "part" | "paid";
export type PaymentStatus = { state: PaymentState; received: number; tds: number; covered: number; due: number; lastOn: string | null };

const r2 = (n: number) => Math.round(n * 100) / 100;
/** One rupee of slack: banks and clients round. */
export const PAYMENT_TOLERANCE = 1;

export function paymentStatus(total: number, payments: Pick<InvoicePayment, "amount" | "tds" | "closes_invoice" | "received_on">[]): PaymentStatus {
  const received = r2(payments.reduce((s, p) => s + (Number(p.amount) || 0), 0));
  const tds = r2(payments.reduce((s, p) => s + (Number(p.tds) || 0), 0));
  const covered = r2(received + tds);
  const due = r2(Math.max(0, (Number(total) || 0) - covered));
  const closed = payments.some((p) => p.closes_invoice);
  const lastOn = payments.map((p) => p.received_on).sort().at(-1) ?? null;
  const state: PaymentState = !payments.length ? "unpaid" : closed || covered >= (Number(total) || 0) - PAYMENT_TOLERANCE ? "paid" : "part";
  return { state, received, tds, covered, due: state === "paid" ? 0 : due, lastOn };
}

/** How much a payment (money + TDS) is above what is still due; 0 inside the rupee of slack. */
export function overpaidBy(due: number, amount: number, tds: number): number {
  const over = r2((Number(amount) || 0) + (Number(tds) || 0) - (Number(due) || 0));
  return over > PAYMENT_TOLERANCE ? over : 0;
}

export const INVOICE_PAYMENTS_QK = "invoice-payments";

/** Payments of the given final invoices (register badges / invoice page). */
export function useInvoicePayments(opts: { finalIds?: string[]; arrearsIds?: string[] }) {
  const finalIds = [...new Set(opts.finalIds ?? [])].sort();
  const arrearsIds = [...new Set(opts.arrearsIds ?? [])].sort();
  return useQuery({
    queryKey: [INVOICE_PAYMENTS_QK, finalIds.join(","), arrearsIds.join(",")],
    enabled: finalIds.length > 0 || arrearsIds.length > 0,
    queryFn: async (): Promise<InvoicePayment[]> => {
      const out: InvoicePayment[] = [];
      const db = supabase as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
      for (let i = 0; i < finalIds.length; i += 200) {
        const { data, error } = await db.from("invoice_payments").select("*").in("final_invoice_id", finalIds.slice(i, i + 200));
        if (error) throw new Error(error.message);
        out.push(...((data ?? []) as InvoicePayment[]));
      }
      for (let i = 0; i < arrearsIds.length; i += 200) {
        const { data, error } = await db.from("invoice_payments").select("*").in("arrears_invoice_id", arrearsIds.slice(i, i + 200));
        if (error) throw new Error(error.message);
        out.push(...((data ?? []) as InvoicePayment[]));
      }
      return out.sort((a, b) => a.received_on.localeCompare(b.received_on));
    },
  });
}
