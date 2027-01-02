import { OldRecordsButton } from "@/components/OldRecordsButton";
import { createFileRoute } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { PayrollTabs } from "@/components/PayrollTabs";
import { inr, OwedToUsRegister, useCanViewOwedToUs, useOwedToUs } from "@/components/OwedToUs";
import { owedTotals } from "@/lib/employee-recoveries";

export const Route = createFileRoute("/admin/payroll/owed-to-us")({
  head: () => ({
    meta: [
      { title: "Penalties & recoveries — Radiant" },
      { name: "description", content: "What employees owe Radiant and how payroll recovers it." },
    ],
  }),
  component: OwedToUsPage,
});

function OwedToUsPage() {
  const can = useCanViewOwedToUs();
  const q = useOwedToUs(undefined, can);
  const rows = q.data ?? [];
  const t = owedTotals(rows);
  const crumbs = [{ label: "Payroll", to: "/admin/payroll" }];
  if (!can) {
    return (
      <div className="space-y-4">
        <PageHeader title="Penalties & recoveries" crumbs={crumbs} />
        <div className="flex items-center gap-2 rounded-xl border p-6 text-sm text-muted-foreground">
          <Lock className="h-4 w-4" /> Penalties & recoveries is not switched on for you in Access Control
          (Payroll › Penalties & recoveries).
        </div>
      </div>
    );
  }
  const loading = q.isLoading;
  return (
    <div className="space-y-4">
      <PageHeader
        tabs={<PayrollTabs />}
        actions={<OldRecordsButton label="Old deductions" kinds={["deduction", "deduction_recovery", "salary_month", "extra_duty", "salary_payment", "addition_type", "deduction_type", "setting"]} />}
        title="Penalties & recoveries"
        description="What employees owe Radiant — uniform, advances, loans, fines and fees — and how much payroll has recovered."
        crumbs={crumbs}
        kpis={
          <>
            <PageStat
              label="Pending"
              value={loading ? "…" : inr(t.pending)}
              sub={`${t.people.toLocaleString("en-IN")} ${t.people === 1 ? "person" : "people"}`}
            />
            <PageStat
              label="Recovered"
              value={loading ? "…" : inr(t.recovered)}
              sub="From processed payslips"
            />
            <PageStat
              label="Total"
              value={loading ? "…" : inr(t.total)}
              sub="Everything recorded"
            />
            <PageStat
              label="Left — recover in F&F"
              value={loading ? "…" : inr(t.settle)}
              sub="Payroll can't recover"
              tone={t.settle > 0 ? "warning" : "default"}
            />
          </>
        }
      />
      <OwedToUsRegister
        rows={rows}
        loading={loading}
        error={q.isError ? (q.error as Error).message : null}
      />
    </div>
  );
}
