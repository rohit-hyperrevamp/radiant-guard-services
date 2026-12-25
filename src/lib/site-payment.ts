import { supabase } from "@/integrations/supabase/client";
import { paymentStatus } from "@/lib/invoice-payments";

/** Is this site's month paid? One answer over every invoice (parts included) that covers it. */
export async function sitePayment(unitId: string, start: string, end: string): Promise<"none" | "unpaid" | "part" | "paid"> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as unknown as { from: (t: string) => any };
  const links = await db.from("final_invoice_units").select("final_invoice_id, part_key").eq("unit_id", unitId).eq("period_start", start).eq("period_end", end);
  if (links.error) throw links.error;
  const ids = [...new Set(((links.data ?? []) as { final_invoice_id: string }[]).map((l) => l.final_invoice_id))];
  if (!ids.length) return "none";
  const [inv, pay] = await Promise.all([
    db.from("final_invoices").select("id, total_value").in("id", ids),
    db.from("invoice_payments").select("final_invoice_id, amount, tds, closes_invoice, received_on").in("final_invoice_id", ids),
  ]);
  if (inv.error || pay.error) throw inv.error ?? pay.error;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const states = (inv.data as { id: string; total_value: number }[]).map((i) => paymentStatus(i.total_value, (pay.data as any[]).filter((p) => p.final_invoice_id === i.id)).state);
  if (states.every((s) => s === "paid")) return "paid";
  return states.some((s) => s !== "unpaid") ? "part" : "unpaid";
}
