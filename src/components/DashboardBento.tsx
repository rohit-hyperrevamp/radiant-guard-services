import { fmtMargin, marginOnBill } from "@/lib/margin";
import type * as React from "react";
import { CardInfo } from "@/components/WhyHint";
import { DASHBOARD_RENEWAL_DAYS } from "@/lib/contract-renewals";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, FileText, Printer, Users } from "lucide-react";

import { CardGeometry, RingDial } from "@/components/Gauge";
import { DotMatrix, PillBars, NEGATIVE, PAGE, PAGE_SOFT, SlitRing, SlitStack, shade } from "@/components/viz/Viz";
import { fmtMoneyCompact } from "@/lib/contract-finance";
import { cn } from "@/lib/utils";

/**
 * Dashboard hero in the reference ("Fingoals") layout: a dot-grid breakdown card,
 * an ink promo card, two small stat cards, a striped bar chart card and a
 * segmented half-gauge. Every figure comes from data the dashboard already loads.
 */
type StatusCounts = {
  approved: number;
  pending: number;
  draft: number;
  rejected: number;
  open: number;
  processed: number;
};

export type BentoFinance = {
  committedPayroll: number;
  actualPayroll: number;
  committedInvoice: number;
  actualInvoice: number;
  employer: number;
};

const card = "relative overflow-hidden rounded-[var(--r-card)] bg-card p-4 sm:p-6";

function ArrowChip({ to, dark = false, label }: { to: string; dark?: boolean; label: string }) {
  return (
    <Link
      to={to}
      aria-label={label}
      className={cn(
        "grid h-10 w-10 shrink-0 place-items-center rounded-full transition-transform hover:-translate-y-0.5",
        dark ? "bg-white text-neutral-900" : "bg-card text-foreground ring-1 ring-border",
      )}
    >
      <ArrowUpRight className="h-4 w-4" />
    </Link>
  );
}

/* ---------- Workflow breakdown: one dot-matrix lane per stage ---------- */
const STAGE_COLORS = {
  done: PAGE,
  waiting: `color-mix(in oklab, ${PAGE} 55%, ${PAGE_SOFT})`,
  open: `color-mix(in oklab, ${PAGE_SOFT} 85%, var(--foreground) 6%)`,
};

function BreakdownCard({
  monthLabel,
  sheet,
  run,
  invoice,
  loading = false,
}: {
  monthLabel: string;
  sheet: StatusCounts | null;
  run: StatusCounts | null;
  invoice: StatusCounts | null;
  /** Counts still on their way: show that, never "0 sites". */
  loading?: boolean;
}) {
  const sum = (c: StatusCounts) => c.approved + c.pending + c.open + c.draft + c.processed;
  const rows = [
    sheet && {
      label: "Attendance",
      done: sheet.approved + sheet.processed,
      waiting: sheet.pending,
      open: sheet.open,
      total: sum(sheet),
    },
    run && {
      label: "Payroll",
      done: run.approved + run.processed,
      waiting: run.pending,
      open: run.open,
      total: sum(run),
    },
    invoice && {
      label: "Invoicing",
      done: invoice.approved + invoice.processed,
      waiting: invoice.pending,
      open: invoice.open,
      total: sum(invoice),
    },
  ].filter(Boolean) as Array<{
    label: string;
    done: number;
    waiting: number;
    open: number;
    total: number;
  }>;
  const sites = Math.max(0, ...rows.map((r) => r.total));
  return (
    <div className={cn(card, "flex h-full flex-col", rows.length > 1 && "min-h-[300px]")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-normal text-foreground">Workflow Breakdown<CardInfo k="workflow" /></h2>
          <div className="mt-2 display-num text-[32px] leading-none text-foreground">
            {loading ? "…" : sites.toLocaleString("en-IN")}{" "}
            <span className="text-base font-normal text-muted-foreground">sites</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">{loading ? "Counting this period…" : "Stage completion this period"}</div>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm text-foreground ring-1 ring-border">
            {monthLabel}
          </span>
          <ArrowChip to="/admin/attendance" label="Open attendance" />
        </div>
      </div>
      <div className={cn("relative space-y-3 pt-5", rows.length > 1 && "mt-auto")}>
        {loading ? (
          <div role="status" aria-label="Counting sites" className="space-y-3">
            {[0, 1, 2].map((i) => <div key={i} className="h-[70px] animate-pulse rounded-[var(--r-inner)] bg-secondary/60" />)}
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No workflow data for this period yet.</p>
        ) : (
          rows.map((r) => {
            const pct = r.total > 0 ? Math.round((100 * r.done) / r.total) : 0;
            return (
              <div
                key={r.label}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[var(--r-inner)] bg-secondary/60 p-3 sm:grid-cols-[96px_minmax(0,1fr)_auto] sm:gap-4"
                title={`${r.label}: ${r.done} done · ${r.waiting} waiting · ${r.open} open of ${r.total}`}
              >
                <div className="min-w-0">
                  <div className="text-sm text-foreground">{r.label}</div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                    {r.done.toLocaleString("en-IN")} / {r.total.toLocaleString("en-IN")}
                  </div>
                </div>
                <DotMatrix
                  cols={34}
                  rows={2}
                  className="order-last col-span-2 sm:order-none sm:col-span-1"
                  series={[
                    { label: "Done", value: r.done, color: STAGE_COLORS.done },
                    { label: "Waiting", value: r.waiting, color: STAGE_COLORS.waiting },
                    { label: "Open", value: r.open, color: STAGE_COLORS.open },
                  ]}
                />
                <SlitRing value={r.done} max={Math.max(1, r.total)} size={46} segments={24}>
                  <span className="text-[11px] font-medium tabular-nums text-foreground">{pct}%</span>
                </SlitRing>
              </div>
            );
          })
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] text-muted-foreground">
          {(
            [
              [STAGE_COLORS.done, "Approved / processed"],
              [STAGE_COLORS.waiting, "Submitted / ready"],
              [STAGE_COLORS.open, "Open"],
            ] as Array<[string, string]>
          ).map(([c, l]) => (
            <span key={l} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />
              {l}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------- Pill columns (solid + striped): committed vs actual ---------- */
function BarsCard({
  finance,
  showInvoice,
  monthLabel,
}: {
  finance: BentoFinance | null;
  showInvoice: boolean;
  monthLabel: string;
}) {
  const bars = finance
    ? [
        { label: "Committed payroll", short: "Pay plan", v: finance.committedPayroll },
        { label: "Actual payroll", short: "Pay so far", v: finance.actualPayroll },
        ...(showInvoice
          ? [
              { label: "Committed invoice", short: "Bill plan", v: finance.committedInvoice },
              { label: "Actual invoice", short: "Billed so far", v: finance.actualInvoice },
            ]
          : []),
      ]
    : [];
  const headline = showInvoice ? finance?.actualInvoice : finance?.actualPayroll;
  const committed = showInvoice ? finance?.committedInvoice : finance?.committedPayroll;
  const pct = finance && committed ? (100 * (headline ?? 0)) / committed : null;
  const colorOf = (i: number) => shade(i, bars.length);
  return (
    <div className={cn(card, "flex h-full min-h-[300px] flex-col")}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-normal text-foreground">
          {showInvoice ? "Billing vs Payroll" : "Payroll"}
          <CardInfo k={showInvoice ? "billing_vs_payroll" : "payroll_so_far"} />
        </h2>
        <ArrowChip to={showInvoice ? "/admin/invoice" : "/admin/payroll"} label="Open register" />
      </div>
      <div className="mt-4 grid flex-1 gap-5 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.6fr)]">
        <div className="flex flex-col">
          <span className="w-fit rounded-full bg-secondary px-3.5 py-1.5 text-xs text-foreground">
            {monthLabel}
          </span>
          <div className="display-num mt-5 text-[32px] text-foreground">
            {finance ? fmtMoneyCompact(headline ?? 0) : "—"}
          </div>
          <div className="mt-2 text-sm text-muted-foreground">
            {showInvoice ? "Invoice earned so far" : "Payroll earned so far"} this month
          </div>
          <div className="mt-auto pt-4">
            <div className="display-num text-[24px]" style={{ color: PAGE }}>
              {pct == null ? "—" : `${pct.toFixed(1)}%`}
            </div>
            <span className="text-xs text-muted-foreground">of the full-month commitment</span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col justify-end gap-3">
          {finance ? (
            <PillBars
              series={bars.map((b, i) => ({ label: b.label, value: b.v, color: colorOf(i) }))}
              height={170}
              showLabels={false}
            />
          ) : (
            <div className="h-[130px] animate-pulse rounded-[var(--r-inner)] bg-secondary" />
          )}
          <div className={cn("grid gap-2", bars.length > 2 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2")}>
            {bars.map((b, i) => (
              <div key={b.label} className="min-w-0 rounded-[var(--r-inner)] bg-secondary/60 px-2.5 py-2" title={b.label}>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(i) }} />
                  <span className="truncate">{b.short}</span>
                </div>
                <div className="mt-0.5 truncate text-[13px] font-medium tabular-nums text-foreground">{fmtMoneyCompact(b.v)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Segmented half gauge (reference: "Financial Balance") ---------- */
function GaugeCard({
  finance,
  showInvoice,
}: {
  finance: BentoFinance | null;
  showInvoice: boolean;
}) {
  const SEG = 24;
  const profit = finance ? finance.actualInvoice - finance.actualPayroll - finance.employer : 0;
  const value = finance
    ? showInvoice
      ? marginOnBill(finance.actualInvoice, profit)
      : finance.committedPayroll > 0
        ? (100 * finance.actualPayroll) / finance.committedPayroll
        : 0
    : null;
  // Margin reads on a 0–20% scale (a typical contract margin range); completion on 0–100%.
  const scale = showInvoice ? 20 : 100;
  const filled = value == null ? 0 : Math.max(0, Math.min(SEG, Math.round((value / scale) * SEG)));
  const cx = 110;
  const cy = 108;
  return (
    <div className={cn(card, "flex h-full min-h-[300px] flex-col")}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-normal text-foreground">
          {showInvoice ? "Profit Margin" : "Payroll Completion"}
          <CardInfo k={showInvoice ? "profit_margin" : "payroll_completion"} />
        </h2>
        <ArrowChip to={showInvoice ? "/admin/invoice" : "/admin/payroll"} label="Open details" />
      </div>
      <div className="mt-3 flex gap-5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-sky" />
          Scale
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-accent" />
          This month
        </span>
      </div>
      <div className="relative mx-auto mt-2 w-full max-w-[240px]">
        <svg
          viewBox="0 0 220 120"
          className="w-full"
          role="img"
          aria-label={value == null ? (finance ? "No ready client has a total yet" : "Loading") : showInvoice ? fmtMargin(value) : `${value.toFixed(1)}%`}
        >
          {Array.from({ length: SEG }).map((_, i) => {
            const a = Math.PI - (i + 0.5) * (Math.PI / SEG);
            const r1 = 72;
            const r2 = 100;
            return (
              <line
                key={i}
                x1={cx + r1 * Math.cos(a)}
                y1={cy - r1 * Math.sin(a)}
                x2={cx + r2 * Math.cos(a)}
                y2={cy - r2 * Math.sin(a)}
                strokeWidth={9}
                strokeLinecap="round"
                className={i < filled ? "stroke-accent" : "stroke-sky"}
                style={i < filled ? undefined : { opacity: 0.55 }}
              />
            );
          })}
        </svg>
        <div className="absolute inset-x-0 bottom-1 text-center">
          <div className="display-num text-[28px] text-foreground" style={value != null && value < 0 ? { color: NEGATIVE } : undefined}>
            {value == null ? "—" : showInvoice ? fmtMargin(value) : `${value.toFixed(1)}%`}
          </div>
          <div className="text-xs text-muted-foreground">
            {showInvoice ? (finance && value == null ? "no ready client has a total yet" : "profit ÷ invoice") : "of committed payroll"}
          </div>
        </div>
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 rounded-full px-4 py-2 text-xs text-muted-foreground ring-1 ring-border">
        <span>
          {showInvoice ? "Profit this month" : "Earned so far"}{" "}
          <span className="font-medium text-foreground">
            {finance ? fmtMoneyCompact(showInvoice ? profit : finance.actualPayroll) : "—"}
          </span>
        </span>
        <span className="rounded-full bg-brand-soft px-2 py-0.5 text-accent">
          {showInvoice ? `scale 0–${scale}%` : "MTD"}
        </span>
      </div>
    </div>
  );
}

export function DashboardBento({
  monthLabel,
  loading = false,
  sheet,
  run,
  invoice,
  employees,
  contractsActive,
  renewals,
  finance,
  marginFinance,
  showInvoice,
  showFinance,
  showPayroll = true,
}: {
  monthLabel: string;
  /** Site counts still loading (the workflow card keeps its place). */
  loading?: boolean;
  sheet: StatusCounts | null;
  run: StatusCounts | null;
  invoice: StatusCounts | null;
  employees: number | null;
  contractsActive: number | null;
  renewals: number | null;
  finance: BentoFinance | null;
  /** Profit Margin = invoiced (Processed) client sites only, same set as Client Profitability. */
  marginFinance?: BentoFinance | null;
  showInvoice: boolean;
  showFinance: boolean;
  /** Payroll Register shortcut — only for people with Payroll access. */
  showPayroll?: boolean;
}) {
  // Each card appears only when its data module is visible; the grid closes up around hidden cards.
  const showWorkflow = loading || !!(sheet || run || invoice);
  const showRenewals = renewals != null;
  // An employee count alone is not worth a row (the Employees tile below carries it).
  if (!showWorkflow && !showRenewals && !showPayroll && !showFinance) return null;
  const showEmployees = employees != null;

  const renewalsCard = (
    <div className="page-hero flex h-full min-h-[160px] flex-col justify-between p-4 sm:p-6">
      <CardGeometry tone="light" className="-right-12 -top-12 h-48 w-48" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="text-[20px] leading-tight sm:text-[22px]">
          <span className="font-normal text-white/80">Agreement </span>
          <span className="font-medium">Renewals</span>
          <br />
          <span className="font-normal text-white/80">due in </span>
          <span className="font-medium">60 days</span>
          <CardInfo k="renewals" />
        </div>
        <RingDial
          value={renewals ?? 0}
          max={Math.max(1, contractsActive ?? 0)}
          tone={renewals ? "warn" : "good"}
          size={68}
          thickness={8}
          track="rgb(255 255 255 / 0.14)"
          display={renewals == null ? "—" : renewals.toLocaleString("en-IN")}
          valueClassName="text-white text-[18px]"
          className="shrink-0"
        />
      </div>
      <div className="relative mt-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-white/80">
          of {contractsActive == null ? "—" : contractsActive.toLocaleString("en-IN")} active contracts
        </span>
        <Link
          to="/admin/contracts/client-contracts"
          search={{ renewals: DASHBOARD_RENEWAL_DAYS }}
          className="inline-flex items-center gap-2 rounded-full bg-accent py-1.5 pl-4 pr-1.5 text-sm text-white"
        >
          Review renewals
          <span className="grid h-8 w-8 place-items-center rounded-full bg-white/20">
            <ArrowUpRight className="h-4 w-4" />
          </span>
        </Link>
      </div>
    </div>
  );

  const employeesCard = (
    <div className={cn(card, "flex h-full min-h-[150px] flex-col")}>
      <CardGeometry className="-right-14 -top-14" />
      <div className="relative flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ring-border">
          <Users className="h-4 w-4" />
        </span>
        <span className="text-sm leading-tight text-muted-foreground">
          Active
          <br />
          employees<CardInfo k="emp" />
        </span>
      </div>
      <div className="display-num relative mt-auto pt-3 text-[30px] text-foreground">
        {employees == null ? "—" : employees.toLocaleString("en-IN")}
      </div>
      <div className="relative mt-2 flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">Active &amp; enabled</span>
        <Link
          to="/admin/employees"
          aria-label="Open employees"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-foreground ring-1 ring-border transition hover:bg-secondary"
        >
          <ArrowUpRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );

  const runTotal = run ? run.processed + run.approved + run.pending + run.open : 0;
  const payrollCard = (
    <Link to="/admin/payroll" className="glass-ink relative flex h-full min-h-[150px] flex-col overflow-hidden rounded-[var(--r-card)] p-4 sm:p-5">
      <CardGeometry tone="light" className="-bottom-12 -right-12 top-auto" />
      <div className="relative flex items-center gap-2">
        <span className="mr-auto grid h-9 w-9 place-items-center rounded-full text-white ring-1 ring-white/40">
          <Printer className="h-4 w-4" />
        </span>
        <span className="grid h-9 w-9 place-items-center rounded-full bg-white text-neutral-900">
          <FileText className="h-4 w-4" />
        </span>
        <span className="grid h-9 w-9 place-items-center rounded-full bg-white text-neutral-900">
          <ArrowUpRight className="h-4 w-4" />
        </span>
      </div>
      {run && runTotal > 0 && (
        <div className="relative mt-4 space-y-1.5">
          <SlitStack
            segments={28}
            height={10}
            label={`Payroll: ${run.processed} processed, ${run.approved} approved, ${run.pending} ready, ${run.open} open`}
            series={[
              { label: "Processed", value: run.processed, color: "rgb(255 255 255)" },
              { label: "Approved", value: run.approved, color: "rgb(255 255 255 / 0.7)" },
              { label: "Ready", value: run.pending, color: "rgb(255 255 255 / 0.45)" },
              { label: "Open", value: run.open, color: "rgb(255 255 255 / 0.16)" },
            ]}
          />
          <div className="text-[11px] tabular-nums text-white/70">
            {run.processed.toLocaleString("en-IN")} of {runTotal.toLocaleString("en-IN")} sites processed · {run.open.toLocaleString("en-IN")} open
          </div>
        </div>
      )}
      <span className="relative mt-auto inline-flex w-fit items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/80">
        Track and print
      </span>
      <span className="relative mt-2 text-[20px] font-medium leading-tight text-white">Payroll Register<CardInfo k="payroll_register" /></span>
    </Link>
  );

  // Side cards beside the workflow card. Renewals is the wide one; the small cards share a row.
  const small = [showEmployees && employeesCard, showPayroll && payrollCard].filter(Boolean) as React.ReactNode[];
  const sideCount = (showRenewals ? 1 : 0) + small.length;
  // Grid rules (no blank cells for any permission mix):
  // phones = one column; lg = 12 columns. Workflow 7 + side stack 5 when both exist, else full width.
  // Without the workflow card the side cards share the row by weight (renewals counts double).
  const weight = (showRenewals ? 2 : 0) + small.length;
  const unit = weight > 0 ? 12 / weight : 12;
  const SPAN: Record<number, string> = { 3: "lg:col-span-3", 4: "lg:col-span-4", 6: "lg:col-span-6", 8: "lg:col-span-8", 12: "lg:col-span-12" };
  return (
    <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-12">
      {showWorkflow && (
        <div className={cn("h-full min-w-0", sideCount > 0 ? "lg:col-span-7" : "lg:col-span-12")}>
          <BreakdownCard monthLabel={monthLabel} loading={loading} sheet={sheet} run={run} invoice={invoice} />
        </div>
      )}
      {showWorkflow && sideCount > 0 && (
        <div
          className={cn(
            "grid min-w-0 gap-3 sm:gap-4 lg:col-span-5",
            showRenewals && small.length > 0 && "lg:grid-rows-[minmax(0,1fr)_minmax(0,1fr)]",
            !showRenewals && small.length > 1 && "lg:grid-rows-2",
          )}
        >
          {showRenewals && renewalsCard}
          {small.length > 0 && (
            <div
              className={cn(
                "grid min-w-0 gap-3 sm:gap-4",
                small.length > 1 ? "grid-cols-2" : "grid-cols-1",
                // Stacked vertically (no renewals card): one per row on desktop so the column fills.
                !showRenewals && small.length > 1 && "lg:contents",
              )}
            >
              {small.map((node, i) => (
                <div key={i} className="h-full min-w-0">
                  {node}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {!showWorkflow && showRenewals && <div className={cn("h-full min-w-0", SPAN[unit * 2] ?? "lg:col-span-12")}>{renewalsCard}</div>}
      {!showWorkflow &&
        small.map((node, i) => (
          <div key={i} className={cn("h-full min-w-0", SPAN[unit] ?? "lg:col-span-12")}>
            {node}
          </div>
        ))}
      {showFinance && (
        <>
          <div className="h-full min-w-0 lg:col-span-7">
            <BarsCard finance={finance} showInvoice={showInvoice} monthLabel={monthLabel} />
          </div>
          <div className="h-full min-w-0 lg:col-span-5">
            <GaugeCard finance={showInvoice ? (marginFinance ?? null) : finance} showInvoice={showInvoice} />
          </div>
        </>
      )}
    </div>
  );
}
