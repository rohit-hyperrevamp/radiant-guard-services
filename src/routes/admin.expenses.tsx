import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Coffee, Download, Eye, Mail, NotebookPen, Pencil, Plus, Receipt, ReceiptText, UserCog, Wallet } from "lucide-react";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { BillDialog } from "@/components/office-expenses/BillDialog";
import { HandlersDialog } from "@/components/office-expenses/HandlersDialog";
import { ExpenseStatusPill, ExpenseView } from "@/components/office-expenses/ExpenseView";
import { OrderDialog, SendOrderDialog } from "@/components/office-expenses/OrderDialog";
import { TransportCostTabs } from "@/components/transport/expenses/TransportCostTabs";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadCsv } from "@/lib/csv-export";
import { pollMs } from "@/lib/device-perf";
import { errorText } from "@/lib/form-copy";
import { formatDate, formatMoney } from "@/lib/format";
import { MY_PENDING_QK } from "@/lib/my-pending";
import {
  byLabel, categoryLabel, EXPENSE_CATEGORIES, EXPENSE_PERIODS, expenseRange, expenseTotals, fetchExpenses, fetchHandlers, itemsText, OFFICE_EXPENSE_QK, STATUS_LABEL, VIA_LABEL,
  type ExpensePeriod, type ExpenseStatus, type OfficeExpense,
} from "@/lib/office-expenses";
import { useCurrentPermissions } from "@/lib/rbac";
import { rankBySearch } from "@/lib/search-match";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { indiaDate } from "@/lib/work-location";

type Search = { open?: string; add?: number; status?: string; category?: string };
export const Route = createFileRoute("/admin/expenses")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    open: typeof s.open === "string" ? s.open : undefined,
    add: Number(s.add) === 1 ? 1 : undefined,
    status: typeof s.status === "string" ? s.status : undefined,
    category: typeof s.category === "string" ? s.category : undefined,
  }),
  head: () => ({ meta: [
    { title: "Office Expenses | Radiant Guard Services" },
    { name: "description", content: "Stationery and pantry orders with their bills." },
  ] }),
  component: OfficeExpensesPage,
});

type Showing = { mode: "view" | "send" | "bill" | "edit"; id: string } | { mode: "add" | "handlers" } | null;

function OfficeExpensesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const { canExport, canSub, isLoading: permsLoading } = useCurrentPermissions();
  const today = indiaDate();
  const [period, setPeriod] = useSessionState<ExpensePeriod>("office-expenses:period", "month");
  const [from, setFrom] = useSessionState("office-expenses:from", today);
  const [to, setTo] = useSessionState("office-expenses:to", today);
  const [status, setStatus] = useState(search.status ?? "all");
  const category = search.category ?? "all";
  const setCategory = (c: string) => void navigate({ search: c === "all" ? { status: "all" } : { category: c }, replace: true });
  const [person, setPerson] = useState("all");
  const [text, setText] = useState("");
  const words = useDeferredValue(text);
  const [showing, setShowing] = useState<Showing>(null);

  // A notice or a dashboard row opens its own expense, whatever its date.
  const [start, end] = search.open ? [null, null] : expenseRange(period, today, from, to);
  const q = useQuery({ queryKey: [...OFFICE_EXPENSE_QK, "list", start, end], queryFn: () => fetchExpenses(start, end), enabled: session, placeholderData: (old) => old, refetchInterval: () => pollMs(60_000) });
  const rows = useMemo(() => q.data?.rows ?? [], [q.data]);
  const handlers = useQuery({ queryKey: [...OFFICE_EXPENSE_QK, "handlers"], queryFn: fetchHandlers, enabled: session, staleTime: 60_000 });
  const canAdd = q.data?.can_add === true;
  // People who see vehicle costs too have one joint list ("All expenses"); this page is then its Stationery and Pantry tabs.
  const joint = !permsLoading && canSub("vehicles", "expense_manager");
  const plain = !search.open && !search.add && !search.status && !search.category && !showing;
  useEffect(() => { if (joint && plain) void navigate({ to: "/admin/vehicles/expense-manager", replace: true }); }, [joint, plain, navigate]);

  useEffect(() => {
    if (search.add && canAdd) { setShowing({ mode: "add" }); void navigate({ search: { status: "all" }, replace: true }); }
  }, [search.add, canAdd, navigate]);
  useEffect(() => { if (search.open) setShowing({ mode: "view", id: search.open }); }, [search.open]);
  const close = () => { setShowing(null); if (search.open) void navigate({ search: { status: "all" }, replace: true }); };
  const refresh = () => { void qc.invalidateQueries({ queryKey: OFFICE_EXPENSE_QK }); void qc.invalidateQueries({ queryKey: MY_PENDING_QK }); };

  const totals = useMemo(() => expenseTotals(rows), [rows]);
  const people = useMemo(() => [...new Map(rows.map((r) => [r.by_id, byLabel(r)]))], [rows]);
  // An order waiting for its bill stays on the list outside the dates too; everything else follows the dates.
  const scoped = useMemo(() => rows.filter((r) => (r.in_range || r.status === "ordered" || r.status === "draft") && (category === "all" || r.category === category) && (person === "all" || r.by_id === person)), [rows, category, person]);
  const shown = useMemo(
    () => rankBySearch(scoped.filter((r) => status === "all" || r.status === status), words, (r) => [r.order_no, r.vendor_name, itemsText(r.items), r.by_name, r.by_code, categoryLabel(r.category), r.bill_no, r.note]),
    [scoped, status, words],
  );
  const pg = usePagination(shown);
  const count = (s: ExpenseStatus) => scoped.filter((r) => r.status === s).length;
  const money = (n: number) => (q.data ? formatMoney(n) : "…");
  const periodLabel = EXPENSE_PERIODS.find((p) => p.value === period)?.label ?? "";
  const current = showing && "id" in showing ? rows.find((r) => r.id === showing.id) : undefined;

  const exportRows = () => downloadCsv(
    "office-expenses",
    shown.map((r) => ({
      date: formatDate(r.order_date), order: r.order_no, category: categoryLabel(r.category), items: itemsText(r.items), vendor: r.vendor_name, by: r.by_name, department: r.by_department ?? "",
      status: STATUS_LABEL[r.status], amount: r.amount ?? "", bill: r.bill_no, billDate: r.bill_date ? formatDate(r.bill_date) : "", files: r.bill_files.length,
      added: formatDate(r.created_at, true), sent: r.sent_at ? formatDate(r.sent_at, true) : "", how: r.sent_via ? VIA_LABEL[r.sent_via] : "", closed: r.closed_at ? formatDate(r.closed_at, true) : "", note: r.note,
    })),
    [
      { key: "date", header: "Date" }, { key: "order", header: "Order no." }, { key: "category", header: "Category" }, { key: "items", header: "Items" }, { key: "vendor", header: "Vendor" },
      { key: "by", header: "By" }, { key: "department", header: "Department" }, { key: "status", header: "Status" }, { key: "amount", header: "Amount (₹)" }, { key: "bill", header: "Bill no." },
      { key: "billDate", header: "Bill date" }, { key: "files", header: "Bill files" }, { key: "added", header: "Added at" }, { key: "sent", header: "Sent at" }, { key: "how", header: "Sent how" }, { key: "closed", header: "Bill attached at" }, { key: "note", header: "Note" },
    ],
  );

  const action = (r: OfficeExpense) => r.can_act && r.status === "ordered" ? { label: "Attach bill", icon: Receipt, mode: "bill" as const }
    : r.can_act && r.status === "draft" ? { label: "Send", icon: Mail, mode: "send" as const } : { label: "View", icon: Eye, mode: "view" as const };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Expenses"
        description="Stationery and pantry orders. An order stays open until its bill is attached."
        icon={ReceiptText}
        primaryAction={canAdd ? { label: "Add expense", icon: Plus, onClick: () => setShowing({ mode: "add" }) } : undefined}
        actions={
          <>
            {handlers.data?.can_manage && <Button variant="outline" className="rounded-full" onClick={() => setShowing({ mode: "handlers" })}><UserCog className="h-4 w-4" />Who handles this</Button>}
            {canExport("office_expenses") && <Button variant="outline" className="rounded-full" onClick={exportRows} disabled={!shown.length}><Download className="h-4 w-4" />Export</Button>}
          </>
        }
        kpis={
          <>
            <PageStat label="Total spent" icon={Wallet} value={money(totals.total)} sub={`${totals.count} done · ${periodLabel}`} onClick={() => { setCategory("all"); setStatus("closed"); }} />
            <PageStat label="Stationery" icon={NotebookPen} value={money(totals.byCategory.stationery)} sub={periodLabel} active={category === "stationery"} onClick={() => setCategory("stationery")} />
            <PageStat label="Pantry" icon={Coffee} value={money(totals.byCategory.pantry)} sub={periodLabel} active={category === "pantry"} onClick={() => setCategory("pantry")} />
            <PageStat label="Bill pending" icon={Receipt} tone={totals.pending ? "warning" : "default"} value={q.data ? totals.pending : "…"} sub="Orders still open" onClick={() => { setCategory("all"); setStatus("ordered"); }} />
          </>
        }
      />
      <TransportCostTabs active={category === "stationery" || category === "pantry" ? category : joint ? null : "all"} />
      <RegisterCard
        title="Expense list"
        subtitle={`${formatMoney(expenseTotals(shown).total)} in the list shown`}
        tabs={<RegisterTabs label="Expense status" value={status} onChange={setStatus} items={[
          { value: "all", label: "All", count: q.data ? scoped.length : null },
          { value: "ordered", label: "Bill pending", count: q.data ? count("ordered") : null },
          { value: "closed", label: "Done", count: q.data ? count("closed") : null },
          ...(canAdd ? [{ value: "draft", label: "Not sent", count: q.data ? count("draft") : null }] : []),
          { value: "cancelled", label: "Cancelled", count: q.data ? count("cancelled") : null },
        ]} />}
        filters={
          <div className="flex flex-wrap gap-2">
            <Select value={period} onValueChange={(v) => setPeriod(v as ExpensePeriod)}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-48" aria-label="Dates"><SelectValue /></SelectTrigger>
              <SelectContent>{EXPENSE_PERIODS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
            </Select>
            {period === "custom" && (
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <Input type="date" aria-label="From" className="h-10" max={to || today} value={from} onChange={(e) => setFrom(e.target.value)} />
                <span className="text-sm text-muted-foreground">to</span>
                <Input type="date" aria-label="To" className="h-10" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            )}
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Category"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All categories</SelectItem>{EXPENSE_CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
            {q.data?.sees_all && people.length > 0 && (
              <Select value={person} onValueChange={setPerson}>
                <SelectTrigger className="h-10 w-full rounded-full sm:w-56" aria-label="By"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">Everyone</SelectItem>{people.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>
        }
        search={<RegisterSearch value={text} onChange={setText} placeholder="Item, vendor, order or bill number" />}
        count={q.data ? `${shown.length.toLocaleString("en-IN")} ${shown.length === 1 ? "expense" : "expenses"}` : "Loading…"}
      >
        <table className="ios-table w-full text-left text-sm">
          <thead><tr><th>Items</th><th>Vendor</th><th>Date</th><th>By</th><th className="text-right">Amount</th><th>Status</th><th className="text-right">Action</th></tr></thead>
          <tbody>
            {pg.pageRows.map((r) => {
              const a = action(r);
              return (
                <tr key={r.id} className="cursor-pointer" onClick={() => setShowing({ mode: "view", id: r.id })}>
                  <td data-label="Items"><RegisterNameCell name={itemsText(r.items)} secondary={categoryLabel(r.category)} avatar={<span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft text-accent">{r.category === "pantry" ? <Coffee className="h-4 w-4" /> : <NotebookPen className="h-4 w-4" />}</span>} /></td>
                  <td data-label="Vendor">{r.vendor_name}</td>
                  <td data-label="Date"><span title={`Added ${formatDate(r.created_at, true)}`}>{formatDate(r.order_date)}</span></td>
                  <td data-label="By">{byLabel(r)}</td>
                  <td data-label="Amount" className="text-right tabular-nums">{r.amount == null ? "—" : formatMoney(r.amount)}</td>
                  <td data-label="Status"><ExpenseStatusPill x={r} /></td>
                  <td data-label="Action" className="text-right" onClick={(e) => e.stopPropagation()}>
                    <span className="inline-flex items-center gap-1">
                      <Button size="sm" variant="outline" onClick={() => setShowing({ mode: a.mode, id: r.id })}><a.icon className="h-3.5 w-3.5" />{a.label}</Button>
                      <RowActionsMenu actions={[
                        { label: "View", icon: Eye, hidden: a.mode === "view", onClick: () => setShowing({ mode: "view", id: r.id }) },
                        { label: "Edit", icon: Pencil, hidden: !r.can_act || r.status !== "draft", onClick: () => setShowing({ mode: "edit", id: r.id }) },
                      ]} />
                    </span>
                  </td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">
              {q.error ? errorText(q.error, "The expenses did not load. Try again.") : !q.data ? "Loading…" : rows.length ? "No expense matches. Change the dates or filters." : canAdd ? "No expense yet. Press Add expense to order something." : "No expense in these dates."}
            </td></tr>}
          </tbody>
        </table>
        <DataPagination {...pg} />
      </RegisterCard>

      {showing?.mode === "add" && <OrderDialog editing={null} onClose={close} onSaved={(id) => { refresh(); setShowing({ mode: "send", id }); }} />}
      {showing?.mode === "handlers" && handlers.data && <HandlersDialog value={handlers.data} onClose={close} onChanged={refresh} />}
      {showing?.mode === "edit" && current && <OrderDialog editing={current} onClose={close} onSaved={(id) => { refresh(); setShowing({ mode: "send", id }); }} />}
      {showing?.mode === "send" && current && <SendOrderDialog order={current} onClose={close} onSent={() => { refresh(); close(); }} onEdit={() => setShowing({ mode: "edit", id: current.id })} />}
      {showing?.mode === "bill" && current && <BillDialog order={current} onClose={close} onSaved={() => { refresh(); close(); }} />}
      {showing?.mode === "view" && current && <ExpenseView x={current} onClose={close} onSend={() => setShowing({ mode: "send", id: current.id })} onBill={() => setShowing({ mode: "bill", id: current.id })} onEdit={() => setShowing({ mode: "edit", id: current.id })} onChanged={refresh} />}
    </div>
  );
}
