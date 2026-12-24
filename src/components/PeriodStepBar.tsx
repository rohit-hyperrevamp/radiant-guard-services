// "Where is this month?" — one line on the attendance, payroll and invoice pages of a site: Attendance → Payroll →
// Invoice → Payment, each step opening its page. Rules in src/lib/period-steps.ts.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fetchPeriodStatuses, PERIOD_STATUS_QK } from "@/lib/period-status";
import { INVOICE_PAYMENTS_QK, paymentStatus } from "@/lib/invoice-payments";
import { periodSteps, type StepKey } from "@/lib/period-steps";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

async function sitePayment(unitId: string, start: string, end: string): Promise<"none" | "unpaid" | "part" | "paid"> {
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
  const states = (inv.data as { id: string; total_value: number }[]).map((i) => paymentStatus(i.total_value, (pay.data as any[]).filter((p) => p.final_invoice_id === i.id)).state);
  if (states.every((s) => s === "paid")) return "paid";
  return states.some((s) => s !== "unpaid") ? "part" : "unpaid";
}

export function PeriodStepBar({ unitId, start, end, current }: { unitId: string; start: string; end: string; current: StepKey }) {
  const { can } = useCurrentPermissions();
  const canInvoice = can("invoice");
  const ok = !!unitId && !!start && !!end;
  const statusQ = useQuery({ queryKey: [PERIOD_STATUS_QK, "step-bar", unitId, start, end], enabled: ok, staleTime: 15_000, refetchOnWindowFocus: true, queryFn: async () => (await fetchPeriodStatuses([unitId], start, end)).get(unitId) ?? null });
  const payQ = useQuery({ queryKey: [INVOICE_PAYMENTS_QK, "step-bar", unitId, start, end], enabled: ok && canInvoice, staleTime: 15_000, refetchOnWindowFocus: true, queryFn: () => sitePayment(unitId, start, end) });
  if (!ok || !statusQ.data || (canInvoice && !payQ.data)) return null;
  // A step the person has no access to is not shown (its status would read as "open").
  const steps = periodSteps(statusQ.data, payQ.data ?? "none").filter((s) => (s.key === "attendance" ? can("attendance") : s.key === "payroll" ? can("payroll") : canInvoice));
  if (steps.length < 2) return null;
  return (
    <nav aria-label="Steps for this month" data-period-steps className="overflow-x-auto rounded-2xl border border-border/60 bg-card px-2 py-1.5 print:hidden">
      <ol className="flex min-w-max items-center gap-1 sm:min-w-0">
        {steps.map((s, i) => {
          const here = s.key === current;
          const body = (
            <>
              <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
                s.state === "done" ? "bg-emerald-600 text-white" : s.state === "now" ? "border-2 border-amber-500 text-amber-600" : "border border-border text-muted-foreground")}>
                {s.state === "done" ? <Check className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <span className="min-w-0 text-left leading-tight">
                <span className="block text-[13px] font-medium">{s.label}</span>
                <span className="block whitespace-nowrap text-[11px] text-muted-foreground">{s.note}</span>
              </span>
            </>
          );
          const cls = cn("flex items-center gap-2 rounded-xl px-2.5 py-1.5", here ? "bg-muted" : "transition-colors hover:bg-muted/60");
          return (
            <li key={s.key} className="flex flex-1 items-center gap-1" aria-current={here ? "step" : undefined}>
              {i > 0 && <span aria-hidden className={cn("h-px w-4 shrink-0 sm:flex-1", steps[i - 1].state === "done" ? "bg-emerald-600/60" : "bg-border")} />}
              {here || s.key === "payment" && current === "invoice" ? <span className={cls}>{body}</span>
                : s.key === "attendance" ? <Link to="/admin/attendance/$unitId" params={{ unitId }} search={{ month: Number(end.slice(5, 7)) - 1, year: Number(end.slice(0, 4)), start, end }} className={cls}>{body}</Link>
                : <Link to={s.key === "payroll" ? "/admin/payroll/$unitId" : "/admin/invoice/$unitId"} params={{ unitId }} search={{ start, end }} className={cls}>{body}</Link>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
