import { fetchAllPages } from "@/lib/supabase-batch";
import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Download, Lock, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RegisterTabs,
} from "@/components/RegisterCard";
import { downloadCsv } from "@/lib/csv-export";
import { useCurrentPermissions } from "@/lib/rbac";
import { rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { PAYOUT_LABEL, type PayoutCycle } from "@/lib/salary-structure";
import {
  buildHeldPay,
  heldPayTotals,
  HELD_STATUS_LABEL,
  type HeldPayEntry,
  type HeldPayLine,
  type HeldPayStatus,
} from "@/lib/held-pay";
import { OverAmountNotice, OverAmountTag } from "@/components/OverAmountNotice";
import { cn } from "@/lib/utils";

export const HELD_PAY_QK = "held-pay";
export const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const inr = (n: number) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d: string | null) =>
  d
    ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "—";
const fmtMonth = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** Access Control switch Payroll › Allowance payable (explicit row; Leadership + Super Admin by default). */
export function useCanViewHeldPay(): boolean {
  const { canExplicit } = useCurrentPermissions();
  return canExplicit("payroll", "held_pay");
}

export function useHeldPay(candidateId?: string, enabled = true) {
  return useQuery({
    queryKey: [HELD_PAY_QK, candidateId ?? "all"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rpc = supabase.rpc.bind(supabase) as any;
      // A single answer stops at 1,000 rows, so the list is read page by page in a fixed order.
      const rows = await fetchAllPages<HeldPayEntry>((from, to) =>
        ["candidate_id", "unit_id", "kind", "period_end", "line_name", "cycle_start", "paid_on", "amount"].reduce((q, c) => q.order(c), rpc("held_pay_entries", { _candidate: candidateId ?? null })).range(from, to),
      );
      return buildHeldPay(rows, todayIst());
    },
  });
}

const STATUS_TONE: Record<HeldPayStatus, string> = {
  building: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  due: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  settle: "bg-rose-500/15 text-rose-800 dark:text-rose-300",
  part_paid: "bg-orange-500/15 text-orange-800 dark:text-orange-300",
  paid: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
};

export function HeldStatusBadge({ status }: { status: HeldPayStatus }) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium",
        STATUS_TONE[status],
      )}
    >
      {status === "due" ? "Due" : status === "settle" ? "Left — settle in F&F" : HELD_STATUS_LABEL[status]}
    </span>
  );
}

function exportLines(lines: HeldPayLine[], label: string) {
  downloadCsv(
    `held-pay-${label}-${todayIst()}.csv`,
    lines.map((l) => ({
      "Employee code": l.employeeCode,
      Name: l.name,
      "Site code": l.unitCode,
      Site: l.unitName,
      Line: l.line,
      Category: l.category,
      Type: l.held ? "Employer contribution (held)" : "Salary line",
      Paid: PAYOUT_LABEL[l.payout],
      Cycle: l.cycleLabel,
      "Cycle ends": l.cycleEnd,
      "Months built up": l.months.length,
      "Built up": l.accrued,
      "Latest month": l.lastMonth,
      "Months left": l.monthsLeft,
      "Expected at cycle end": l.expectedTotal,
      "Paid so far": l.paid,
      "Still owed": l.owed,
      "Paid above owed": l.overpaid,
      Status: HELD_STATUS_LABEL[l.status],
      "Paid on": l.paidOn ?? "",
      "Paid note": l.paidNote ?? "",
    })),
  );
}

type Tab = "owed" | HeldPayStatus | "over" | "all";
const TAB_LABEL: Record<Tab, string> = {
  owed: "Still owed",
  building: "Building up",
  due: "Due",
  settle: "Left — settle",
  part_paid: "Part paid",
  paid: "Paid",
  over: "Paid extra",
  all: "All",
};
const PAYOUTS: (PayoutCycle | "all")[] = ["all", "quarterly", "half_yearly", "yearly"];

/** Company-wide held pay register (the /admin/payroll/held-pay page body). */
export function HeldPayRegister({
  lines,
  loading,
  error,
}: {
  lines: HeldPayLine[];
  loading: boolean;
  error: string | null;
}) {
  const [tab, setTab] = useSessionState<Tab>("admin.payroll.held-pay:tab", "owed");
  const [payout, setPayout] = useSessionState<PayoutCycle | "all">(
    "admin.payroll.held-pay:payout",
    "all",
  );
  const [category, setCategory] = useSessionState<string>("admin.payroll.held-pay:category", "all");
  const [site, setSite] = useSessionState<string>("admin.payroll.held-pay:site", "all");
  const [q, setQ] = useSessionState("admin.payroll.held-pay:q", "");
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);

  const categories = useMemo(
    () => Array.from(new Set(lines.map((l) => l.category))).sort(),
    [lines],
  );
  const sites = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of lines) m.set(l.unitId, `${l.unitCode} · ${l.unitName}`);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [lines]);

  const filtered = useMemo(
    () =>
      lines.filter(
        (l) =>
          (payout === "all" || l.payout === payout) &&
          (category === "all" || l.category === category) &&
          (site === "all" || l.unitId === site),
      ),
    [lines, payout, category, site],
  );
  const inTab = (l: HeldPayLine, t: Tab) =>
    t === "all" ? true : t === "owed" ? l.owed > 0 : t === "over" ? l.overpaid > 0 : l.status === t;
  const counts = useMemo(() => {
    const c = {} as Record<Tab, number>;
    (Object.keys(TAB_LABEL) as Tab[]).forEach(
      (t) => (c[t] = filtered.filter((l) => inTab(l, t)).length),
    );
    return c;
  }, [filtered]);
  const deferredQ = useDeferredValue(q);
  const shown = useMemo(
    () =>
      rankBySearch(
        filtered.filter((l) => inTab(l, tab)),
        deferredQ,
        (l) => [l.employeeCode, l.name, l.unitCode, l.unitName, l.line, l.category],
      ),
    [filtered, tab, deferredQ],
  );
  const totals = heldPayTotals(shown);
  const over = filtered.filter((l) => l.overpaid > 0);

  return (
    <>
      <OverAmountNotice
        count={over.length}
        amount={over.reduce((s, l) => s + l.overpaid, 0)}
        word="paid"
        onShow={() => { setQ(""); setTab("over"); }}
      />
      <RegisterCard
        title="Allowance payable"
        subtitle="Money we owe employees later — quarterly, half-yearly and yearly lines from processed payslips. Click a person for site and month detail."
        tabs={
          <RegisterTabs
            label="Status"
            items={(Object.keys(TAB_LABEL) as Tab[]).filter((t) => t !== "over" || counts.over > 0 || tab === "over").map((t) => ({
              value: t,
              label: TAB_LABEL[t],
              count: counts[t],
            }))}
            value={tab}
            onChange={(v) => setTab(v as Tab)}
          />
        }
        filters={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full bg-muted p-0.5" role="group" aria-label="Paid">
              {PAYOUTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPayout(p)}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    payout === p
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {p === "all" ? "All" : PAYOUT_LABEL[p]}
                </button>
              ))}
            </div>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-9 w-[170px]">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={site} onValueChange={setSite}>
              <SelectTrigger className="h-9 w-[220px]">
                <SelectValue placeholder="Site" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All sites</SelectItem>
                {sites.map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              className="ml-auto gap-1.5"
              disabled={!shown.length}
              onClick={() => exportLines(shown, tab)}
            >
              <Download className="h-4 w-4" /> Export
            </Button>
          </div>
        }
        search={
          <RegisterSearch value={q} onChange={setQ} placeholder="Search name, ID, site or line…" />
        }
        count={`${shown.length.toLocaleString("en-IN")} lines · owed ${inr(totals.owed)}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-5 py-2">Employee</th>
                <th className="px-5 py-2">Site</th>
                <th className="px-5 py-2">Line</th>
                <th className="px-5 py-2">Cycle · ends</th>
                <th className="px-5 py-2 text-right">Months</th>
                <th className="px-5 py-2 text-right">Built up</th>
                <th className="px-5 py-2 text-right">Expected at end</th>
                <th className="px-5 py-2 text-right">Paid</th>
                <th className="px-5 py-2 text-right">Still owed</th>
                <th className="px-5 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <tr
                  key={l.key}
                  className="cursor-pointer hover:bg-muted/40"
                  onClick={() => setPerson({ id: l.candidateId, name: l.name })}
                >
                  <td className="px-5 py-3" data-label="Employee">
                    <RegisterNameCell name={l.name || "—"} secondary={l.employeeCode} />
                  </td>
                  <td className="px-5 py-3" data-label="Site">
                    <span className="block max-w-[16rem] truncate" title={l.unitName}>
                      {l.unitCode} · {l.unitName}
                    </span>
                  </td>
                  <td className="px-5 py-3" data-label="Line">
                    <div className="flex flex-col">
                      <span className="block max-w-[14rem] truncate" title={l.line}>
                        {l.category}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {PAYOUT_LABEL[l.payout]}
                        {l.held ? " · employer contribution" : ""}
                      </span>
                    </div>
                  </td>
                  <td className="px-5 py-3" data-label="Cycle">
                    <div className="flex flex-col">
                      <span className="shrink-0">{l.cycleLabel}</span>
                      <span className="ml-1.5 truncate text-xs text-muted-foreground">
                        ends {fmtDate(l.cycleEnd)}
                      </span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums" data-label="Months">
                    {l.months.length}/{l.monthsInCycle}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums" data-label="Built up">
                    {inr(l.accrued)}
                  </td>
                  <td
                    className="px-5 py-3 text-right tabular-nums text-muted-foreground"
                    data-label="Expected at end"
                  >
                    {l.paid > 0 ? "—" : inr(l.expectedTotal)}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums" data-label="Paid">
                    {l.paid > 0 ? inr(l.paid) : "—"}
                  </td>
                  <td
                    className="px-5 py-3 text-right font-medium tabular-nums"
                    data-label="Still owed"
                  >
                    {inr(l.owed)}
                  </td>
                  <td className="px-5 py-3" data-label="Status">
                    <span className="inline-flex items-center gap-1.5">
                      <HeldStatusBadge status={l.status} />
                      <OverAmountTag amount={l.overpaid} word="paid" />
                    </span>
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td
                    colSpan={10}
                    className="px-5 py-10 text-center text-muted-foreground"
                    data-label=""
                  >
                    {loading
                      ? "Loading…"
                      : error
                        ? error
                        : lines.length
                          ? "Nothing matches these filters."
                          : "No allowance payable yet — it appears once payroll is processed for a designation whose salary structure has a quarterly, half-yearly or yearly line."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </RegisterCard>
      <HeldPayPersonDialog person={person} onClose={() => setPerson(null)} />
    </>
  );
}

/** One person's held pay: every site, line and cycle with the month-by-month build-up. */
export function HeldPayPersonDetail({ lines }: { lines: HeldPayLine[] }) {
  const t = heldPayTotals(lines);
  if (!lines.length)
    return <p className="text-sm text-muted-foreground">Nothing held for this person.</p>;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
        <Tile label="Still owed" value={inr(t.owed)} />
        <Tile label="Due now (cycle ended)" value={inr(t.due)} />
        <Tile label="Paid so far" value={inr(t.paid)} />
      </div>
      {lines.map((l) => (
        <section key={l.key} className="rounded-xl border border-border/60 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-medium">{l.line}</div>
              <div className="text-xs text-muted-foreground">
                {l.unitCode} · {l.unitName} · {PAYOUT_LABEL[l.payout]}
                {l.held ? " · employer contribution held for the employee" : ""}
              </div>
            </div>
            <span className="flex flex-wrap items-center gap-1.5">
              <HeldStatusBadge status={l.status} />
              <OverAmountTag amount={l.overpaid} word="paid" />
            </span>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            <Fact label="Cycle" value={l.cycleLabel} />
            <Fact label="Completes on" value={fmtDate(l.cycleEnd)} />
            <Fact
              label="Built up"
              value={`${inr(l.accrued)} · ${l.months.length}/${l.monthsInCycle} months`}
            />
            {l.paid > 0 ? (
              <Fact
                label="Paid"
                value={`${inr(l.paid)} · ${fmtDate(l.paidOn)}${l.paidNote ? ` · ${l.paidNote}` : ""}`}
              />
            ) : (
              <Fact
                label="Expected at cycle end"
                value={`${inr(l.expectedTotal)}${l.monthsLeft ? ` (+${inr(l.lastMonth)} × ${l.monthsLeft})` : ""}`}
              />
            )}
          </dl>
          {l.months.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {l.months.map((m) => (
                <span
                  key={m.periodEnd}
                  className="rounded-md bg-muted px-2 py-0.5 text-xs tabular-nums"
                >
                  {fmtMonth(m.periodEnd)} · {inr(m.amount)}
                </span>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-[64px] flex-col justify-between rounded-xl border border-border/60 p-2.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="font-display text-lg font-semibold tabular-nums">{value}</span>
    </div>
  );
}
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium" title={value}>
        {value}
      </dd>
    </div>
  );
}

export function HeldPayPersonDialog({
  person,
  onClose,
}: {
  person: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const q = useHeldPay(person?.id, Boolean(person));
  return (
    <Dialog open={Boolean(person)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl" data-record-view>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="h-5 w-5" /> Allowance payable · {person?.name}
          </DialogTitle>
          <DialogDescription>
            Quarterly, half-yearly and yearly pay built up from processed payslips, by site and
            cycle. Read only.
          </DialogDescription>
        </DialogHeader>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : q.isError ? (
          <p className="text-sm text-destructive">{(q.error as Error).message}</p>
        ) : (
          <HeldPayPersonDetail lines={q.data ?? []} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Small section on the employee record (only with Payroll › Allowance payable). */
export function EmployeeHeldPay({
  candidateId,
  className,
}: {
  candidateId: string;
  className?: string;
}) {
  const can = useCanViewHeldPay();
  const q = useHeldPay(candidateId, can);
  const [open, setOpen] = useState(false);
  if (!can || !q.data?.length) return null;
  const t = heldPayTotals(q.data);
  const due = q.data.some((l) => l.status === "due" || l.status === "part_paid" || l.status === "settle");
  return (
    <section className={cn("rounded-xl border p-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <CalendarClock className="h-3.5 w-3.5" /> Allowance payable
        </h3>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => setOpen(true)}
        >
          View
        </Button>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <span>
          Still owed <strong className="tabular-nums">{inr(t.owed)}</strong>
        </span>
        {due && (
          <Badge
            variant="outline"
            className="border-amber-500/40 text-amber-700 dark:text-amber-300"
          >
            Due {inr(t.due)} — include in pay-out / full &amp; final
          </Badge>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl" data-record-view>
          <DialogHeader>
            <DialogTitle>Allowance payable</DialogTitle>
            <DialogDescription>By site, line and cycle. Read only.</DialogDescription>
          </DialogHeader>
          <HeldPayPersonDetail lines={q.data} />
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function HeldPayLocked() {
  return (
    <section className="flex min-w-0 items-start gap-3 rounded-[var(--r-card)] bg-card p-5">
      <Lock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <h2 className="text-base font-medium">Allowance payable is for Leadership</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Ask a Super Admin to switch on “Allowance payable” under Payroll in Access Control.
        </p>
      </div>
    </section>
  );
}
