import { fmtMargin, marginOnBill } from "@/lib/margin";
import { Fragment, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { fmtMoney } from "@/lib/contract-finance";
import { roundDutyDays } from "@/lib/duty-days";
import { periodDateList } from "@/lib/mis-billing";
import { DUTY_SHORT_THRESHOLD } from "@/lib/duty-shortfall";
import {
  roleBillingCompare,
  roleCompareTotal,
  roleLineBreakdown,
  type BillingLine,
  type BreakdownRow,
  type RoleRateLike,
} from "@/lib/role-billing-compare";

export type CompareRolePerson = {
  id: string;
  name: string;
  designationId: string | null;
  designationName: string;
  billedDays: number;
  invoiceAmount: number;
  payrollAmount: number;
  employerCost: number;
};

const n = (v: number) => roundDutyDays(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const roleKey = (id: string | null, name: string) => id ?? `name:${name.trim().toLowerCase()}`;
const dateLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

function tone(actual: number | null, standard: number) {
  if (actual == null || standard <= 0) return "muted" as const;
  const pct = (actual - standard) / standard;
  if (pct <= -DUTY_SHORT_THRESHOLD) return "short" as const;
  if (pct < 0) return "near" as const;
  return "ok" as const;
}
const toneText = {
  short: "text-destructive",
  near: "text-amber-600",
  ok: "text-emerald-600",
  muted: "text-muted-foreground",
};
const toneBar = {
  short: "bg-destructive",
  near: "bg-amber-500",
  ok: "bg-emerald-500",
  muted: "bg-muted-foreground/40",
};

function Pending({ loading }: { loading?: boolean }) {
  return (
    <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-600">
      {loading ? "Loading…" : "Pending"}
    </span>
  );
}

function Signed({
  value,
  fmt,
  className,
}: {
  value: number;
  fmt: (v: number) => string;
  className?: string;
}) {
  const text = fmt(Math.abs(value));
  const zero = text === "0" || text === "₹0";
  return <span className={className}>{zero ? "0" : value > 0 ? `+${text}` : `−${text}`}</span>;
}

/**
 * Invoice register "Actual vs standard" window: the agreement's duties (contract people × each role's
 * billing days) against the duties attendance gives, per role, with the bill and each person's duties.
 */
export function DutyCompareDialog({
  open,
  onOpenChange,
  siteName,
  siteCode,
  period,
  today,
  rates,
  people,
  loading,
  failed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  siteName: string;
  siteCode?: string | null;
  period: { start: string; end: string };
  today: string;
  rates: RoleRateLike[];
  people: CompareRolePerson[] | null;
  loading: boolean;
  failed: boolean;
}) {
  const [selected, setSelected] = useState("all");
  const dates = useMemo(() => periodDateList(period.start, period.end), [period.start, period.end]);
  const passed = dates.filter((d) => d <= today).length;
  // Standard is always the FULL period at the contract's standard duties (owner 18-Dec) —
  // never pro-rated by the days passed; actual fills in as attendance comes.
  const share = 1;
  const partial = passed > 0 && passed < dates.length;
  const notStarted = false;
  const rows = useMemo(
    () =>
      roleBillingCompare(
        rates,
        people && people.length ? people : null,
        dates,
        notStarted ? 1 : share,
      ),
    [rates, people, dates, share, notStarted],
  );
  const total = useMemo(() => roleCompareTotal(rows), [rows]);
  const row = selected === "all" ? total : (rows.find((r) => r.key === selected) ?? total);
  const isAll = row.key === "all";
  const t = tone(row.actualDuties, row.standardDuties);
  const fill =
    row.actualDuties == null || row.standardDuties <= 0
      ? 0
      : Math.min(100, (row.actualDuties / row.standardDuties) * 100);
  const dutyGap = row.actualDuties == null ? null : row.actualDuties - row.standardDuties;
  const moneyGap = row.actualAmount == null ? null : row.actualAmount - row.standardAmount;
  const margin =
    row.actualAmount == null || row.actualCost == null ? null : row.actualAmount - row.actualCost;
  const perPersonStd = new Map(
    rows.map((r) => [r.key, r.dutiesPerPerson * (notStarted ? 1 : share)]),
  );
  // Each role's billing lines, weighted by its people (a role on two duty lengths adds both).
  const linesByRole = new Map<string, BillingLine[]>();
  for (const rate of rates) {
    const key = roleKey(rate.designationId, rate.designationName);
    const w = Math.max(1, Number(rate.quantity) || 0);
    const acc = linesByRole.get(key) ?? [];
    for (const l of rate.billingLines ?? []) {
      const hit = acc.find((x) => x.section === l.section && x.name === l.name);
      if (hit) hit.monthly += l.monthly * w;
      else acc.push({ ...l, monthly: l.monthly * w });
    }
    linesByRole.set(key, acc);
  }
  const breakdown = roleLineBreakdown(
    (isAll ? rows : [row]).map((r) => ({ compare: r, lines: linesByRole.get(r.key) ?? [] })),
  );
  const list = (people ?? [])
    .filter((p) => isAll || roleKey(p.designationId, p.designationName) === row.key)
    .map((p) => {
      const std = perPersonStd.get(roleKey(p.designationId, p.designationName)) ?? 0;
      return { ...p, std, gap: p.billedDays - std };
    })
    .sort((a, b) => a.gap - b.gap || a.name.localeCompare(b.name));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-record-view=""
        data-duty-compare
        className="max-h-[calc(100dvh-4rem)] overflow-y-auto"
      >
        <DialogTitle className="sr-only">Actual vs standard — {siteName}</DialogTitle>
        <div className="space-y-5 p-5 sm:p-6">
          <header>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Actual vs standard duties
            </p>
            <h2 className="mt-1 text-lg font-semibold leading-tight">{siteName}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {siteCode ? `${siteCode} · ` : ""}
              {dateLabel(period.start)} – {dateLabel(period.end)}
              {partial &&
                ` · period running (${passed} of ${dates.length} days so far) — standard is the full period`}
            </p>
          </header>

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Designation">
            {[
              { key: "all", label: "All", count: total.people || total.actualPeople, off: false },
              ...rows.map((r) => ({
                key: r.key,
                label: r.name,
                count: r.people || r.actualPeople,
                off: !!r.offContract,
              })),
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={row.key === tab.key}
                onClick={() => setSelected(tab.key)}
                className={cn(
                  "inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  row.key === tab.key
                    ? "border-foreground bg-foreground text-background"
                    : "border-border/70 bg-background text-foreground hover:bg-muted",
                  tab.off && row.key !== tab.key && "text-destructive",
                )}
              >
                <span className="truncate">{tab.label}</span>
                <span className="opacity-60">{tab.count}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-2xl border border-sky-500/30 bg-sky-500/5 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-600">
                Standard · as per deployment
              </p>
              <p className="mt-1 text-xl font-semibold tabular-nums">
                {fmtMoney(row.standardAmount)}
              </p>
              <p className="text-xs text-muted-foreground">
                {isAll
                  ? `${row.people} ${row.people === 1 ? "person" : "people"} · ${n(row.standardDuties)} duties`
                  : `${row.people} × ${n(row.dutiesPerPerson * (notStarted ? 1 : share))} = ${n(row.standardDuties)} duties${row.dayRate ? ` · ₹${row.dayRate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}/duty` : ""}`}
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600">
                Actual · as per attendance
              </p>
              <p className="mt-1 text-xl font-semibold tabular-nums">
                {row.actualAmount == null ? (
                  <Pending loading={loading} />
                ) : (
                  fmtMoney(row.actualAmount)
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {row.actualAmount == null
                  ? "No attendance yet"
                  : `${row.actualPeople} ${row.actualPeople === 1 ? "person" : "people"} · ${n(row.actualDuties ?? 0)} duties`}
              </p>
            </div>
            <div className="rounded-2xl border border-border/60 bg-muted/30 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Difference
              </p>
              <p className={cn("mt-1 text-xl font-semibold tabular-nums", toneText[t])}>
                {moneyGap == null ? (
                  <Pending loading={loading} />
                ) : (
                  <Signed value={moneyGap} fmt={fmtMoney} />
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {dutyGap == null ? (
                  "—"
                ) : (
                  <>
                    <Signed value={dutyGap} fmt={n} /> duties · {Math.round(fill)}% of standard
                  </>
                )}
              </p>
            </div>
          </div>

          <BreakdownTable rows={breakdown} pending={row.actualAmount == null} loading={loading} />

          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <span>
              Margin:{" "}
              <b className="text-foreground">
                {margin == null
                  ? "pending"
                  : `${fmtMoney(margin)}${row.actualAmount ? ` (${fmtMargin(marginOnBill(row.actualAmount, margin))} of the bill)` : ""}`}
              </b>
            </span>
            {failed && (
              <span className="text-destructive">
                Attendance could not load — close and open again.
              </span>
            )}
          </div>

          <section>
            <p className="mb-2 text-xs font-semibold text-muted-foreground">
              People {isAll ? "" : `· ${row.name}`} — fewest duties first
            </p>
            {list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border/60 px-3 py-4 text-center text-xs text-muted-foreground">
                {loading ? "Loading…" : "No attendance for this designation yet."}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border/60">
                <table className="w-full text-sm max-sm:text-[12px] max-sm:[&_td]:!px-1.5 max-sm:[&_th]:!px-1.5">
                  <thead>
                    <tr className="border-b border-border/60 text-[10px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-2 text-left font-medium">Employee</th>
                      {isAll && <th className="px-2 py-2 text-left font-medium max-sm:hidden">Designation</th>}
                      <th className="px-2 py-2 text-right font-medium">Duties</th>
                      <th className="px-2 py-2 text-right font-medium max-sm:hidden">Standard</th>
                      <th className="px-2 py-2 text-right font-medium">Difference</th>
                      <th className="px-3 py-2 text-right font-medium">Bill</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {list.map((p) => (
                      <tr key={p.id} className="border-t border-border/50">
                        <td data-label="Employee" className="px-3 py-1.5 font-medium">
                          {p.name}
                        </td>
                        {isAll && (
                          <td data-label="Designation" className="px-2 py-1.5 text-muted-foreground max-sm:hidden">
                            {p.designationName}
                          </td>
                        )}
                        <td data-label="Duties" className="px-2 py-1.5 text-right">
                          {n(p.billedDays)}
                          {p.std ? <span className="text-muted-foreground sm:hidden">/{n(p.std)}</span> : null}
                        </td>
                        <td
                          data-label="Standard"
                          className="px-2 py-1.5 text-right text-muted-foreground max-sm:hidden"
                        >
                          {p.std ? n(p.std) : "—"}
                        </td>
                        <td
                          data-label="Difference"
                          className={cn(
                            "px-2 py-1.5 text-right",
                            p.std ? toneText[tone(p.billedDays, p.std)] : "text-muted-foreground",
                          )}
                        >
                          {p.std ? <Signed value={p.gap} fmt={n} /> : "—"}
                        </td>
                        <td data-label="Bill" className="px-3 py-1.5 text-right">
                          {fmtMoney(p.invoiceAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const SECTION_LABEL: Record<BreakdownRow["section"], string> = {
  earning: "Wages (gross)",
  employer: "Employer contributions",
  reliever: "Reliever",
  fee: "Management fee",
  rounding: "Rounding",
  other: "Beyond the day rate",
};

/** Standard vs actual, one bill line per row, grouped Wages → Employer → Reliever → Fee, with subtotals. */
function BreakdownTable({
  rows,
  pending,
  loading,
}: {
  rows: BreakdownRow[];
  pending: boolean;
  loading: boolean;
}) {
  if (!rows.length) {
    return (
      <p className="rounded-xl border border-dashed border-border/60 px-3 py-4 text-center text-xs text-muted-foreground">
        This designation has no billing lines on the contract.
      </p>
    );
  }
  const groups: { section: BreakdownRow["section"]; items: BreakdownRow[] }[] = [];
  for (const r of rows) {
    const g = groups.find((x) => x.section === r.section);
    if (g) g.items.push(r);
    else groups.push({ section: r.section, items: [r] });
  }
  const sum = (items: BreakdownRow[], f: (r: BreakdownRow) => number | null) =>
    items.reduce((s, r) => s + (f(r) ?? 0), 0);
  const totalStd = sum(rows, (r) => r.standard);
  const totalAct = pending ? null : sum(rows, (r) => r.actual);
  // On a phone each line is its name with the three amounts below it: side by side they do not fit.
  const line = "max-sm:grid max-sm:grid-cols-3";
  const first = "max-sm:col-span-3 max-sm:!pb-0";
  const cell = "px-3 py-2 text-right tabular-nums whitespace-nowrap max-sm:!px-2 max-sm:text-[12px]";
  const money = (v: number | null) => (v == null ? <Pending loading={loading} /> : fmtMoney(v));
  const diff = (a: number | null, s: number) =>
    a == null ? (
      "—"
    ) : (
      <Signed
        value={a - s}
        fmt={fmtMoney}
        className={
          a - s < -0.004 ? "text-destructive" : a - s > 0.004 ? "text-emerald-600" : undefined
        }
      />
    );
  return (
    <div className="rounded-2xl border border-border/60">
      <table className="w-full table-fixed text-sm max-sm:block" data-breakdown>
        <colgroup className="max-sm:hidden">
          <col />
          <col className="w-[22%]" />
          <col className="w-[22%]" />
          <col className="w-[18%]" />
        </colgroup>
        <thead className="max-sm:block">
          <tr className="bg-muted/50 max-sm:grid max-sm:grid-cols-3 text-[11px] uppercase tracking-wide text-muted-foreground">
            <th className="px-3 py-2 text-left font-semibold max-sm:hidden">Bill line</th>
            <th className="px-3 py-2 text-right font-semibold text-sky-600 max-sm:!px-2">Standard</th>
            <th className="px-3 py-2 text-right font-semibold text-emerald-600 max-sm:!px-2">Actual</th>
            <th className="px-3 py-2 text-right font-semibold max-sm:!px-2">Difference</th>
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {groups.map((g) => {
            const gs = sum(g.items, (r) => r.standard);
            const ga = pending ? null : sum(g.items, (r) => r.actual);
            const single =
              g.items.length === 1 && g.section !== "earning" && g.section !== "employer";
            return (
              <Fragment key={g.section}>
                {!single && (
                  <tr className={cn(line, "border-t border-border/60 bg-muted/20")}>
                    <td className={cn(first, "truncate px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground max-sm:!px-2")}>
                      {SECTION_LABEL[g.section]}
                    </td>
                    <td className={cn(cell, "py-1.5 text-xs font-semibold")}>{fmtMoney(gs)}</td>
                    <td className={cn(cell, "py-1.5 text-xs font-semibold")}>{money(ga)}</td>
                    <td className={cn(cell, "py-1.5 text-xs font-semibold")}>{diff(ga, gs)}</td>
                  </tr>
                )}
                {g.items.map((r) => (
                  <tr key={r.key} className={cn(line, "border-t border-border/40")}>
                    <td className={cn(first, "truncate px-3 py-2 max-sm:!px-2", !single && "pl-6")} title={r.name}>
                      {single ? <span className="font-medium">{r.name}</span> : r.name}
                      {r.section === "other" && (
                        <span className="ml-2 text-[11px] text-muted-foreground">
                          Extra Duty rate, limits, part days
                        </span>
                      )}
                    </td>
                    <td className={cn(cell, "text-sky-700 dark:text-sky-300")}>
                      {r.section === "other" ? "—" : fmtMoney(r.standard)}
                    </td>
                    <td className={cn(cell, "text-emerald-700 dark:text-emerald-300")}>
                      {money(pending ? null : r.actual)}
                    </td>
                    <td className={cell}>{diff(pending ? null : r.actual, r.standard)}</td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
          <tr className={cn(line, "border-t-2 border-border bg-muted/40 font-semibold")}>
            <td className={cn(first, "px-3 py-2.5 max-sm:!px-2")}>Total bill</td>
            <td className={cn(cell, "text-sky-600")}>{fmtMoney(totalStd)}</td>
            <td className={cn(cell, "text-emerald-600")}>{money(totalAct)}</td>
            <td className={cell}>{diff(totalAct, totalStd)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
