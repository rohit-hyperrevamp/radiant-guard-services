import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Coffee, NotebookPen, Plus, ReceiptText } from "lucide-react";
import { ExpenseStatusPill } from "@/components/office-expenses/ExpenseView";
import { Button } from "@/components/ui/button";
import { CardInfo } from "@/components/WhyHint";
import { pollMs } from "@/lib/device-perf";
import { formatDate, formatMoney } from "@/lib/format";
import { byLabel, expenseRange, expenseTotals, fetchExpenses, itemsText, OFFICE_EXPENSE_QK } from "@/lib/office-expenses";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { indiaDate } from "@/lib/work-location";

/** Office expenses on a dashboard (widget `dashboard::w_office_expenses`): this month by type, open orders first, who made each. */
export function OfficeExpensesCard() {
  const session = useHasSupabaseSession();
  const [from, to] = expenseRange("month", indiaDate(), "", "");
  const q = useQuery({ queryKey: [...OFFICE_EXPENSE_QK, "list", from, to], queryFn: () => fetchExpenses(from, to), enabled: session, refetchInterval: () => pollMs(60_000) });
  const totals = expenseTotals(q.data?.rows ?? []);
  const rows = [...(q.data?.rows ?? [])].filter((r) => r.status !== "cancelled").sort((a, b) => Number(b.status === "ordered") - Number(a.status === "ordered")).slice(0, 5);
  const share = totals.total ? (totals.byCategory.stationery / totals.total) * 100 : 0;
  const parts = [
    { key: "stationery" as const, label: "Stationery", icon: NotebookPen, dot: "bg-accent" },
    { key: "pantry" as const, label: "Pantry", icon: Coffee, dot: "bg-amber-500" },
  ];
  return (
    <section aria-label="Office expenses" className="@container min-w-0 overflow-hidden rounded-[var(--r-card)] bg-card">
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
        <h2 className="flex min-w-0 items-center gap-2 text-[15px] font-medium"><ReceiptText className="h-4 w-4 shrink-0 text-accent" /><span className="truncate">Office expenses</span><CardInfo k="office_expenses" /></h2>
        <div className="flex items-center gap-3">
          {q.data?.can_add && <Button asChild size="sm"><Link to="/admin/expenses" search={{ add: 1 }}><Plus className="h-4 w-4" />Add expense</Link></Button>}
          <Link to="/admin/expenses" className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-accent hover:underline">Open all<ArrowRight className="h-3.5 w-3.5" /></Link>
        </div>
      </header>
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 px-4 pb-4 sm:px-5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Spent this month</p>
          <p className="font-display text-3xl font-semibold tabular-nums">{q.data ? formatMoney(totals.total) : "…"}</p>
          <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            {totals.total > 0 && <><span className="rounded-full bg-accent" style={{ width: `${share}%` }} /><span className="flex-1 rounded-full bg-amber-500" /></>}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {parts.map((p) => (
              <Link key={p.key} to="/admin/expenses" search={{ category: p.key }} data-panel="true" className="min-w-0 rounded-2xl bg-muted/60 p-3 transition-colors hover:bg-muted">
                <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><span className={`h-2 w-2 rounded-full ${p.dot}`} /><p.icon className="h-3.5 w-3.5" />{p.label}</span>
                <b className="mt-1 block truncate text-lg font-semibold tabular-nums">{q.data ? formatMoney(totals.byCategory[p.key]) : "…"}</b>
              </Link>
            ))}
          </div>
          <Link to="/admin/expenses" search={{ status: "ordered" }} className={`mt-2 inline-flex min-h-9 items-center text-[13px] hover:underline ${totals.pending ? "font-medium text-warning" : "text-muted-foreground"}`}>
            {!q.data ? "" : totals.pending ? `${totals.pending} ${totals.pending === 1 ? "order is" : "orders are"} waiting for the bill` : "No bill is pending"}
          </Link>
        </div>
        <ul className="min-w-0 divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to="/admin/expenses" search={{ open: r.id }} className="flex min-w-0 items-center gap-3 rounded-xl py-2.5 transition-colors hover:bg-secondary">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft text-accent">{r.category === "pantry" ? <Coffee className="h-4 w-4" /> : <NotebookPen className="h-4 w-4" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{itemsText(r.items)}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[r.mine ? null : byLabel(r), r.vendor_name, formatDate(r.order_date)].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 text-right">{r.status === "closed" ? <b className="text-sm font-semibold tabular-nums">{formatMoney(r.amount)}</b> : <ExpenseStatusPill x={r} />}</span>
              </Link>
            </li>
          ))}
          {!rows.length && <li className="py-6 text-sm text-muted-foreground">{q.error ? "Expenses could not be loaded." : !q.data ? "Loading…" : "No expense this month."}</li>}
        </ul>
      </div>
    </section>
  );
}
