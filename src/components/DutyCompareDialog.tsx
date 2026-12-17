import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { fmtMoney } from "@/lib/contract-finance";
import { roundDutyDays } from "@/lib/duty-days";
import { periodDateList } from "@/lib/mis-billing";
import { DUTY_SHORT_THRESHOLD } from "@/lib/duty-shortfall";
import { roleBillingCompare, roleCompareTotal, type RoleRateLike } from "@/lib/role-billing-compare";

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
const dateLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function tone(actual: number | null, standard: number) {
  if (actual == null || standard <= 0) return "muted" as const;
  const pct = (actual - standard) / standard;
  if (pct <= -DUTY_SHORT_THRESHOLD) return "short" as const;
  if (pct < 0) return "near" as const;
  return "ok" as const;
}
const toneText = { short: "text-destructive", near: "text-amber-600", ok: "text-emerald-600", muted: "text-muted-foreground" };
const toneBar = { short: "bg-destructive", near: "bg-amber-500", ok: "bg-emerald-500", muted: "bg-muted-foreground/40" };

function Signed({ value, fmt, className }: { value: number; fmt: (v: number) => string; className?: string }) {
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
    () => roleBillingCompare(rates, people && people.length ? people : null, dates, notStarted ? 1 : share),
    [rates, people, dates, share, notStarted],
  );
  const total = useMemo(() => roleCompareTotal(rows), [rows]);
  const row = selected === "all" ? total : rows.find((r) => r.key === selected) ?? total;
  const isAll = row.key === "all";
  const t = tone(row.actualDuties, row.standardDuties);
  const fill = row.actualDuties == null || row.standardDuties <= 0 ? 0 : Math.min(100, (row.actualDuties / row.standardDuties) * 100);
  const dutyGap = row.actualDuties == null ? null : row.actualDuties - row.standardDuties;
  const moneyGap = row.actualAmount == null ? null : row.actualAmount - row.standardAmount;
  const margin = row.actualAmount == null || row.actualCost == null ? null : row.actualAmount - row.actualCost;
  const perPersonStd = new Map(rows.map((r) => [r.key, r.dutiesPerPerson * (notStarted ? 1 : share)]));
  const list = (people ?? [])
    .filter((p) => isAll || roleKey(p.designationId, p.designationName) === row.key)
    .map((p) => {
      const std = perPersonStd.get(roleKey(p.designationId, p.designationName)) ?? 0;
      return { ...p, std, gap: p.billedDays - std };
    })
    .sort((a, b) => a.gap - b.gap || a.name.localeCompare(b.name));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-record-view="" data-duty-compare className="max-h-[calc(100dvh-4rem)] overflow-y-auto">
        <DialogTitle className="sr-only">Actual vs standard — {siteName}</DialogTitle>
        <div className="space-y-5 p-5 sm:p-6">
          <header>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Actual vs standard duties</p>
            <h2 className="mt-1 text-lg font-semibold leading-tight">{siteName}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {siteCode ? `${siteCode} · ` : ""}
              {dateLabel(period.start)} – {dateLabel(period.end)}
              {partial && ` · running: standard counts the ${passed} of ${dates.length} days passed`}
            </p>
          </header>

          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {[{ key: "all", name: "All roles", count: total.people || total.actualPeople, off: false }, ...rows.map((r) => ({ key: r.key, name: r.name, count: r.people || r.actualPeople, off: !!r.offContract }))].map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setSelected(p.key)}
                aria-pressed={selected === p.key}
                className={cn(
                  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  selected === p.key ? "border-primary bg-primary text-primary-foreground" : "border-border/70 bg-background hover:bg-muted",
                  p.off && selected !== p.key && "border-destructive/50 text-destructive",
                )}
              >
                {p.name}
                <span className={cn("tabular-nums", selected === p.key ? "opacity-80" : "text-muted-foreground")}>{p.count}</span>
              </button>
            ))}
          </div>

          <section className="rounded-2xl border border-border/60 bg-background/70 p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-muted-foreground">Standard (agreement)</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{n(row.standardDuties)}<span className="ml-1 text-sm font-normal text-muted-foreground">duties</span></p>
                <p className="text-xs text-muted-foreground tabular-nums">{row.people} people · {fmtMoney(row.standardAmount)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Actual (attendance)</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {row.actualDuties == null ? <span className="text-muted-foreground">—</span> : n(row.actualDuties)}
                  {row.actualDuties != null && <span className="ml-1 text-sm font-normal text-muted-foreground">duties</span>}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {loading ? "Loading attendance…" : failed ? "Could not load — close and open again" : row.actualAmount == null ? "No attendance marked yet" : `${row.actualPeople} people · ${fmtMoney(row.actualAmount)}`}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Difference</p>
                <p className={cn("mt-1 text-2xl font-semibold tabular-nums", toneText[t])}>
                  {dutyGap == null ? <span className="text-muted-foreground">—</span> : <Signed value={dutyGap} fmt={n} />}
                  {dutyGap != null && row.standardDuties > 0 && <span className="ml-1 text-sm font-normal">({Math.round((dutyGap / row.standardDuties) * 100)}%)</span>}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">{moneyGap == null ? "—" : <Signed value={moneyGap} fmt={fmtMoney} className={toneText[t]} />} on the bill</p>
              </div>
            </div>
            <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-muted">
              <div className={cn("h-full rounded-full transition-all", toneBar[t])} style={{ width: `${fill}%` }} />
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {row.actualDuties == null ? "Actual fills in once attendance is marked." : `${Math.round(fill)}% of standard duties worked${t === "short" ? " — 10% or more short" : ""}.`}
            </p>
          </section>

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-border/60 bg-background/70 p-4 text-sm">
              <p className="mb-2 text-xs font-semibold text-muted-foreground">How standard is worked out</p>
              {isAll ? (
                <ul className="space-y-1 tabular-nums">
                  {rows.filter((r) => !r.offContract).map((r) => (
                    <li key={r.key} className="flex justify-between gap-3">
                      <span className="truncate">{r.name}</span>
                      <span className="whitespace-nowrap text-muted-foreground">{r.people} × {n(r.dutiesPerPerson * (notStarted ? 1 : share))} = <span className="text-foreground">{n(r.standardDuties)}</span></span>
                    </li>
                  ))}
                </ul>
              ) : row.offContract ? (
                <p className="text-destructive">This role is not on the contract, so it has no standard or billing rate. Move these duties to a contract role on the attendance sheet.</p>
              ) : (
                <div className="space-y-1 tabular-nums">
                  <p>{row.people} people × {n(row.dutiesPerPerson * (notStarted ? 1 : share))} duties = <b>{n(row.standardDuties)} duties</b></p>
                  <p className="text-muted-foreground">{n(row.standardDuties)} × ₹{row.dayRate.toLocaleString("en-IN", { maximumFractionDigits: 2 })} per duty = <span className="text-foreground">{fmtMoney(row.standardAmount)}</span></p>
                  <p className="text-xs text-muted-foreground">Monthly rate {fmtMoney(row.monthlyRate)} per person ÷ {row.dutiesPerPerson} billing days</p>
                </div>
              )}
            </div>
            <div className="rounded-2xl border border-border/60 bg-background/70 p-4 text-sm tabular-nums">
              <p className="mb-2 text-xs font-semibold text-muted-foreground">Bill and margin</p>
              <div className="flex justify-between"><span>Standard bill</span><span>{fmtMoney(row.standardAmount)}</span></div>
              <div className="flex justify-between"><span>Actual bill</span><span>{row.actualAmount == null ? "—" : fmtMoney(row.actualAmount)}</span></div>
              <div className="flex justify-between"><span>Wages + employer cost</span><span>{row.actualCost == null ? "—" : fmtMoney(row.actualCost)}</span></div>
              <div className="mt-1 flex justify-between border-t border-border/60 pt-1 font-semibold">
                <span>Margin</span>
                <span>{margin == null ? "—" : `${fmtMoney(margin)}${row.actualAmount ? ` (${Math.round((margin / row.actualAmount) * 100)}%)` : ""}`}</span>
              </div>
            </div>
          </section>

          <section>
            <p className="mb-2 text-xs font-semibold text-muted-foreground">People {isAll ? "" : `· ${row.name}`} — fewest duties first</p>
            {list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border/60 px-3 py-4 text-center text-xs text-muted-foreground">{loading ? "Loading…" : "No attendance for this role yet."}</p>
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
                        <td data-label="Employee" className="px-3 py-1.5 font-medium">{p.name}</td>
                        {isAll && <td data-label="Role" className="px-2 py-1.5 text-muted-foreground">{p.designationName}</td>}
                        <td data-label="Duties" className="px-2 py-1.5 text-right">{n(p.billedDays)}</td>
                        <td data-label="Standard" className="px-2 py-1.5 text-right text-muted-foreground">{p.std ? n(p.std) : "—"}</td>
                        <td data-label="Difference" className={cn("px-2 py-1.5 text-right", p.std ? toneText[tone(p.billedDays, p.std)] : "text-muted-foreground")}>{p.std ? <Signed value={p.gap} fmt={n} /> : "—"}</td>
                        <td data-label="Bill" className="px-3 py-1.5 text-right">{fmtMoney(p.invoiceAmount)}</td>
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
