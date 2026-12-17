import { cn } from "@/lib/utils";
import { fmtMoney } from "@/lib/contract-finance";
import { roundDutyDays } from "@/lib/duty-days";

const formatDutyQty = (n: number) => roundDutyDays(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
import type { RoleCompare } from "@/lib/role-billing-compare";

const dash = <span className="text-muted-foreground">—</span>;
const money = (n: number | null) => (n == null ? dash : fmtMoney(n));
const duties = (n: number | null) => (n == null ? dash : formatDutyQty(n));

/**
 * Invoice breakdown: "All" + one toggle per contract role; each shows the agreement's
 * standard bill (people × duties × day rate) beside the actual bill from attendance.
 */
export function RoleBillingCompare({
  rows,
  total,
  selected,
  onSelect,
  loading,
}: {
  rows: RoleCompare[];
  total: RoleCompare;
  selected: string;
  onSelect: (key: string) => void;
  loading?: boolean;
}) {
  const row = selected === "all" ? total : rows.find((r) => r.key === selected) ?? total;
  const isAll = row.key === "all";
  const diff = row.actualAmount == null ? null : Math.round((row.actualAmount - row.standardAmount) * 100) / 100;
  const dutyDiff = row.actualDuties == null ? null : row.actualDuties - row.standardDuties;
  const margin = row.actualAmount == null || row.actualCost == null ? null : row.actualAmount - row.actualCost;
  const marginPct = margin != null && row.actualAmount ? Math.round((margin / row.actualAmount) * 100) : null;
  const pending = row.actualAmount == null;

  const pill = (key: string, label: string, count: number, off?: boolean) => (
    <button
      key={key}
      type="button"
      onClick={() => onSelect(key)}
      aria-pressed={selected === key}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        selected === key
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border/70 bg-background/70 text-foreground hover:bg-muted",
        off && selected !== key && "border-destructive/50 text-destructive",
      )}
    >
      {label}
      <span className={cn("tabular-nums", selected === key ? "opacity-80" : "text-muted-foreground")}>×{count}</span>
    </button>
  );

  return (
    <div data-role-billing-compare>
      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Standard vs actual billing
      </div>
      <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
        {pill("all", "All", total.people || total.actualPeople)}
        {rows.map((r) => pill(r.key, r.name, r.people || r.actualPeople, r.offContract))}
      </div>
      <div className="overflow-x-auto rounded-xl border border-border/60 bg-background/70">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border/60 text-[10px] uppercase tracking-wide text-muted-foreground">
              <th className="px-3 py-2 text-left font-medium">{isAll ? "All roles" : row.name}</th>
              <th className="px-3 py-2 text-right font-medium">Standard · agreement</th>
              <th className="px-3 py-2 text-right font-medium">Actual · attendance</th>
              <th className="px-3 py-2 text-right font-medium">Difference</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr className="border-t border-border/50">
              <td className="px-3 py-1.5 text-muted-foreground">People</td>
              <td className="px-3 py-1.5 text-right">{row.people}</td>
              <td className="px-3 py-1.5 text-right">{pending ? dash : row.actualPeople}</td>
              <td className="px-3 py-1.5 text-right">{pending ? dash : signed(row.actualPeople - row.people, String)}</td>
            </tr>
            {!isAll && (
              <tr className="border-t border-border/50">
                <td className="px-3 py-1.5 text-muted-foreground">Rate</td>
                <td className="px-3 py-1.5 text-right" colSpan={3}>
                  {row.offContract ? (
                    <span className="text-destructive">Not on the contract — no billing rate</span>
                  ) : (
                    <>
                      {fmtMoney(row.monthlyRate)} / month · {row.dutiesPerPerson} duties per person ·{" "}
                      <span className="font-semibold">₹{row.dayRate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span> per duty
                    </>
                  )}
                </td>
              </tr>
            )}
            <tr className="border-t border-border/50">
              <td className="px-3 py-1.5 text-muted-foreground">Duties</td>
              <td className="px-3 py-1.5 text-right">
                {isAll || row.offContract ? duties(row.standardDuties) : `${row.people} × ${row.dutiesPerPerson} = ${duties(row.standardDuties)}`}
              </td>
              <td className="px-3 py-1.5 text-right">{duties(row.actualDuties)}</td>
              <td className="px-3 py-1.5 text-right">{dutyDiff == null ? dash : signed(dutyDiff, formatDutyQty)}</td>
            </tr>
            <tr className="border-t border-border/50 bg-muted/30 font-semibold">
              <td className="px-3 py-2">Billing amount</td>
              <td className="px-3 py-2 text-right">{money(row.standardAmount)}</td>
              <td className="px-3 py-2 text-right">{loading && pending ? <span className="text-xs font-normal text-muted-foreground">Loading…</span> : money(row.actualAmount)}</td>
              <td className={cn("px-3 py-2 text-right", diff != null && diff < 0 && "text-destructive", diff != null && diff > 0 && "text-emerald-600")}>
                {diff == null ? dash : signed(diff, fmtMoney)}
                {diff != null && row.standardAmount > 0 && (
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">({Math.round((diff / row.standardAmount) * 100)}%)</span>
                )}
              </td>
            </tr>
            <tr className="border-t border-border/50">
              <td className="px-3 py-1.5 text-muted-foreground">Margin (bill − wages − employer cost)</td>
              <td className="px-3 py-1.5 text-right">{dash}</td>
              <td className="px-3 py-1.5 text-right">
                {margin == null ? dash : <>{fmtMoney(margin)}{marginPct != null && <span className="ml-1 text-[11px] text-muted-foreground">({marginPct}%)</span>}</>}
              </td>
              <td className="px-3 py-1.5" />
            </tr>
          </tbody>
        </table>
      </div>
      {pending && !loading && (
        <p className="mt-1.5 text-[11px] text-muted-foreground">Actual shows once attendance is marked for this period.</p>
      )}
    </div>
  );
}

function signed(n: number, fmt: (n: number) => string) {
  const text = fmt(Math.abs(n));
  if (Math.abs(n) < 0.005 || text === "₹0" || text === "0") return "0";
  return n > 0 ? `+${text}` : `−${text}`;
}
