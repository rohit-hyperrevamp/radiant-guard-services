// "Where is this month?" — one line on the attendance, payroll and invoice pages of a site: Attendance → Payroll →
// Invoice → Payment, each step opening its page. Rules in src/lib/period-steps.ts.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { fetchPeriodStatuses, PERIOD_STATUS_QK } from "@/lib/period-status";
import { INVOICE_PAYMENTS_QK } from "@/lib/invoice-payments";
import { sitePayment } from "@/lib/site-payment";
import { periodSteps, type StepKey } from "@/lib/period-steps";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export function PeriodStepBar({ unitId, start, end, current, billed = true }: { unitId: string; start: string; end: string; current: StepKey; /** False at our own offices: attendance and payroll only. */ billed?: boolean }) {
  const { can } = useCurrentPermissions();
  const canInvoice = billed && can("invoice");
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
