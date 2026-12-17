import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { fmtMoney } from "@/lib/contract-finance";
import { roundDutyDays } from "@/lib/duty-days";
import { periodDateList } from "@/lib/mis-billing";
import { DUTY_SHORT_THRESHOLD } from "@/lib/duty-shortfall";
import {
  roleBillingCompare,
  roleCompareTotal,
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
  const share = dates.length ? passed / dates.length : 1;
  const partial = passed > 0 && passed < dates.length;
  const notStarted = passed === 0;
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
                ` · running: standard counts the ${passed} of ${dates.length} days passed`}
            </p>
          </header>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="duty-role" className="text-xs font-medium text-muted-foreground">
              Role
            </label>
            <select
              id="duty-role"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-3 text-sm font-medium"
            >
              <option value="all">All roles ({total.people})</option>
              {rows.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name} ({r.people || r.actualPeople}){r.offContract ? " — not on contract" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border/60">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th rowSpan={2} className="px-3 py-2 text-left font-semibold">
                    Role
                  </th>
                  <th
                    colSpan={5}
                    className="border-l border-border/60 px-3 py-1.5 text-center font-semibold text-sky-600"
                  >
                    Standard rate · as per deployment
                  </th>
                  <th
                    colSpan={3}
                    className="border-l border-border/60 px-3 py-1.5 text-center font-semibold text-emerald-600"
                  >
                    Actual rate · as per attendance
                  </th>
                  <th
                    rowSpan={2}
                    className="border-l border-border/60 px-3 py-2 text-right font-semibold"
                  >
                    Difference
                  </th>
                </tr>
                <tr className="bg-muted/30 text-[10px] uppercase tracking-wide text-muted-foreground">
                  <th className="border-l border-border/60 px-2 py-1.5 text-right font-medium">
                    Deployed
                  </th>
                  <th className="px-2 py-1.5 text-right font-medium">Duty / person</th>
                  <th className="px-2 py-1.5 text-right font-medium">Total duties</th>
                  <th className="px-2 py-1.5 text-right font-medium">Rate / duty</th>
                  <th className="px-2 py-1.5 text-right font-medium">Amount</th>
                  <th className="border-l border-border/60 px-2 py-1.5 text-right font-medium">
                    People
                  </th>
                  <th className="px-2 py-1.5 text-right font-medium">Duties</th>
                  <th className="px-2 py-1.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {(isAll ? rows : [row]).map((r) => {
                  const gap = r.actualAmount == null ? null : r.actualAmount - r.standardAmount;
                  const pend = r.actualAmount == null;
                  return (
                    <tr key={r.key} className="border-t border-border/50">
                      <td
                        data-label="Role"
                        className={cn(
                          "px-3 py-2.5 font-medium",
                          r.offContract && "text-destructive",
                        )}
                      >
                        {r.name}
                        {r.offContract && (
                          <span className="block text-[10px] font-normal">not on contract</span>
                        )}
                      </td>
                      <td
                        data-label="Deployed"
                        className="border-l border-border/60 px-2 py-2.5 text-right"
                      >
                        {r.people || "—"}
                      </td>
                      <td data-label="Duty / person" className="px-2 py-2.5 text-right">
                        {r.dutiesPerPerson ? n(r.dutiesPerPerson * (notStarted ? 1 : share)) : "—"}
                      </td>
                      <td data-label="Total duties" className="px-2 py-2.5 text-right">
                        {r.people
                          ? `${r.people} × ${n(r.dutiesPerPerson * (notStarted ? 1 : share))} = ${n(r.standardDuties)}`
                          : "—"}
                      </td>
                      <td data-label="Rate / duty" className="px-2 py-2.5 text-right">
                        {r.dayRate
                          ? `₹${r.dayRate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                          : "—"}
                      </td>
                      <td
                        data-label="Standard amount"
                        className="px-2 py-2.5 text-right font-semibold text-sky-600"
                      >
                        {r.people ? fmtMoney(r.standardAmount) : "—"}
                      </td>
                      <td
                        data-label="People"
                        className="border-l border-border/60 px-2 py-2.5 text-right"
                      >
                        {pend ? <Pending loading={loading} /> : r.actualPeople}
                      </td>
                      <td data-label="Duties" className="px-2 py-2.5 text-right">
                        {pend ? <Pending loading={loading} /> : n(r.actualDuties ?? 0)}
                      </td>
                      <td
                        data-label="Actual amount"
                        className="px-2 py-2.5 text-right font-semibold text-emerald-600"
                      >
                        {pend ? <Pending loading={loading} /> : fmtMoney(r.actualAmount ?? 0)}
                      </td>
                      <td
                        data-label="Difference"
                        className={cn(
                          "border-l border-border/60 px-3 py-2.5 text-right font-semibold",
                          toneText[tone(r.actualDuties, r.standardDuties)],
                        )}
                      >
                        {gap == null ? (
                          <Pending loading={loading} />
                        ) : (
                          <>
                            <Signed value={gap} fmt={fmtMoney} />
                            {r.standardAmount > 0 && (
                              <span className="block text-[10px] font-normal">
                                {Math.round((gap / r.standardAmount) * 100)}%
                              </span>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {isAll && (
                  <tr className="border-t-2 border-border bg-muted/40 font-semibold">
                    <td className="px-3 py-2.5">Total</td>
                    <td className="border-l border-border/60 px-2 py-2.5 text-right">
                      {total.people}
                    </td>
                    <td className="px-2 py-2.5 text-right">—</td>
                    <td className="px-2 py-2.5 text-right">{n(total.standardDuties)}</td>
                    <td className="px-2 py-2.5 text-right">—</td>
                    <td className="px-2 py-2.5 text-right text-sky-600">
                      {fmtMoney(total.standardAmount)}
                    </td>
                    <td className="border-l border-border/60 px-2 py-2.5 text-right">
                      {total.actualAmount == null ? (
                        <Pending loading={loading} />
                      ) : (
                        total.actualPeople
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      {total.actualDuties == null ? (
                        <Pending loading={loading} />
                      ) : (
                        n(total.actualDuties)
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-right text-emerald-600">
                      {total.actualAmount == null ? (
                        <Pending loading={loading} />
                      ) : (
                        fmtMoney(total.actualAmount)
                      )}
                    </td>
                    <td
                      className={cn(
                        "border-l border-border/60 px-3 py-2.5 text-right",
                        toneText[t],
                      )}
                    >
                      {moneyGap == null ? (
                        <Pending loading={loading} />
                      ) : (
                        <Signed value={moneyGap} fmt={fmtMoney} />
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <span>
              Duties worked:{" "}
              <b className={toneText[t]}>
                {row.actualDuties == null ? "pending" : `${Math.round(fill)}% of standard`}
              </b>
              {dutyGap != null && (
                <>
                  {" "}
                  (<Signed value={dutyGap} fmt={n} /> duties)
                </>
              )}
            </span>
            <span>
              Margin:{" "}
              <b className="text-foreground">
                {margin == null
                  ? "pending"
                  : `${fmtMoney(margin)}${row.actualAmount ? ` (${Math.round((margin / row.actualAmount) * 100)}%)` : ""}`}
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
                {loading ? "Loading…" : "No attendance for this role yet."}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border/60">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60 text-[10px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-2 text-left font-medium">Employee</th>
                      {isAll && <th className="px-2 py-2 text-left font-medium">Role</th>}
                      <th className="px-2 py-2 text-right font-medium">Duties</th>
                      <th className="px-2 py-2 text-right font-medium">Standard</th>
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
                          <td data-label="Role" className="px-2 py-1.5 text-muted-foreground">
                            {p.designationName}
                          </td>
                        )}
                        <td data-label="Duties" className="px-2 py-1.5 text-right">
                          {n(p.billedDays)}
                        </td>
                        <td
                          data-label="Standard"
                          className="px-2 py-1.5 text-right text-muted-foreground"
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
