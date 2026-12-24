import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Landmark, PiggyBank, ReceiptText, ShieldHalf } from "lucide-react";
import { statutoryHead, complianceMoney, type LedgerScope } from "@/lib/statutory-heads";
import { complianceMonthQuery } from "@/lib/compliance-month";
import { cn } from "@/lib/utils";
import { ACCENT_CHIP, type Accent } from "@/components/tile-theme";

const inr = complianceMoney;

type HeadKey = "pt" | "epf" | "lwf" | "levy";

const HEADS: Array<{
  key: HeadKey;
  label: string;
  full: string;
  accent: Accent;
  icon: React.ComponentType<{ className?: string }>;
  to: string;
  /** substrings matched against deduction / contribution names */
  match: string[];
}> = [
  {
    key: "pt",
    label: "PT",
    full: "Professional Tax",
    accent: "violet",
    icon: ReceiptText,
    to: "/admin/compliance-pt",
    match: ["profession"],
  },
  {
    key: "epf",
    label: "EPF",
    full: "Provident Fund",
    accent: "emerald",
    icon: PiggyBank,
    to: "/admin/compliance-ledger",
    match: ["epf", "provident"],
  },
  {
    key: "lwf",
    label: "LWF",
    full: "Labour Welfare Fund",
    accent: "sky",
    icon: Landmark,
    to: "/admin/compliance-lwf",
    match: ["labour welfare", "lwf"],
  },
  {
    key: "levy",
    label: "Guard Board Levy",
    full: "Security Guards Board levy",
    accent: "amber",
    icon: ShieldHalf,
    to: "/admin/compliance-ledger",
    match: ["guard board", "sgb", "levy"],
  },
];

function monthRange(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
}

function useStatutoryTotals(ym: string, scope: LedgerScope) {
  return useQuery({
    ...complianceMonthQuery(ym, scope),
    select: ({ deds, contribs }) => {
      const totals: Record<HeadKey, { employee: number; employer: number; people: Set<string> }> = {
        pt: { employee: 0, employer: 0, people: new Set() },
        epf: { employee: 0, employer: 0, people: new Set() },
        lwf: { employee: 0, employer: 0, people: new Set() },
        levy: { employee: 0, employer: 0, people: new Set() },
      };

      const bucket = (name: string): HeadKey | null => {
        const key = statutoryHead(name);
        return key === "pt" || key === "epf" || key === "lwf" || key === "levy" ? key : null;
      };

      for (const d of deds ?? []) {
        const k = bucket(d.deduction_name ?? "");
        if (!k) continue;
        totals[k].employee += Number(d.computed_amount ?? d.amount ?? 0);
        if (d.candidate_id) totals[k].people.add(d.candidate_id);
      }
      for (const c of contribs ?? []) {
        const k = bucket(c.contribution_name ?? "");
        if (!k) continue;
        totals[k].employer += Number(c.amount ?? 0);
        if (c.candidate_id) totals[k].people.add(c.candidate_id);
      }

      return Object.fromEntries(
        Object.entries(totals).map(([k, v]) => [
          k,
          { employee: v.employee, employer: v.employer, people: v.people.size },
        ]),
      ) as Record<HeadKey, { employee: number; employer: number; people: number }>;
    },
  });
}

export function StatutoryHeadTiles({ ym, scope = "all" }: { ym: string; scope?: LedgerScope }) {
  const { data, isLoading, isError } = useStatutoryTotals(ym, scope);
  const monthLabel = new Date(ym + "-01T00:00:00").toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });

  return (
    <section className="mb-4 min-w-0 rounded-[var(--r-card)] bg-card p-4 sm:p-6">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-medium leading-tight text-foreground">Statutory registers</h2>
        <p className="text-[13px] text-muted-foreground">{monthLabel}</p>
      </div>
      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:gap-3 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))] [&>*]:min-w-0 max-lg:min-[420px]:[&>*:last-child:nth-child(odd)]:col-span-2">
        {HEADS.map((h) => {
          const t = data?.[h.key];
          const total = (t?.employee ?? 0) + (t?.employer ?? 0);
          const Icon = h.icon;
          return (
            <Link
              key={h.key}
              to={h.to}
              search={
                h.key === "pt" || h.key === "lwf" ? { ym, scope } : { ym, scope, head: h.key }
              }
              className={cn(
                "group relative flex min-h-[120px] flex-col overflow-hidden rounded-[var(--r-card)] bg-muted p-3 text-foreground transition-all duration-200 hover:-translate-y-0.5 sm:p-4",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-display text-[13px] font-semibold leading-tight text-foreground">
                    {h.label}
                  </p>
                  <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{h.full}</p>
                </div>
                <span
                  className={cn(
                    "grid h-8 w-8 shrink-0 place-items-center rounded-full bg-card/80 ring-1 ring-inset",
                    ACCENT_CHIP[h.accent],
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>

              <div className="mt-4 font-display text-[22px] font-bold leading-none tracking-tight whitespace-nowrap tabular-nums text-foreground sm:text-[26px]">
                {isError ? "Unavailable" : isLoading ? "—" : inr(total)}
              </div>

              <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                <span className="truncate">
                  {isError
                    ? "Records could not be loaded"
                    : t && t.people > 0
                      ? t.employer > 0
                        ? `${t.people} employees · EE ${inr(t.employee)} + ER ${inr(t.employer)}`
                        : `${t.people} employees`
                      : "No records this month"}
                </span>
                <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60 transition-opacity group-hover:opacity-100" />
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
