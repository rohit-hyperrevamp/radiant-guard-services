import { PayrollTabs } from "@/components/PayrollTabs";
import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, PageStat } from "@/components/PageHeader";
import {
  HeldPayLocked,
  HeldPayRegister,
  inr,
  useCanViewHeldPay,
  useHeldPay,
} from "@/components/HeldPay";
import { heldPayTotals } from "@/lib/held-pay";

export const Route = createFileRoute("/admin/payroll/held-pay")({
  head: () => ({
    meta: [
      { title: "Allowance payable — Radiant" },
      {
        name: "description",
        content: "Money owed to employees later: quarterly, half-yearly and yearly pay.",
      },
    ],
  }),
  component: HeldPayPage,
});

function HeldPayPage() {
  const can = useCanViewHeldPay();
  const q = useHeldPay(undefined, can);
  const lines = q.data ?? [];
  const t = heldPayTotals(lines);
  const crumbs = [{ label: "Payroll", to: "/admin/payroll" }];
  if (!can) {
    return (
      <div className="space-y-4">
        <PageHeader title="Allowance payable" crumbs={crumbs} tabs={<PayrollTabs />} />
        <HeldPayLocked />
      </div>
    );
  }
  const loading = q.isLoading;
  return (
    <div className="space-y-4">
      <PageHeader
        tabs={<PayrollTabs />}
        title="Allowance payable"
        description="What we owe employees later — bonus and other quarterly, half-yearly or yearly pay built up from processed payslips."
        crumbs={crumbs}
        kpis={
          <>
            <PageStat
              label="Still owed"
              value={loading ? "…" : inr(t.owed)}
              sub={`${t.people.toLocaleString("en-IN")} ${t.people === 1 ? "person" : "people"}`}
            />
            <PageStat
              label="Due now"
              value={loading ? "…" : inr(t.due)}
              sub="Cycle ended, not paid"
              tone={t.due > 0 ? "warning" : "default"}
            />
            <PageStat
              label="Expected at cycle end"
              value={loading ? "…" : inr(t.expected)}
              sub="Cycles still building up"
            />
            <PageStat
              label="Paid so far"
              value={loading ? "…" : inr(t.paid)}
              sub="In payroll or by hand"
            />
          </>
        }
      />
      <HeldPayRegister
        lines={lines}
        loading={loading}
        error={q.isError ? (q.error as Error).message : null}
      />
    </div>
  );
}
