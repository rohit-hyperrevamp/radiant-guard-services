import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import { FixLink } from "@/components/month-check/FixLink";
import { Button } from "@/components/ui/button";
import { WhyHint } from "@/components/WhyHint";
import type { SiteMoney } from "@/lib/month-check";
import { preApprovalCheck, type CheckInvoice, type CheckPayrollRow } from "@/lib/pre-approval-check";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

const HOW = {
  title: "What was checked",
  why: [
    "Duties on the attendance sheet, in payroll and on the invoice, worked out from today's saved attendance and contract.",
    "PF and ESIC against the contract's own rule and limit, and every line against its total.",
    "Payslips already processed are compared on the Month-end check page.",
  ],
  tone: "info" as const,
};

/** "Check before you approve": warns, never blocks and never changes anything. */
export function PreApprovalCheck({ unitId, start, end, stage, rows, invoice, office, version }: {
  unitId: string;
  start: string;
  end: string;
  stage: "payroll" | "invoice";
  /** The payroll page's own lines; the invoice reads them with the one comparison load. */
  rows?: CheckPayrollRow[];
  invoice?: CheckInvoice;
  office?: boolean;
  /** Changes when the page's own figures change, so the comparison is read again. */
  version: string;
}) {
  const { can } = useCurrentPermissions();
  const hasSession = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["pre-approval-check", unitId, start, end, version],
    enabled: hasSession,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { loadSiteMoney } = await import("@/lib/month-check-load");
      let payrollRows: CheckPayrollRow[] = [];
      const money = await loadSiteMoney(new Map([[unitId, { start, end }]]), undefined, null, (_id, list) => { payrollRows = list; });
      return { money: (money.get(unitId) ?? null) as SiteMoney | null, payrollRows };
    },
  });
  const seesPayroll = can("payroll", "view");
  const result = useMemo(
    () => preApprovalCheck({ stage, money: q.data?.money, rows: rows ?? (seesPayroll ? q.data?.payrollRows ?? null : null), invoice, office }),
    [stage, q.data, rows, seesPayroll, invoice, office],
  );

  if (q.isPending || q.isPlaceholderData) {
    return <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground print:hidden"><Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden /> Checking this month…</p>;
  }
  const failed = !q.data;
  if (!failed && !result.items.length) {
    return (
      <div role="status" className="flex items-start gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-[13px] leading-snug text-emerald-900 dark:text-emerald-200 print:hidden">
        <CheckCircle2 className="mt-px h-4 w-4 shrink-0" aria-hidden />
        <p className="min-w-0 break-words">{result.summary}{result.note ? ` ${result.note}` : ""}<WhyHint glyph="i" why={HOW} /></p>
      </div>
    );
  }
  return (
    <section aria-label="Check before you approve" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 print:hidden">
      <h3 className="flex items-start gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">{stage === "payroll" ? "Check before you approve" : "Check before you generate the invoice"}<WhyHint glyph="i" why={HOW} /></span>
      </h3>
      <ul className="mt-1 divide-y divide-amber-500/25">
        {result.items.map((i) => (
          <li key={i.key} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <p className="break-words text-[13px] font-medium text-foreground">{i.title}</p>
              <p className="mt-0.5 break-words text-[13px] leading-snug text-foreground/80">{i.reason}</p>
            </div>
            {i.fix !== stage && <div className="shrink-0"><FixLink unitId={unitId} start={start} end={end} fix={i.fix} compact /></div>}
          </li>
        ))}
        {failed && (
          <li className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <p className="min-w-0 break-words text-[13px] leading-snug text-foreground/80">The attendance sheet, payroll and invoice could not be compared just now.</p>
            <Button size="sm" variant="outline" className="shrink-0 self-start rounded-full" disabled={q.isFetching} onClick={() => void q.refetch()}>Try again</Button>
          </li>
        )}
      </ul>
      <p className="text-xs text-muted-foreground">This is only a warning. You can still go on.</p>
    </section>
  );
}
