import { paymentStatus } from "@/lib/invoice-payments";

export type BoardInvoice = { id: string; invoice_no: string; party_name: string | null; total_value: number | null; invoice_date: string; part_key: string | null };
export type BoardLink = { final_invoice_id: string; unit_id: string; period_start: string; period_end: string };
export type BoardPayment = { final_invoice_id: string; amount: number; tds: number; closes_invoice: boolean; received_on: string };
export type BoardRow = { id: string; invoice_no: string; party_name: string; invoice_date: string; total: number; due: number; unit_id: string; period_start: string; period_end: string };

/**
 * Generated invoices by what is still pending. A reopened invoice has no sites linked, so it is not counted;
 * the real invoice copy is expected on the main invoice of every site it covers. Oldest first.
 */
export function summariseInvoicePayments(
  invoices: BoardInvoice[],
  links: BoardLink[],
  payments: BoardPayment[],
  copies: { unit_id: string; period_start: string; period_end: string }[],
) {
  const key = (r: { unit_id: string; period_start: string; period_end: string }) => `${r.unit_id}|${r.period_start}|${r.period_end}`;
  const attached = new Set(copies.map(key));
  const sites = new Map<string, BoardLink[]>();
  for (const l of links) sites.set(l.final_invoice_id, [...(sites.get(l.final_invoice_id) ?? []), l]);
  const paid = new Map<string, BoardPayment[]>();
  for (const p of payments) paid.set(p.final_invoice_id, [...(paid.get(p.final_invoice_id) ?? []), p]);
  const out = { unpaid: [] as BoardRow[], part: [] as BoardRow[], copyMissing: [] as BoardRow[], paidCount: 0, paidAmount: 0, unpaidDue: 0, partDue: 0 };
  for (const f of [...invoices].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.invoice_no.localeCompare(b.invoice_no))) {
    const own = sites.get(f.id);
    if (!own?.length) continue;
    const total = Number(f.total_value) || 0;
    const st = paymentStatus(total, paid.get(f.id) ?? []);
    const missing = (f.part_key ?? "main") === "main" ? own.find((l) => !attached.has(key(l))) : undefined;
    const at = missing ?? own[0];
    const row: BoardRow = { id: f.id, invoice_no: f.invoice_no, party_name: f.party_name ?? "", invoice_date: f.invoice_date, total, due: st.due, unit_id: at.unit_id, period_start: at.period_start, period_end: at.period_end };
    if (missing) out.copyMissing.push(row);
    if (st.state === "paid") { out.paidCount++; out.paidAmount += st.received; }
    else if (st.state === "part") { out.part.push(row); out.partDue += st.due; }
    else { out.unpaid.push(row); out.unpaidDue += st.due; }
  }
  return out;
}
