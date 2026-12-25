import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Download } from "lucide-react";
import { CharterPagination } from "@/components/CharterPagination";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fmtMoney } from "@/lib/contract-finance";
import { dateRangeLabel } from "@/lib/date-range-label";
import { formatDutyQty } from "@/lib/duty-days";
import { DIFFERENCE_LABEL, PENDING_LABEL, type CheckResult, type DifferenceKind, type FixPage, type PendingStep } from "@/lib/month-check";
import { useCurrentPermissions } from "@/lib/rbac";
import { rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";

const PAGE_SIZE = 25;
type Tab = "difference" | "pending" | "matching" | "all";
const FIX_LABEL: Record<FixPage, string> = { attendance: "Open attendance", payroll: "Open payroll", invoice: "Open invoice", client: "Open contract" };
const STEP_FIX: Record<PendingStep, FixPage> = { no_attendance: "attendance", not_approved: "attendance", not_processed: "payroll", not_invoiced: "invoice" };
const qty = (n: number | null | undefined) => (n == null ? "—" : formatDutyQty(n));

/** Link to the page where one difference is fixed; only for people who may open that page. */
function FixLink({ result, fix, compact }: { result: CheckResult; fix: FixPage; compact?: boolean }) {
  const { can } = useCurrentPermissions();
  const { id, start, end } = result.site;
  const module = fix === "client" ? "contracts" : fix;
  if (!can(module, "view")) return <span className="text-xs text-muted-foreground">{`Ask the ${module} team`}</span>;
  const content = <>{FIX_LABEL[fix]}<ArrowUpRight className="ml-1 h-3.5 w-3.5" aria-hidden /></>;
  const params = { unitId: id };
  const search = { start, end };
  return (
    <Button asChild size="sm" variant={compact ? "outline" : "default"} className="rounded-full">
      {fix === "attendance" ? <Link to="/admin/attendance/$unitId" params={params} search={search}>{content}</Link>
        : fix === "payroll" ? <Link to="/admin/payroll/$unitId" params={params} search={search}>{content}</Link>
          : fix === "invoice" ? <Link to="/admin/invoice/$unitId" params={params} search={search}>{content}</Link>
            : <Link to="/admin/contracts/client-contracts" search={{ unit: id } as never}>{content}</Link>}
    </Button>
  );
}

const issuedAmount = (r: CheckResult) => {
  const list = r.site.issued;
  if (!list.length) return "—";
  if (list.some((i) => i.sites > 1)) return "Group invoice";
  return list.some((i) => i.amount == null) ? "—" : fmtMoney(list.reduce((t, i) => t + (i.amount ?? 0), 0));
};
/** The one line a row says: its first difference, else what is still pending. */
function rowReason(r: CheckResult): string {
  const [first, ...rest] = r.differences;
  if (first) return rest.length ? `${first.reason} +${rest.length} more` : first.reason;
  if (r.bucket === "checking") return "Working out duties and amounts…";
  if (r.pending.length) return r.pending.map((p) => PENDING_LABEL[p]).join(" · ");
  return "Attendance, payroll and invoice agree.";
}
const rowFix = (r: CheckResult): FixPage | null => r.differences[0]?.fix ?? (r.pending[0] ? (r.site.closed ? "client" : STEP_FIX[r.pending[0]]) : null);

export function MonthCheckRegister({ results, loading, tab, onTab, onExport }: {
  results: CheckResult[];
  loading: boolean;
  tab: Tab;
  onTab: (t: Tab) => void;
  /** Null when the person may not export or the check is still running. */
  onExport: (() => void) | null;
}) {
  const [kind, setKind] = useSessionState<DifferenceKind | PendingStep | "all">("invoice.month-check:kind", "all");
  const [q, setQ] = useSessionState("invoice.month-check:q", "");
  const [page, setPage] = useSessionState("invoice.month-check:page", 0);
  const [openId, setOpenId] = useState<string | null>(null);
  const deferredQ = useDeferredValue(q);

  const inTab = useMemo(() => results.filter((r) => tab === "all" || r.bucket === tab), [results, tab]);
  const kinds = useMemo(() => {
    const m = new Map<DifferenceKind | PendingStep, number>();
    for (const r of inTab) {
      const own = tab === "pending" ? r.pending : tab === "difference" ? r.differences.map((d) => d.kind) : [...r.differences.map((d) => d.kind), ...r.pending];
      for (const k of new Set(own)) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [inTab, tab]);
  const activeKind = kind !== "all" && kinds.has(kind) ? kind : "all";
  const shown = useMemo(() => {
    const list = inTab
      .filter((r) => activeKind === "all" || r.differences.some((d) => d.kind === activeKind) || r.pending.includes(activeKind as PendingStep))
      .map((r) => ({ r, value: r.differences.reduce((t, d) => t + Math.abs(d.value ?? 0), 0) }))
      .sort((a, b) => b.value - a.value || b.r.differences.length - a.r.differences.length || a.r.site.name.localeCompare(b.r.site.name))
      .map((x) => x.r);
    return rankBySearch(list, deferredQ, (r) => [r.site.code, r.site.name, r.site.customer]);
  }, [inTab, activeKind, deferredQ]);
  const count = (b: Tab) => (b === "all" ? results.length : results.filter((r) => r.bucket === b).length);
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const rows = shown.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  // Back to the first page when the list changes, but not on arrival (Back keeps the page).
  const listKey = `${tab}|${activeKind}|${deferredQ}`;
  const [seenKey, setSeenKey] = useState(listKey);
  useEffect(() => {
    if (seenKey === listKey) return;
    setSeenKey(listKey);
    setPage(0);
  }, [seenKey, listKey, setPage]);
  const open = openId ? results.find((r) => r.site.id === openId) ?? null : null;
  const labelOf = (k: DifferenceKind | PendingStep) => (k in DIFFERENCE_LABEL ? DIFFERENCE_LABEL[k as DifferenceKind] : PENDING_LABEL[k as PendingStep]);

  return (
    <>
      <RegisterCard
        title="Clients to look at"
        subtitle="Attendance, payroll and invoice compared for every client. Open a client to see each reason."
        actions={onExport ? <Button variant="outline" size="sm" className="gap-1.5 rounded-full" onClick={onExport}><Download className="h-4 w-4" /> Export</Button> : undefined}
        tabs={
          <RegisterTabs
            label="Result"
            value={tab}
            onChange={(v) => onTab(v as Tab)}
            items={[
              { value: "difference", label: "Differences", count: count("difference") },
              { value: "pending", label: "Pending", count: count("pending") },
              { value: "matching", label: "Matching", count: count("matching") },
              { value: "all", label: "All", count: count("all") },
            ]}
          />
        }
        filters={
          <Select value={activeKind} onValueChange={(v) => setKind(v as typeof kind)}>
            <SelectTrigger className="h-9 w-full sm:w-[260px]" aria-label="Reason"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All reasons</SelectItem>
              {[...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => <SelectItem key={k} value={k}>{`${labelOf(k)} (${n.toLocaleString("en-IN")})`}</SelectItem>)}
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search client, code or organization" />}
        count={`${shown.length.toLocaleString("en-IN")} ${shown.length === 1 ? "client" : "clients"}`}
      >
        <table className="ios-table w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="px-5 py-2">Client</th>
              <th className="px-5 py-2">Reason</th>
              <th className="px-5 py-2 text-right">Attendance</th>
              <th className="px-5 py-2 text-right">Payroll</th>
              <th className="px-5 py-2 text-right">Invoice</th>
              <th className="px-5 py-2 text-right">Our amount</th>
              <th className="px-5 py-2 text-right">Issued</th>
              <th className="px-5 py-2 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const m = r.site.money;
              const fix = rowFix(r);
              return (
                <tr key={r.site.id} className="cursor-pointer hover:bg-muted/40" onClick={() => setOpenId(r.site.id)}>
                  <td className="px-5 py-3" data-label="Client">
                    <RegisterNameCell name={r.site.name || r.site.code} secondary={r.site.closed ? `${r.site.code} · closed` : r.site.code} />
                  </td>
                  <td className="min-w-[16rem] px-5 py-3 text-[13px] leading-snug" data-label="Reason" data-wrap="true">{rowReason(r)}</td>
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Attendance duties">{qty(m?.markedDuties)}</td>
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Payroll duties">{qty(r.payrollDuties)}</td>
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Invoice duties">{qty(m?.billedDuties)}</td>
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Our amount">{m ? fmtMoney(m.amount) : "—"}</td>
                  <td className="px-5 py-3 text-right tabular-nums" data-label="Issued amount">{issuedAmount(r)}</td>
                  <td className="px-5 py-3 text-right" data-col="actions" data-label="Action" onClick={(e) => e.stopPropagation()}>
                    {fix ? <FixLink result={r} fix={fix} compact /> : <Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpenId(r.site.id)}>View</Button>}
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={8} className="px-5 py-10 text-center text-muted-foreground" data-label="">
                  {loading ? "Checking the clients…" : q || activeKind !== "all" ? "Nothing matches these filters."
                    : tab === "difference" ? "No differences found for this month." : tab === "pending" ? "Nothing is pending for this month." : tab === "matching" ? "No client is complete yet: attendance approved, payroll processed and invoice generated." : "No clients for this month."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </RegisterCard>
      <CharterPagination page={safePage} pageCount={pageCount} total={shown.length} pageSize={PAGE_SIZE} onPageChange={setPage} noun={shown.length === 1 ? "client" : "clients"} />
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent data-record-view>{open && <CheckDetail r={open} />}</DialogContent>
      </Dialog>
    </>
  );
}

function CheckDetail({ r }: { r: CheckResult }) {
  const m = r.site.money;
  const facts: [string, string][] = [
    ["Attendance duties", qty(m?.markedDuties)],
    [r.site.processedDuties != null ? "Payroll duties (processed)" : "Payroll duties (not processed yet)", qty(r.payrollDuties)],
    ["Invoice duties", m && m.billedDuties == null ? "Fixed amount" : qty(m?.billedDuties)],
    ["Our amount before GST", m ? fmtMoney(m.amount) : "—"],
    ["Issued amount before GST", issuedAmount(r)],
  ];
  return (
    <div className="min-w-0 space-y-4">
      <DialogHeader>
        <DialogTitle>{r.site.name || r.site.code}</DialogTitle>
        <DialogDescription>{[r.site.code, r.site.customer, dateRangeLabel(r.site.start, r.site.end), r.site.closed ? "Closed client" : ""].filter(Boolean).join(" · ")}</DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 min-[420px]:grid-cols-2 lg:grid-cols-5">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[12px] text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-[15px] font-medium tabular-nums text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {r.differences.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {r.differences.map((d) => (
            <li key={`${d.kind}|${d.reason}`} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{DIFFERENCE_LABEL[d.kind]}{d.value != null && <span className="ml-2 tabular-nums text-muted-foreground">{fmtMoney(d.value)}</span>}</p>
                <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{d.reason}</p>
              </div>
              <div className="shrink-0"><FixLink result={r} fix={d.fix} compact /></div>
            </li>
          ))}
        </ul>
      )}
      {r.pending.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Still to be done</h3>
          {r.pending.map((p) => (
            <div key={p} className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-muted-foreground">{PENDING_LABEL[p]}{p === "not_invoiced" && r.toInvoice != null ? ` · ${fmtMoney(r.toInvoice)}` : ""}</span>
              <FixLink result={r} fix={r.site.closed ? "client" : STEP_FIX[p]} compact />
            </div>
          ))}
        </div>
      )}
      {r.note && <p className="text-[13px] text-muted-foreground">{r.note}</p>}
      {!r.differences.length && !r.pending.length && r.bucket === "matching" && <p className="text-[13px] text-muted-foreground">Attendance, payroll and invoice agree. Nothing to do.</p>}
    </div>
  );
}
