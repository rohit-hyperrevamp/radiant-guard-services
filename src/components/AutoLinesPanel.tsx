import { useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import type { AutoLine } from "@/lib/employee-recoveries";
import { cn } from "@/lib/utils";

const inr = (n: number) =>
  `₹${(Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Person = { id: string; employeeCode: string; name: string };

/**
 * "Added automatically this month": every payslip line payroll put there by itself — a debt part
 * (uniform hand-over, advance, fine…) or a periodic pay-out (bonus at the end of its quarter/year) —
 * with where it came from, so whoever runs payroll never has to guess.
 */
export function AutoLinesPanel({ lines, people }: { lines: AutoLine[]; people: Person[] }) {
  const [open, setOpen] = useState(true);
  if (!lines.length) return null;
  const who = new Map(people.map((p) => [p.id, p]));
  const recovered = lines.filter((l) => l.kind === "recovery").reduce((s, l) => s + l.amount, 0);
  const paidOut = lines.filter((l) => l.kind === "payout").reduce((s, l) => s + l.amount, 0);
  const sorted = [...lines].sort(
    (a, b) =>
      (who.get(a.candidateId)?.name ?? "").localeCompare(who.get(b.candidateId)?.name ?? "") ||
      a.kind.localeCompare(b.kind),
  );
  return (
    <section className="rounded-xl border border-sky-500/30 bg-sky-500/5" data-auto-lines>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <Sparkles className="h-4 w-4 shrink-0 text-sky-600" />
          <span className="truncate">Added automatically this month ({lines.length})</span>
        </span>
        <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          {recovered > 0 && <span>Recovered {inr(recovered)}</span>}
          {paidOut > 0 && <span>Paid out {inr(paidOut)}</span>}
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && (
        <div className="overflow-x-auto border-t border-sky-500/20">
          <table className="ios-table w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-4 py-2">Employee</th>
                <th className="px-4 py-2">Payslip line</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">Where it came from</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((l, i) => {
                const p = who.get(l.candidateId);
                return (
                  <tr key={`${l.candidateId}-${l.line}-${i}`}>
                    <td className="px-4 py-2" data-label="Employee">
                      <span className="font-medium">{p?.name ?? "—"}</span>{" "}
                      <span className="text-xs text-muted-foreground">{p?.employeeCode}</span>
                    </td>
                    <td className="px-4 py-2" data-label="Payslip line">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs",
                          l.kind === "payout"
                            ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                            : "bg-orange-500/15 text-orange-800 dark:text-orange-300",
                        )}
                      >
                        {l.kind === "payout" ? "Earning" : "Deduction"}
                      </span>{" "}
                      {l.line}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums" data-label="Amount">
                      {l.kind === "payout" ? "+" : "−"}
                      {inr(l.amount)}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground" data-label="Where it came from" data-wrap="true" style={{ maxWidth: "none", minWidth: "24rem" }}>
                      {l.source}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
