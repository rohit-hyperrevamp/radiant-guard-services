import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  HeartHandshake,
  HeartPulse,
  ShieldPlus,
  type LucideIcon,
} from "lucide-react";
import { statutoryHead, complianceMoney, type LedgerScope } from "@/lib/statutory-heads";
import { complianceMonthQuery } from "@/lib/compliance-month";
import { cn } from "@/lib/utils";
import { ACCENT_CHIP, type Accent } from "@/components/tile-theme";

const inr = complianceMoney;

export type InsuranceHeadKey = "gpaip" | "esic" | "wc";

export const INSURANCE_HEADS: Array<{
  key: InsuranceHeadKey;
  label: string;
  full: string;
  accent: Accent;
  icon: LucideIcon;
  /** substrings matched against deduction / contribution names */
  match: string[];
  /** substrings matched against policy names in the policy register */
  policyMatch: string[];
}> = [
  {
    key: "gpaip",
    label: "GPAIP",
    full: "Group Personal Accident Insurance Policy",
    accent: "sky",
    icon: ShieldPlus,
    match: ["gpaip", "personal accident"],
    policyMatch: ["gpaip", "personal accident"],
  },
  {
    key: "esic",
    label: "ESIC",
    full: "Employees' State Insurance",
    accent: "emerald",
    icon: HeartPulse,
    match: ["esic", "esi "],
    policyMatch: ["esic", "state insurance"],
  },
  {
    key: "wc",
    label: "WC",
    full: "Workmen's Compensation",
    accent: "amber",
    icon: HeartHandshake,
    match: ["workmen", "workman", "w.c.", "wc policy", "compensation policy"],
    policyMatch: ["workmen", "workman", "compensation"],
  },
];

export function monthRange(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
}

export const matchesHead = (name: string | null | undefined, head: InsuranceHeadKey) =>
  statutoryHead(name) === head;

function useInsuranceTotals(ym: string, scope: LedgerScope) {
  return useQuery({
    ...complianceMonthQuery(ym, scope),
    select: ({ deds, contribs }) => {
      const out: Record<InsuranceHeadKey, { amount: number; people: Set<string> }> = {
        gpaip: { amount: 0, people: new Set() },
        esic: { amount: 0, people: new Set() },
        wc: { amount: 0, people: new Set() },
      };

      for (const d of deds ?? []) {
        for (const h of INSURANCE_HEADS) {
          if (!matchesHead(d.deduction_name, h.key)) continue;
          out[h.key].amount += Number(d.computed_amount ?? d.amount ?? 0);
          if (d.candidate_id) out[h.key].people.add(d.candidate_id);
        }
      }
      for (const c of contribs ?? []) {
        for (const h of INSURANCE_HEADS) {
          if (!matchesHead(c.contribution_name, h.key)) continue;
          out[h.key].amount += Number(c.amount ?? 0);
          if (c.candidate_id) out[h.key].people.add(c.candidate_id);
        }
      }

      return {
        gpaip: { amount: out.gpaip.amount, people: out.gpaip.people.size },
        esic: { amount: out.esic.amount, people: out.esic.people.size },
        wc: { amount: out.wc.amount, people: out.wc.people.size },
      } as Record<InsuranceHeadKey, { amount: number; people: number }>;
    },
  });
}

/** `stacked`: one tile per row on wide screens (used beside the site registers list on Compliance). */
export function InsuranceHeadTiles({ ym, scope = "posted", stacked = false }: { ym: string; scope?: LedgerScope; stacked?: boolean }) {
  const { data, isLoading, isError } = useInsuranceTotals(ym, scope);
  const monthLabel = new Date(ym + "-01T00:00:00").toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });

  return (
    <section className="relative mb-4 min-w-0 overflow-hidden rounded-[var(--r-card,22px)] bg-card p-4 sm:p-6">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-normal leading-tight text-foreground">Insurance registers</h2>
        <span className="rounded-full bg-secondary px-3.5 py-1.5 text-xs text-foreground">{monthLabel}</span>
      </div>
      <div className={cn(stacked ? "grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-1 [&>*]:min-w-0" : "grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:gap-3 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))] [&>*]:min-w-0 max-lg:min-[420px]:[&>*:last-child:nth-child(odd)]:col-span-2")}>
        {INSURANCE_HEADS.map((h) => {
          const t = data?.[h.key];
          const Icon = h.icon;
          return (
            <Link
              key={h.key}
              to="/admin/compliance-insurance"
              search={{ ym, scope, head: h.key }}
              className={cn(
                "group relative flex min-h-[120px] flex-col overflow-hidden rounded-[var(--r-inner,14px)] bg-secondary/60 p-3 text-foreground transition-all duration-200 hover:-translate-y-0.5 sm:p-4",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm leading-tight text-foreground">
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

              <div className="display-num mt-4 whitespace-nowrap text-[24px] leading-none text-foreground sm:text-[26px]">
                {isError ? "Unavailable" : isLoading ? "—" : inr(t?.amount ?? 0)}
              </div>

              <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                <span className="truncate">
                  {isError
                    ? "Records could not be loaded"
                    : t && t.people > 0
                      ? `${t.people} employees`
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
