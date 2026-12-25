import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Clock3, IndianRupee, Lock, RefreshCw } from "lucide-react";
import { MisCompare, type MisDraft } from "@/components/month-check/MisCompare";
import { MonthCheckRegister } from "@/components/month-check/MonthCheckRegister";
import { useMonthCheck } from "@/components/month-check/use-month-check";
import { MONTH_LABELS, MonthYearPicker } from "@/components/MonthYearPicker";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { fmtMoney } from "@/lib/contract-finance";
import { runExport } from "@/lib/export-progress";
import { errorText } from "@/lib/form-copy";
import { checkSheets, misSheets, monthCheckWorkbook, type SheetRows } from "@/lib/month-check-export";
import { useCurrentPermissions } from "@/lib/rbac";
import { saveWorkbook } from "@/lib/save-file";
import { useSessionState } from "@/lib/use-session-state";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/invoice/month-check")({
  head: () => ({
    meta: [
      { title: "Month-end check | Radiant Guard Services" },
      { name: "description", content: "Attendance, payroll and invoice compared for every client, with only the differences shown." },
    ],
  }),
  component: MonthCheckPage,
});

const CRUMBS = [{ label: "Invoice", to: "/admin/invoice" }];
type View = "check" | "mis";
type Tab = "difference" | "pending" | "matching" | "all";

function MonthCheckPage() {
  const { canSwitch, canExport, isLoading } = useCurrentPermissions();
  const allowed = canSwitch("invoice", "month_check");
  const check = useMonthCheck(allowed);
  const [view, setView] = useSessionState<View>("invoice.month-check:view", "check");
  const [tab, setTab] = useSessionState<Tab>("invoice.month-check:tab", "difference");
  const [draft, setDraft] = useState<MisDraft | null>(null);

  if (!allowed) {
    return (
      <div className="space-y-4">
        <PageHeader title="Month-end check" crumbs={CRUMBS} />
        {!isLoading && (
          <div className="flex items-center gap-2 rounded-[var(--r-card)] bg-card p-6 text-sm text-muted-foreground">
            <Lock className="h-4 w-4 shrink-0" /> Month-end check is not switched on for you in Access Control (Invoice › Month-end check).
          </div>
        )}
      </div>
    );
  }

  const { summary: s, results, loading, error, total, done, failed } = check;
  const month = `${MONTH_LABELS[check.monthIdx]} ${check.year}`;
  const waiting = loading || (!error && results.length > 0 && done + failed < total);
  const unknown = loading || !!error;
  const n = (v: number) => (unknown ? "…" : v.toLocaleString("en-IN"));
  const show = (t: Tab) => () => { setView("check"); setTab(t); };
  const save = (title: string, name: string, build: () => SheetRows[]) => void runExport({ title }, async (progress) => {
    await progress.step("Preparing the sheets");
    const XLSX = await import("xlsx-js-style");
    const wb = monthCheckWorkbook(XLSX, build());
    await progress.step("Saving the file");
    await saveWorkbook(XLSX, wb, name);
  });
  // A half-finished check must never leave as a finished report.
  const mayExport = canExport("invoice") && !waiting && !error && failed === 0 && results.length > 0;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Month-end check"
        crumbs={CRUMBS}
        description="Attendance, payroll and invoice compared for every client. Only looks; changes nothing."
        tabs={
          <RegisterTabs
            label="View" value={view} onChange={(v) => setView(v as View)}
            items={[{ value: "check", label: "Our records" }, { value: "mis", label: "Client's MIS" }]}
          />
        }
        actions={
          <>
            <MonthYearPicker
              className="rounded-full"
              value={`${check.year}-${String(check.monthIdx + 1).padStart(2, "0")}`}
              onChange={(ym) => { const [y, m] = ym.split("-").map(Number); check.setPeriod(y, m - 1); }}
            />
            <Button variant="outline" className="rounded-full" onClick={check.refresh} disabled={waiting}>
              <RefreshCw className={cn("mr-1.5 h-4 w-4", waiting && "animate-spin")} /> Check again
            </Button>
          </>
        }
        kpis={
          <>
            <PageStat label="Clients checked" value={n(s.checked)} sub={unknown ? month : `${s.matching.toLocaleString("en-IN")} matching`} icon={CheckCircle2} onClick={show("all")} />
            <PageStat label="With a difference" value={n(s.difference)} sub={unknown ? undefined : `${s.withoutValue.toLocaleString("en-IN")} without an amount`} icon={AlertTriangle} onClick={show("difference")} />
            <PageStat label="Still pending" value={n(s.pending)} sub={unknown ? undefined : `${fmtMoney(s.toInvoice)} to invoice`} icon={Clock3} onClick={show("pending")} />
            <PageStat label="Value of differences" value={unknown ? "…" : fmtMoney(s.value)} sub="Before GST" icon={IndianRupee} onClick={show("difference")} />
          </>
        }
      />
      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] bg-card p-5 text-sm text-destructive">
          {errorText(error, "The month could not be checked right now.")}
          <Button variant="outline" size="sm" className="rounded-full" onClick={check.refresh}>Try again</Button>
        </div>
      ) : (
        <>
          {waiting && total > 0 && (
            <div role="status" className="rounded-[var(--r-card)] bg-card px-5 py-4">
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <span className="text-foreground">Working out duties and amounts</span>
                <span className="tabular-nums text-muted-foreground">{`${done.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}`}</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-[var(--page,var(--accent))] transition-[width] motion-reduce:transition-none" style={{ width: `${(100 * done) / total}%` }} />
              </div>
            </div>
          )}
          {failed > 0 && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] bg-card px-5 py-4 text-[13px] text-destructive">
              {`${failed.toLocaleString("en-IN")} clients could not be worked out. They are not counted as matching.`}
              <Button variant="outline" size="sm" className="rounded-full" onClick={check.retryFailed}>Try again</Button>
            </div>
          )}
          {!unknown && view === "check" && s.pending > 0 && (
            <p className="px-1 text-[13px] text-muted-foreground">
              {`Pending: no attendance ${s.steps.no_attendance.toLocaleString("en-IN")} · not approved ${s.steps.not_approved.toLocaleString("en-IN")} · payroll not processed ${s.steps.not_processed.toLocaleString("en-IN")} · not invoiced ${s.steps.not_invoiced.toLocaleString("en-IN")}`}
            </p>
          )}
          {view === "check" ? (
            <MonthCheckRegister
              results={results} loading={waiting} tab={tab} onTab={setTab}
              onExport={mayExport ? () => save(`Month-end check · ${month}`, `Month-end check_${month}.xlsx`, () => checkSheets(month, results, s)) : null}
            />
          ) : (
            <MisCompare
              results={results} checking={waiting} draft={draft} onDraft={setDraft}
              onExport={mayExport ? (file, res) => save(`Client's MIS comparison · ${month}`, `MIS comparison_${month}.xlsx`, () => misSheets(month, file, res)) : null}
            />
          )}
        </>
      )}
    </div>
  );
}
