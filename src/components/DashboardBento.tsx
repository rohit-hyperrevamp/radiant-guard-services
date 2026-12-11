import type * as React from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, FileText, Printer, Users } from "lucide-react";

import { CardGeometry, RingDial } from "@/components/Gauge";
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

const card = "relative overflow-hidden rounded-[var(--r-card,22px)] bg-card p-4 sm:p-6";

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

/* ---------- Dot-grid breakdown (reference: "Expense Breakdown") ---------- */
const DOTS = 7;
type DotTone = "ink" | "navy" | "blue" | "empty";
const DOT_CLASS: Record<DotTone, string> = {
  ink: "bg-chart-3",
  navy: "bg-accent-secondary",
  blue: "bg-accent",
  empty: "bg-secondary",
};

function dotRow(done: number, waiting: number, open: number, total: number): DotTone[] {
  if (total <= 0) return Array(DOTS).fill("empty");
  const n = (v: number) => Math.round((v / total) * DOTS);
  const a = n(done);
  const b = Math.min(DOTS - a, n(waiting));
  const c = Math.min(DOTS - a - b, n(open));
  return [
    ...Array(a).fill("ink"),
    ...Array(b).fill("navy"),
    ...Array(c).fill("blue"),
    ...Array(Math.max(0, DOTS - a - b - c)).fill("empty"),
  ] as DotTone[];
}

function BreakdownCard({
  monthLabel,
  sheet,
  run,
  invoice,
}: {
  monthLabel: string;
  sheet: StatusCounts | null;
  run: StatusCounts | null;
  invoice: StatusCounts | null;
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
    <div className={cn(card, "flex h-full min-h-[300px] flex-col")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-normal text-foreground">Workflow Breakdown</h2>
        <div className="flex items-center gap-2">
          <span className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm text-foreground ring-1 ring-border">
            {monthLabel} <ChevronDown className="h-4 w-4" />
          </span>
          <ArrowChip to="/admin/attendance" label="Open attendance" />
        </div>
      </div>
      <div className="relative mt-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="display-num text-[32px] text-foreground">
            {sites.toLocaleString("en-IN")}{" "}
            <span className="text-base font-normal text-muted-foreground">sites</span>
          </div>
          <div className="text-xs text-muted-foreground">Stage completion this period</div>
        </div>
        {rows.length > 0 && (
          <div className="flex flex-wrap gap-3 sm:gap-5">
            {rows.map((r) => (
              <RingDial
                key={r.label}
                value={r.done}
                max={Math.max(1, r.total)}
                tone="auto"
                size={64}
                thickness={8}
                label={r.label}
                valueClassName="text-[13px]"
              />
            ))}
          </div>
        )}
      </div>
      <div className="relative mt-auto space-y-3 pt-6">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No workflow data for this period yet.</p>
        ) : (
          rows.map((r) => (
            <div key={r.label} className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3">
              <span className="text-sm text-muted-foreground">{r.label}</span>
              <div
                className="grid grid-cols-7 gap-2"
                title={`${r.label}: ${r.done} done · ${r.waiting} waiting · ${r.open} open of ${r.total}`}
              >
                {dotRow(r.done, r.waiting, r.open, r.total).map((t, i) => (
                  // Same colour, alternating solid / striped texture, as in the reference grid.
                  <span
                    key={i}
                    className={cn(
                      "mx-auto aspect-square w-full max-w-[34px] rounded-full",
                      DOT_CLASS[t],
                      t !== "empty" && i % 2 === 1 && "stripes",
                    )}
                  />
                ))}
              </div>
            </div>
          ))
        )}
        {rows.length > 0 && (
          <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 pt-1" aria-hidden>
            <span />
            <div className="grid grid-cols-7 gap-2 text-center text-[11px] text-muted-foreground">
              {[14, 29, 43, 57, 71, 86, 100].map((p) => (
                <span key={p}>{p}%</span>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] text-muted-foreground">
          {(
            [
              ["ink", "Approved / processed"],
              ["navy", "Submitted / ready"],
              ["blue", "Open"],
              ["empty", "Not started"],
            ] as Array<[DotTone, string]>
          ).map(([t, l]) => (
            <span key={l} className="inline-flex items-center gap-1.5">
              <span className={cn("h-2.5 w-2.5 rounded-full", DOT_CLASS[t])} />
              {l}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------- Striped bars (reference: "Income Sources") ---------- */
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
        {
          label: "Committed payroll",
          short: "Payroll plan",
          v: finance.committedPayroll,
          tone: "bg-chart-3",
          up: true,
          striped: false,
        },
        {
          label: "Actual payroll",
          short: "Payroll actual",
          v: finance.actualPayroll,
          tone: "bg-accent-secondary",
          up: finance.actualPayroll >= finance.committedPayroll,
          striped: true,
        },
        ...(showInvoice
          ? [
              {
                label: "Committed invoice",
                short: "Invoice plan",
                v: finance.committedInvoice,
                tone: "bg-accent",
                up: true,
                striped: false,
              },
              {
                label: "Actual invoice",
                short: "Invoice actual",
                v: finance.actualInvoice,
                tone: "bg-sky",
                up: finance.actualInvoice >= finance.committedInvoice,
                striped: true,
              },
            ]
          : []),
      ]
    : [];
  const max = Math.max(1, ...bars.map((b) => b.v));
  const headline = showInvoice ? finance?.actualInvoice : finance?.actualPayroll;
  const committed = showInvoice ? finance?.committedInvoice : finance?.committedPayroll;
  const pct = finance && committed ? (100 * (headline ?? 0)) / committed : null;
  return (
    <div className={cn(card, "flex h-full min-h-[300px] flex-col")}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-normal text-foreground">
          {showInvoice ? "Billing vs Payroll" : "Payroll"}
        </h2>
        <ArrowChip to={showInvoice ? "/admin/invoice" : "/admin/payroll"} label="Open register" />
      </div>
      <div className="mt-4 grid flex-1 gap-6 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)]">
        <div className="flex flex-col">
          <span className="w-fit rounded-full bg-secondary px-3.5 py-1.5 text-xs text-foreground">
            {monthLabel}
          </span>
          <div className="display-num mt-5 text-[32px] text-foreground">
            {finance ? fmtMoneyCompact(headline ?? 0) : "—"}
          </div>
          <div className="mt-2 text-sm text-muted-foreground">
            {showInvoice ? "Invoice earned so far" : "Payroll earned so far"}
            <br />
            this month
          </div>
          <div className="mt-auto grid grid-cols-2 gap-x-4 gap-y-1.5 pt-4 text-[11px] text-muted-foreground">
            {bars.map((b) => (
              <span
                key={b.label}
                className="inline-flex items-center gap-1.5 whitespace-nowrap"
                title={b.label}
              >
                <span className={cn("h-2.5 w-2.5 rounded-full", b.tone)} />
                {b.short}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-col">
          <div className="flex items-center gap-3">
            <span className="display-num text-[28px] text-accent">
              {pct == null ? "—" : `${pct.toFixed(1)}%`}
            </span>
            <span className="h-px flex-1 border-t border-dashed border-accent/50" aria-hidden />
          </div>
          <span className="text-xs text-muted-foreground">of the full-month commitment</span>
          <div className="mt-4 flex min-h-[150px] flex-1 items-end gap-2 sm:gap-3">
            {finance
              ? bars.map((b) => (
                  <div key={b.label} className="relative flex h-full flex-1 flex-col justify-end">
                    {(b.v / max) * 100 < 30 && (
                      <span className="mx-auto mb-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm ring-1 ring-border">
                        {b.up ? (
                          <ArrowUpRight className="h-3 w-3" />
                        ) : (
                          <ArrowDownLeft className="h-3 w-3" />
                        )}
                        {fmtMoneyCompact(b.v)}
                      </span>
                    )}
                    <div
                      className={cn("relative rounded-[var(--r-inner,14px)]", b.tone, b.striped && "stripes")}
                      style={{ height: `${Math.max(10, (b.v / max) * 100)}%` }}
                      title={`${b.label}: ${fmtMoneyCompact(b.v)}`}
                    >
                      {(b.v / max) * 100 >= 30 && (
                        <span className="absolute left-1/2 top-2 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm ring-1 ring-border">
                          {b.up ? (
                            <ArrowUpRight className="h-3 w-3" />
                          ) : (
                            <ArrowDownLeft className="h-3 w-3" />
                          )}
                          {fmtMoneyCompact(b.v)}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              : Array.from({ length: showInvoice ? 4 : 2 }).map((_, i) => (
                  <div key={i} className="h-1/2 flex-1 animate-pulse rounded-2xl bg-secondary" />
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
      ? finance.actualInvoice > 0
        ? (100 * profit) / finance.actualInvoice
        : 0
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
          aria-label={value == null ? "Loading" : `${value.toFixed(1)}%`}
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
          <div className="display-num text-[28px] text-foreground">
            {value == null ? "—" : `${value.toFixed(1)}%`}
          </div>
          <div className="text-xs text-muted-foreground">
            {showInvoice ? "profit ÷ invoice" : "of committed payroll"}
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
  sheet,
  run,
  invoice,
  employees,
  contractsActive,
  renewals,
  finance,
  showInvoice,
  showFinance,
  showPayroll = true,
}: {
  monthLabel: string;
  sheet: StatusCounts | null;
  run: StatusCounts | null;
  invoice: StatusCounts | null;
  employees: number | null;
  contractsActive: number | null;
  renewals: number | null;
  finance: BentoFinance | null;
  showInvoice: boolean;
  showFinance: boolean;
  /** Payroll Register shortcut — only for people with Payroll access. */
  showPayroll?: boolean;
}) {
  // Each card appears only when its data module is visible; the grid closes up around hidden cards.
  const showWorkflow = !!(sheet || run || invoice);
  const showRenewals = renewals != null;
  // An employee count alone is not worth a row (the Employees tile below carries it).
  if (!showWorkflow && !showRenewals && !showPayroll && !showFinance) return null;
  const showEmployees = employees != null;

  const renewalsCard = (
    <div className="glass-ink relative flex h-full min-h-[160px] flex-col justify-between overflow-hidden rounded-[var(--r-card,22px)] p-4 sm:p-6">
      <CardGeometry tone="light" className="-right-12 -top-12 h-48 w-48" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="text-[20px] leading-tight sm:text-[22px]">
          <span className="font-normal text-white/80">Contract </span>
          <span className="font-medium">Renewals</span>
          <br />
          <span className="font-normal text-white/80">due in </span>
          <span className="font-medium">60 days</span>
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
          employees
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

  const payrollCard = (
    <Link to="/admin/payroll" className="glass-ink relative flex h-full min-h-[150px] flex-col overflow-hidden rounded-[var(--r-card,22px)] p-4 sm:p-5">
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
      <span className="relative mt-auto inline-flex w-fit items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/80">
        Track and print
      </span>
      <span className="relative mt-2 text-[20px] font-medium leading-tight text-white">Payroll Register</span>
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
          <BreakdownCard monthLabel={monthLabel} sheet={sheet} run={run} invoice={invoice} />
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
            <GaugeCard finance={finance} showInvoice={showInvoice} />
          </div>
        </>
      )}
    </div>
  );
}
