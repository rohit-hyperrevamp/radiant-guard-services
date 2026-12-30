import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, Car, FileText, Images, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { CardInfo } from "@/components/WhyHint";
import { ProofPhotosButton } from "@/components/transport/ProofPhotos";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { pollMs } from "@/lib/device-perf";
import { expenseReport, fetchExpenseEntries, monthName, monthRange, reportMonths, sumAmount, type ExpenseDepartment, type Split } from "@/lib/expense-report";
import { errorText } from "@/lib/form-copy";
import { formatDate, formatMoney } from "@/lib/format";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";

const ICON = { Office: Building2, Transport: Car } as const;
const PAGE_OF = { Office: "/admin/expenses", Transport: "/admin/vehicles/expense-manager" } as const;

function useEntries(month: string) {
  const session = useHasSupabaseSession();
  const { can, canSub, isLoading } = useCurrentPermissions();
  const scope = {
    office: can("office_expenses"), transport: canSub("vehicles", "expense_manager"),
    service: canSub("vehicles", "service_manager"), insurance: canSub("vehicles", "insurance_manager"), fastag: canSub("vehicles", "fastag_manager"),
  };
  const [from, to] = monthRange(month);
  const q = useQuery({
    queryKey: ["expense-report", from, to, scope], enabled: session && !isLoading,
    queryFn: () => fetchExpenseEntries(from, to, scope), refetchInterval: () => pollMs(120_000),
  });
  const departments: ExpenseDepartment[] = [...(scope.office ? ["Office" as const] : []), ...(scope.transport ? ["Transport" as const] : [])];
  return { q, departments };
}

/** Leadership's expenses (widget `dashboard::w_expenses`): today and this month by department, and any month with its proofs. */
export function ExpensesCard() {
  const today = indiaDate();
  const { q, departments } = useEntries(today.slice(0, 7));
  const [open, setOpen] = useState(false);
  const month = q.data ?? [];
  const day = month.filter((r) => r.date === today);
  const money = (rows: { amount: number }[]) => (q.data ? formatMoney(sumAmount(rows)) : q.error ? "—" : "…");
  const waiting = month.filter((r) => r.waiting);
  return (
    <section aria-label="Expenses" className="min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[15px] font-medium"><ReceiptText className="h-4 w-4 text-accent" />Expenses<CardInfo k="expenses" /></h2>
        <Button size="sm" onClick={() => setOpen(true)}><FileText className="h-4 w-4" />Month report</Button>
      </header>
      <div className="grid grid-cols-2 gap-3">
        {([["Today", day], ["This month", month]] as const).map(([label, rows]) => (
          <div key={label} className="min-w-0 rounded-2xl bg-muted/60 p-3 sm:p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="truncate font-display text-xl font-semibold tabular-nums sm:text-3xl" title={money(rows)}>{money(rows)}</p>
          </div>
        ))}
      </div>
      <ul className="mt-2 divide-y divide-border">
        {departments.map((d) => {
          const Icon = ICON[d];
          return (
            <li key={d}>
              <Link to={PAGE_OF[d]} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 py-3 text-sm hover:bg-secondary/50 sm:grid-cols-[minmax(0,1fr)_9rem_9rem]">
                <span className="flex min-w-0 items-center gap-2 font-medium"><Icon className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{d}</span></span>
                <span className="text-right tabular-nums"><span className="block text-[11px] text-muted-foreground">Today</span>{money(day.filter((r) => r.department === d))}</span>
                <span className="text-right font-medium tabular-nums"><span className="block text-[11px] font-normal text-muted-foreground">This month</span>{money(month.filter((r) => r.department === d))}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {q.error ? <p role="alert" className="text-sm text-destructive">{errorText(q.error, "The expenses did not load.")}</p>
        : waiting.length > 0 && <p className="text-[13px] text-warning">{formatMoney(sumAmount(waiting))} of this waits for the transport manager's approval.</p>}
      {open && <MonthReport onClose={() => setOpen(false)} />}
    </section>
  );
}

const Bars = ({ title, rows, total, both }: { title: string; rows: Split[]; total: number; both: boolean }) => (
  <section className="min-w-0">
    <h3 className="mb-1 text-sm font-medium">{title}</h3>
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.key} className="text-sm">
          <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate">{both ? `${r.department}: ${r.label}` : r.label} <span className="text-xs text-muted-foreground">{r.count}</span></span><b className="shrink-0 font-medium tabular-nums">{formatMoney(r.amount)}</b></span>
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden><span className={cn("block h-full rounded-full", r.department === "Office" ? "bg-amber-500" : "bg-accent")} style={{ width: `${total ? Math.max(1, (r.amount / total) * 100) : 0}%` }} /></span>
        </li>
      ))}
    </ul>
  </section>
);

function MonthReport({ onClose }: { onClose: () => void }) {
  const today = indiaDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [department, setDepartment] = useState<ExpenseDepartment | "All">("All");
  const [saving, setSaving] = useState("");
  const { q, departments } = useEntries(month);
  const rows = (q.data ?? []).filter((r) => department === "All" || r.department === department);
  const report = expenseReport(rows);
  const download = async (includeProofs: boolean) => {
    setSaving(includeProofs ? "proofs" : "list");
    try {
      const { downloadProofRegisterPdf } = await import("@/lib/transport-history-pdf");
      await downloadProofRegisterPdf({
        module: "Expenses", title: `Expenses ${monthName(month)}`, subtitle: `${department === "All" ? "All departments" : department} · Total ${formatMoney(report.total)}`,
        fileName: `expenses-${month}${department === "All" ? "" : `-${department.toLowerCase()}`}${includeProofs ? "-with-proofs" : ""}.pdf`,
        summary: { head: ["Department", "Category", "Entries", "Amount"], rows: [...report.categories.map((c) => [c.department, c.label, String(c.count), formatMoney(c.amount)]), ["Total", "", String(report.count), formatMoney(report.total)]] },
        head: ["Date", "Department", "Category", "Details", "By", "Amount"], includeProofs,
        rows: rows.map((r) => ({ cells: [formatDate(r.date), r.department, r.category, r.what, r.by, `${formatMoney(r.amount)}${r.waiting ? " (waiting for approval)" : ""}`], caption: `${formatDate(r.date)} · ${r.category} · ${formatMoney(r.amount)}`, proofs: r.proofs })),
      });
    } catch (e) {
      toast.error(errorText(e, "The PDF could not be made. Try again."));
    } finally {
      setSaving("");
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92dvh] flex-col overflow-hidden sm:max-w-4xl" data-testid="expense-month-report">
        <DialogHeader>
          <DialogTitle>Expenses: {monthName(month)}</DialogTitle>
          <DialogDescription>Every recorded entry, once.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={month} onValueChange={setMonth}>
            <SelectTrigger aria-label="Month" className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>{reportMonths(today).map((m) => <SelectItem key={m} value={m}>{monthName(m)}</SelectItem>)}</SelectContent>
          </Select>
          {departments.length > 1 && (["All", ...departments] as const).map((d) => <Button key={d} size="sm" variant={department === d ? "default" : "outline"} aria-pressed={department === d} onClick={() => setDepartment(d)}>{d}</Button>)}
          <span className="flex flex-wrap gap-2 sm:ml-auto">
            <Button size="sm" variant="outline" disabled={!rows.length || !!saving} onClick={() => void download(false)}><FileText className="h-4 w-4" />{saving === "list" ? "Making…" : "PDF"}</Button>
            <Button size="sm" variant="outline" disabled={!rows.length || !!saving} onClick={() => void download(true)}><Images className="h-4 w-4" />{saving === "proofs" ? "Making…" : "PDF with proofs"}</Button>
          </span>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          {q.error ? <p role="alert" className="text-sm text-destructive">{errorText(q.error, "The expenses did not load.")}</p>
            : !q.data ? <p className="py-6 text-sm text-muted-foreground">Loading…</p>
            : !rows.length ? <p className="py-6 text-sm text-muted-foreground">No expense recorded in {monthName(month)}.</p> : (
            <>
              <div>
                <p className="text-xs text-muted-foreground">Total spent · {report.count} {report.count === 1 ? "entry" : "entries"}</p>
                <p className="font-display text-3xl font-semibold tabular-nums">{formatMoney(report.total)}</p>
                <p className="text-[13px] text-muted-foreground">{[report.waiting ? `${formatMoney(report.waiting)} waits for approval` : "", report.noProof ? `${report.noProof} without a proof` : "Every entry has a proof"].filter(Boolean).join(" · ")}</p>
              </div>
              <div className={cn("grid grid-cols-1 gap-6", department === "All" && departments.length > 1 && "md:grid-cols-2")}>
                {department === "All" && departments.length > 1 && <Bars title="By department" rows={report.departments} total={report.total} both={false} />}
                <Bars title="By category" rows={report.categories} total={report.total} both={department === "All" && departments.length > 1} />
              </div>
              <section>
                <h3 className="mb-1 text-sm font-medium">Entries</h3>
                <ul className="divide-y divide-border text-sm">
                  {rows.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium" title={r.what}>{r.what || r.category}</p>
                        <p className="text-xs text-muted-foreground">{[formatDate(r.date), r.department, r.category, r.by, r.waiting && "Waiting for approval"].filter(Boolean).join(" · ")}</p>
                      </div>
                      <b className="shrink-0 font-medium tabular-nums">{formatMoney(r.amount)}</b>
                      <ProofPhotosButton proofs={r.proofs} title={`${r.category} · ${formatDate(r.date)}`} empty="No proof" />
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
