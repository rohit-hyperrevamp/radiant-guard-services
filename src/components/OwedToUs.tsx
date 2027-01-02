import { fetchAllPages } from "@/lib/supabase-batch";
import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Download, HandCoins, Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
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
import { rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { useCurrentPermissions } from "@/lib/rbac";
import {
  buildOwedRegister,
  OWED_STATUS_LABEL,
  owedTotals,
  type OwedRow,
  type OwedSource,
  type OwedStatus,
  type RecoveryHistoryRow,
} from "@/lib/employee-recoveries";
import { OverAmountNotice, OverAmountTag } from "@/components/OverAmountNotice";
import { cn } from "@/lib/utils";

export const OWED_QK = "owed-to-us";

/** Access Control switch Payroll › Penalties & recoveries: explicit row wins, else Payroll view. */
export function useCanViewOwedToUs(): boolean {
  const { canSwitch } = useCurrentPermissions();
  return canSwitch("payroll", "owed_to_us");
}
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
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

/** Every open debt (or one person's), with what processed payslips already recovered. */
export function useOwedToUs(candidateId?: string, enabled = true) {
  return useQuery({
    queryKey: [OWED_QK, candidateId ?? "all"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rpc = supabase.rpc.bind(supabase) as any;
      // A single answer stops at 1,000 rows, so the list is read page by page.
      const rows = await fetchAllPages<OwedSource>((from, to) => rpc("owed_to_us_rows", { _candidate: candidateId ?? null }).order("id").range(from, to));
      const ids = rows.map((r) => r.id);
      const history: RecoveryHistoryRow[] = [];
      for (let i = 0; i < ids.length; i += 300) {
        history.push(
          ...(await fetchAllPages<RecoveryHistoryRow>((from, to) =>
            rpc("deduction_recovery_history", { _ids: ids.slice(i, i + 300) }).order("deduction_id").order("payroll_run_id").range(from, to),
          )),
        );
      }
      return buildOwedRegister(rows, history, todayIst());
    },
  });
}

const STATUS_TONE: Record<OwedStatus, string> = {
  not_started: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  recovering: "bg-orange-500/15 text-orange-800 dark:text-orange-300",
  waiting: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  settle: "bg-rose-500/15 text-rose-800 dark:text-rose-300",
  recovered: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
};

export function OwedStatusBadge({ status }: { status: OwedStatus }) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium",
        STATUS_TONE[status],
      )}
    >
      {status === "waiting"
        ? "Waiting"
        : status === "settle"
          ? "Left — recover in F&F"
          : OWED_STATUS_LABEL[status]}
    </span>
  );
}

const splitText = (r: OwedRow) =>
  r.instalments > 1 ? `${r.instalments} × ${inr(r.perInstalment)}` : "One payment";

function exportRows(rows: OwedRow[], label: string) {
  downloadCsv(
    `owed-to-us-${label}-${todayIst()}.csv`,
    rows.map((r) => ({
      "Employee code": r.employeeCode,
      Name: r.person,
      Item: r.name,
      Category: r.kind,
      Date: r.date,
      "Site code": r.unitCode,
      Site: r.unitName,
      Total: r.total,
      Instalments: r.instalments,
      "Per instalment": r.perInstalment,
      "Parts recovered": r.partsPaid,
      Recovered: r.recovered,
      Pending: r.pending,
      "Recovered above total": r.overRecovered,
      "Last recovered (payroll month ending)": r.lastRecoveredIn ?? "",
      Status: OWED_STATUS_LABEL[r.status],
      Note: r.description,
    })),
  );
}

type Tab = "open" | OwedStatus | "over" | "all";
const TAB_LABEL: Record<Tab, string> = {
  open: "Pending",
  recovering: "Recovering",
  not_started: "Not started",
  waiting: "Waiting",
  settle: "Left — F&F",
  recovered: "Recovered",
  over: "Recovered extra",
  all: "All",
};

/** Company-wide register (the /admin/payroll/owed-to-us page body). */
export function OwedToUsRegister({
  rows,
  loading,
  error,
}: {
  rows: OwedRow[];
  loading: boolean;
  error: string | null;
}) {
  const [tab, setTab] = useSessionState<Tab>("admin.payroll.owed:tab", "open");
  const [kind, setKind] = useSessionState<string>("admin.payroll.owed:kind", "all");
  const [site, setSite] = useSessionState<string>("admin.payroll.owed:site", "all");
  const [q, setQ] = useSessionState("admin.payroll.owed:q", "");
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);

  const kinds = useMemo(() => Array.from(new Set(rows.map((r) => r.kind))).sort(), [rows]);
  const sites = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (r.unitId) m.set(r.unitId, `${r.unitCode} · ${r.unitName}`);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);
  const filtered = useMemo(
    () =>
      rows.filter(
        (r) => (kind === "all" || r.kind === kind) && (site === "all" || r.unitId === site),
      ),
    [rows, kind, site],
  );
  const inTab = (r: OwedRow, t: Tab) =>
    t === "all" ? true : t === "open" ? r.pending > 0 : t === "over" ? r.overRecovered > 0 : r.status === t;
  const counts = useMemo(() => {
    const c = {} as Record<Tab, number>;
    (Object.keys(TAB_LABEL) as Tab[]).forEach(
      (t) => (c[t] = filtered.filter((r) => inTab(r, t)).length),
    );
    return c;
  }, [filtered]);
  const deferredQ = useDeferredValue(q);
  const shown = useMemo(
    () =>
      rankBySearch(
        filtered.filter((r) => inTab(r, tab)),
        deferredQ,
        (r) => [r.employeeCode, r.person, r.unitCode, r.unitName, r.name, r.kind],
      ),
    [filtered, tab, deferredQ],
  );
  const totals = owedTotals(shown);
  const over = filtered.filter((r) => r.overRecovered > 0);

  return (
    <>
      <OverAmountNotice
        count={over.length}
        amount={over.reduce((s, r) => s + r.overRecovered, 0)}
        word="recovered"
        onShow={() => { setQ(""); setTab("over"); }}
      />
      <RegisterCard
        title="Penalties & recoveries"
        subtitle="What employees owe Radiant — uniform, advances, loans, fines, fees. Payroll recovers it from the payslip, in one go or in monthly parts; recovered and pending come from processed payslips."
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
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger className="h-9 w-[170px]">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {kinds.map((k) => (
                  <SelectItem key={k} value={k}>
                    {k}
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
            <div className="ml-auto flex items-center gap-2">
              <Button asChild variant="outline" size="sm" className="gap-1.5">
                <Link to="/admin/deductions" search={{ mode: "create" }}>
                  <Plus className="h-4 w-4" /> Add (Deductions)
                </Link>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={!shown.length}
                onClick={() => exportRows(shown, tab)}
              >
                <Download className="h-4 w-4" /> Export
              </Button>
            </div>
          </div>
        }
        search={
          <RegisterSearch value={q} onChange={setQ} placeholder="Search name, ID, site or item…" />
        }
        count={`${shown.length.toLocaleString("en-IN")} ${shown.length === 1 ? "item" : "items"} · pending ${inr(totals.pending)}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-5 py-2">Employee</th>
                <th className="px-5 py-2">Item</th>
                <th className="px-5 py-2">Recovered at</th>
                <th className="px-5 py-2">From</th>
                <th className="px-5 py-2 text-right">Total</th>
                <th className="px-5 py-2">Split</th>
                <th className="px-5 py-2 text-right">Recovered</th>
                <th className="px-5 py-2 text-right">Pending</th>
                <th className="px-5 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={r.key}
                  className="cursor-pointer hover:bg-muted/40"
                  onClick={() => setPerson({ id: r.candidateId, name: r.person })}
                >
                  <td className="px-5 py-3" data-label="Employee">
                    <RegisterNameCell name={r.person || "—"} secondary={r.employeeCode} />
                  </td>
                  <td className="px-5 py-3" data-label="Item">
                    <div className="flex flex-col">
                      <span className="block max-w-[14rem] truncate" title={r.description || r.name}>
                        {r.name}
                      </span>
                      <span className="text-xs text-muted-foreground">{r.kind}</span>
                    </div>
                  </td>
                  <td className="px-5 py-3" data-label="Recovered at">
                    <span className="block max-w-[16rem] truncate" title={r.unitCode ? `${r.unitCode} · ${r.unitName}` : undefined}>
                      {r.unitCode ? `${r.unitCode} · ${r.unitName}` : "—"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3" data-label="From">
                    {fmtDate(r.date)}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums" data-label="Total">
                    {inr(r.total)}
                  </td>
                  <td className="px-5 py-3" data-label="Split">
                    <div className="flex flex-col">
                      <span className="whitespace-nowrap">{splitText(r)}</span>
                      {r.instalments > 1 && (
                        <span className="text-xs text-muted-foreground">
                          {r.partsPaid} of {r.instalments} paid
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums" data-label="Recovered">
                    {r.recovered > 0 ? inr(r.recovered) : "—"}
                  </td>
                  <td
                    className="whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums"
                    data-label="Pending"
                  >
                    {inr(r.pending)}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3" data-label="Status">
                    <span className="inline-flex items-center gap-1.5">
                      <OwedStatusBadge status={r.status} />
                      <OverAmountTag amount={r.overRecovered} word="recovered" />
                    </span>
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td
                    colSpan={9}
                    className="px-5 py-10 text-center text-muted-foreground"
                    data-label=""
                  >
                    {loading
                      ? "Loading…"
                      : error
                        ? error
                        : rows.length
                          ? "Nothing matches these filters."
                          : "Nothing owed. Uniform issued at a site where uniform is charged, and anything added on the Deductions page (advance, loan, fine…), appears here."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </RegisterCard>
      <OwedPersonDialog person={person} onClose={() => setPerson(null)} />
    </>
  );
}

/** One person's debts with the month-by-month recovery. */
export function OwedPersonDetail({ rows }: { rows: OwedRow[] }) {
  const t = owedTotals(rows);
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nothing owed.</p>;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
        <Tile label="Total" value={inr(t.total)} />
        <Tile label="Recovered" value={inr(t.recovered)} />
        <Tile label="Pending" value={inr(t.pending)} />
      </div>
      {rows.map((r) => (
        <section key={r.key} className="rounded-xl border border-border/60 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-medium">{r.name}</div>
              <div className="text-xs text-muted-foreground">
                {r.kind} · from {fmtDate(r.date)}
                {r.unitCode ? ` · recovered at ${r.unitCode} · ${r.unitName}` : ""}
              </div>
            </div>
            <span className="flex flex-wrap items-center gap-1.5">
              <OwedStatusBadge status={r.status} />
              <OverAmountTag amount={r.overRecovered} word="recovered" />
            </span>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            <Fact label="Total" value={inr(r.total)} />
            <Fact label="Split" value={splitText(r)} />
            <Fact
              label="Recovered"
              value={`${inr(r.recovered)}${r.instalments > 1 ? ` · ${r.partsPaid}/${r.instalments}` : ""}`}
            />
            <Fact label="Pending" value={inr(r.pending)} />
          </dl>
          {r.description && <p className="mt-1 text-xs text-muted-foreground">{r.description}</p>}
          {r.history.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {r.history.map((h) => (
                <span
                  key={h.periodEnd}
                  className="rounded-md bg-muted px-2 py-0.5 text-xs tabular-nums"
                >
                  {fmtMonth(h.periodEnd)} · {inr(h.amount)}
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

export function OwedPersonDialog({
  person,
  onClose,
}: {
  person: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const q = useOwedToUs(person?.id, Boolean(person));
  return (
    <Dialog open={Boolean(person)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl" data-record-view>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HandCoins className="h-5 w-5" /> Penalties & recoveries · {person?.name}
          </DialogTitle>
          <DialogDescription>
            Each item, its split and what payroll recovered month by month. Read only.
          </DialogDescription>
        </DialogHeader>
        {q.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : q.isError ? (
          <p className="text-sm text-destructive">{(q.error as Error).message}</p>
        ) : (
          <OwedPersonDetail rows={q.data ?? []} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Small section on the employee record / exit checklist: what this person still owes. */
export function EmployeeOwedToUs({
  candidateId,
  className,
}: {
  candidateId: string;
  className?: string;
}) {
  const can = useCanViewOwedToUs();
  const q = useOwedToUs(candidateId, Boolean(candidateId) && can);
  const [open, setOpen] = useState(false);
  const rows = (q.data ?? []).filter((r) => r.pending > 0);
  if (!rows.length) return null;
  const t = owedTotals(rows);
  return (
    <section className={cn("rounded-xl border p-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <HandCoins className="h-3.5 w-3.5" /> Penalties & recoveries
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
      <div className="mt-1 text-sm">
        <span className="font-semibold tabular-nums">{inr(t.pending)}</span> pending of{" "}
        <span className="tabular-nums">{inr(t.total)}</span> · {rows.length} item
        {rows.length === 1 ? "" : "s"}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl" data-record-view>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <HandCoins className="h-5 w-5" /> Penalties & recoveries
            </DialogTitle>
            <DialogDescription>
              Recovered from payslips; anything left is settled in full & final.
            </DialogDescription>
          </DialogHeader>
          <OwedPersonDetail rows={q.data ?? []} />
        </DialogContent>
      </Dialog>
    </section>
  );
}
