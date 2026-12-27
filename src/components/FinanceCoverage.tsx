import { fmtMargin, marginOnBill } from "@/lib/margin";
import { CardInfo, WhyHint } from "@/components/WhyHint";
import type { CardKey } from "@/lib/card-help";
import { whyNoTotal } from "@/lib/why";
import { StripedProgress, StripedSplitBar } from "@/components/charts/ReferenceBars";
import { financeProfit, financeLossReason, financeSummaryAmount } from "@/lib/finance-totals";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { TileNumber } from "@/components/TileNumber";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Banknote,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Gauge,
  Info,
  PiggyBank,
  Receipt,
  Search,
  TrendingDown,
  Users,
  Wallet,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { downloadCsv } from "@/lib/csv-export";
import { fmtINR } from "@/lib/payroll-calc";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Committed vs actual (MTD) money charters — payroll, invoice and P&L.
// Mirrors the deployment (workforce) charter format exactly: four headline
// tiles (committed / actual / variance / coverage) plus a drill-down dialog
// listing every unit.
// ---------------------------------------------------------------------------
//
// Both lists page through their rows: with several hundred client units,
// rendering every row at once was the slowest part of painting the dashboard.

import { Pager, usePaged } from "@/components/Pager";

// ---------------------------------------------------------------------------

export type UnitFinanceRow = {
  unit_id: string;
  unit_code: string;
  unit_name: string;
  customer_name: string;
  customer_id?: string;
  billing_state?: string | null;
  client_state?: string | null;
  billing_city?: string | null;
  internal: boolean;
  committed_strength: number;
  actual_strength: number;
  committed_payroll: number;
  actual_payroll: number;
  actual_employer_contribution: number;
  /** Commercial fee tracked separately; already included in invoice revenue. */
  actual_management_fee?: number;
  committed_invoice: number;
  actual_invoice: number;
  /** Today's computed invoice minus the issued one (null = in sync / not finalised). */
  invoice_sync_gap?: number | null;
  /** Attendance still open for the window — invoice/payroll not ready. */
  attendance_open?: boolean;
  /** Attendance approved, so the bill is final (invoice stage Ready, In progress or Processed). */
  invoice_ready?: boolean;
  totals_pending?: boolean;
  totals_error?: boolean;
  /** Why totals are missing (e.g. "Payroll blocked — Head Guard: No saved contract rate…"). */
  totals_reason?: string | null;
};

/**
 * Site profit: invoice − earned gross − actual employer costs.
 * Commercial fees and reliever charges are already in invoice revenue.
 */
export function unitProfit(
  r: Pick<
    UnitFinanceRow,
    "actual_invoice" | "actual_payroll" | "actual_employer_contribution" | "actual_management_fee"
  >,
): number {
  return financeProfit({
    invoice: r.actual_invoice,
    gross: r.actual_payroll,
    employer: r.actual_employer_contribution,
  });
}

export type Tone = "success" | "ok" | "warning" | "destructive";

/**
 * Completion tone — actual earned value against the full-month commitment.
 * No calendar-day extrapolation is used: OT and payroll-day bases make that
 * comparison misleading, especially at the start of a month.
 */
export function completionTone(committed: number, actual: number): Tone {
  if (committed <= 0) return "ok";
  const completion = (actual / committed) * 100;
  if (completion >= 98) return "success";
  if (completion >= 85) return "warning";
  return "destructive";
}

/** Shortfall tone for money: under-delivery beyond 5% is red, up to 5% amber. */
function moneyTone(committed: number, actual: number): "ok" | "warning" | "destructive" {
  if (committed <= 0) return "ok";
  if (actual >= committed) return "ok";
  const deltaPct = ((committed - actual) / committed) * 100;
  return deltaPct > 5 ? "destructive" : "warning";
}

function Tile({
  label,
  value,
  sub,
  icon: Icon,
  tone,
  exact,
  onClick,
  pressed,
  actionLabel,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: typeof Users;
  tone?: "accent" | "success" | "warning" | "destructive";
  /** Exact amount shown on hover when the value is abbreviated. */
  exact?: string;
  /** Makes the whole tile a button (e.g. to sort the list below by this figure). */
  onClick?: () => void;
  pressed?: boolean;
  actionLabel?: string;
}) {
  const Root = onClick ? "button" : "div";
  return (
    <Root
      {...(onClick
        ? {
            type: "button" as const,
            onClick,
            "aria-pressed": pressed,
            "aria-label": actionLabel,
            "data-panel": true,
          }
        : {})}
      title={exact ?? actionLabel}
      className={cn(
        "dashboard-summary-tile flex min-w-0 flex-col rounded-2xl p-4",
        onClick &&
          "cursor-pointer text-left transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        pressed && "ring-2 ring-accent/40",
      )}
    >
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Icon
          className={cn(
            "h-4 w-4 shrink-0",
            tone === "success" && "text-success",
            tone === "warning" && "text-warning",
            tone === "destructive" && "text-destructive",
          )}
        />
        <span className="truncate">{label}</span>
      </div>
      <div
        className={cn(
          "display-num mt-3 whitespace-nowrap text-[26px] leading-none text-foreground",
          tone === "success" && "text-success",
          tone === "warning" && "text-warning",
          tone === "destructive" && "text-destructive",
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-2 truncate text-[12px] text-muted-foreground">{sub}</div>}
    </Root>
  );
}

function VarianceChip({ diff, money }: { diff: number; money?: boolean }) {
  const tone =
    diff >= 0
      ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/25"
      : "bg-destructive/10 text-destructive border-destructive/25";
  const text = money
    ? `${diff >= 0 ? "+" : "−"}${fmtINR(Math.abs(diff))}`
    : `${diff > 0 ? "+" : ""}${diff}`;
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
        tone,
      )}
    >
      {text}
    </span>
  );
}

type Money = { committed: number; actual: number };

/** ₹15.07 Cr / ₹88.19 L / ₹4,520 — summary figures read at a glance; exact value in the tooltip. */
export function fmtINRCompact(value: number): string {
  const sign = value < 0 ? "−" : "";
  const n = Math.abs(value);
  if (n >= 1e7) return `${sign}₹${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `${sign}₹${(n / 1e5).toFixed(2)} L`;
  return `${sign}₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function summaryMoney(value: number, readyCount: number): string {
  const amount = financeSummaryAmount(value, readyCount);
  return amount === null ? "—" : fmtINRCompact(amount);
}

function summaryExact(value: number, readyCount: number): string | undefined {
  const amount = financeSummaryAmount(value, readyCount);
  return amount === null ? undefined : fmtINR(amount);
}

function CoverageCard({
  eyebrow,
  title,
  description,
  rows,
  pick,
  buttonLabel,
  labels,
  icons,
  strengthOf,
  series = "ink",
  help,
}: {
  help: CardKey;
  series?: "ink" | "blue";
  eyebrow: string;
  title: string;
  description: string;
  rows: UnitFinanceRow[];
  pick: (r: UnitFinanceRow) => Money;
  buttonLabel: string;
  labels: { committed: string; actual: string };
  icons: { committed: typeof Users; actual: typeof Users };
  strengthOf?: (r: UnitFinanceRow) => { committed: number; actual: number };
}) {
  const [open, setOpen] = useState(false);

  const totals = useMemo(() => {
    const ready = rows.filter((r) => !r.totals_pending);
    const committed = ready.reduce((s, r) => s + pick(r).committed, 0);
    const actual = ready.reduce((s, r) => s + pick(r).actual, 0);
    const strength = rows.reduce(
      (s, r) => {
        const st = strengthOf?.(r) ?? { committed: 0, actual: 0 };
        return { committed: s.committed + st.committed, actual: s.actual + st.actual };
      },
      { committed: 0, actual: 0 },
    );
    return {
      ready: ready.length,
      committed,
      actual,
      remaining: committed - actual,
      coverage: committed > 0 ? Math.round((actual / committed) * 100) : 0,
      tone: completionTone(committed, actual),
      strength,
    };
  }, [rows, pick, strengthOf]);

  const toneTile = totals.tone === "ok" ? undefined : totals.tone;

  return (
    <div className="flex h-full flex-col rounded-[var(--r-card)] bg-card p-5 sm:p-6" title={eyebrow}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-medium leading-tight text-foreground">{title}<CardInfo k={help} /></h2>
          <p className="mt-1 line-clamp-2 text-[13px] text-muted-foreground">{description}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => setOpen(true)}
          aria-label={buttonLabel}
          title={buttonLabel}
        >
          Charter <ArrowUpRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="mt-6 grid flex-1 gap-6 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col">
          <div
            className={cn(
              "display-num text-[56px] leading-none",
              totals.ready > 0 && totals.tone !== "ok" && totals.tone === "destructive"
                ? "text-foreground"
                : "text-foreground",
            )}
          >
            {totals.ready > 0 ? `${totals.coverage}%` : "—"}
          </div>
          <div className="mt-2 text-[13px] text-muted-foreground">
            of the full-month commitment earned so far
          </div>
          <div className="mt-auto pt-5">
            <div
              className="h-3 w-full overflow-hidden rounded-full bg-secondary"
              role="img"
              aria-label={`Month-to-date completion ${totals.coverage}%`}
            >
              <div
                className={cn(
                  "stripes h-full rounded-full",
                  series === "blue" ? "bg-accent" : "bg-ink",
                )}
                style={{
                  width: `${Math.min(100, Math.max(totals.ready > 0 && totals.coverage > 0 ? 3 : 0, totals.coverage))}%`,
                }}
              />
            </div>
          </div>
        </div>
        <dl className="divide-y divide-border">
          {[
            {
              label: labels.committed,
              hint: strengthOf
                ? `${totals.strength.committed.toLocaleString("en-IN")} committed strength`
                : "Full month",
              value: summaryMoney(totals.committed, totals.ready),
              exact: summaryExact(totals.committed, totals.ready),
              cls: "text-foreground",
            },
            {
              label: labels.actual,
              hint: `${rows.length.toLocaleString("en-IN")} clients · ${rows.filter((r) => r.totals_pending).length} pending`,
              value: summaryMoney(totals.actual, totals.ready),
              exact: summaryExact(totals.actual, totals.ready),
              cls: series === "blue" ? "text-accent" : "text-foreground",
            },
            {
              label: totals.remaining >= 0 ? "Still to earn" : "Earned above commitment",
              hint: totals.ready === 0 ? "Awaiting updated totals" : "Rest of the month",
              value: totals.ready > 0 ? fmtINRCompact(Math.abs(Math.round(totals.remaining))) : "—",
              exact: totals.ready > 0 ? fmtINR(Math.abs(totals.remaining)) : undefined,
              cls: "text-muted-foreground",
            },
          ].map((m) => (
            <div
              key={m.label}
              className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              title={m.exact}
            >
              <div className="min-w-0">
                <dt className="truncate text-[13px] text-foreground">{m.label}</dt>
                <div className="truncate text-[12px] text-muted-foreground">{m.hint}</div>
              </div>
              <dd className={cn("display-num shrink-0 whitespace-nowrap text-[20px]", m.cls)}>
                {m.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <p
        className="mt-5 inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"
        title="Actual MTD is calculated from attendance duties and each contract resource's payroll-day base. Completion is actual divided by the full-month commitment; no calendar-day projection or static target is applied."
      >
        <Info className="h-3.5 w-3.5" /> How this is calculated
      </p>

      <CharterDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        rows={rows}
        pick={pick}
        labels={labels}
        strengthOf={strengthOf}
      />
    </div>
  );
}

function CharterDialog({
  open,
  onOpenChange,
  title,
  description,
  rows,
  pick,
  labels,
  strengthOf,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  rows: UnitFinanceRow[];
  pick: (r: UnitFinanceRow) => Money;
  labels: { committed: string; actual: string };
  strengthOf?: (r: UnitFinanceRow) => { committed: number; actual: number };
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return rows;
    return rankBySearch(rows, q, (r) => [r.unit_name, r.customer_name, r.unit_code]);
  }, [deferredQuery, rows]);

  const paged = usePaged(filtered, `${query}|${rows.length}`);

  const totals = useMemo(() => {
    const ready = filtered.filter((r) => !r.totals_pending);
    return {
      ready: ready.length,
      committed: ready.reduce((s, r) => s + pick(r).committed, 0),
      actual: ready.reduce((s, r) => s + pick(r).actual, 0),
    };
  }, [filtered, pick]);

  const exportCsv = () => {
    downloadCsv(
      title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      filtered.map((r) => ({
        Unit: r.unit_name,
        Code: r.unit_code,
        Organisation: r.customer_name,
        [labels.committed]: r.totals_pending ? "Pending" : pick(r).committed.toFixed(2),
        [labels.actual]: r.totals_pending ? "Pending" : pick(r).actual.toFixed(2),
        Variance: r.totals_pending ? "Pending" : (pick(r).actual - pick(r).committed).toFixed(2),
      })),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-4xl overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 px-3 pt-3 sm:px-5 sm:pt-4">
          <div className="relative min-w-0 flex-1 basis-full sm:basis-auto sm:min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search…"
              className="h-9 rounded-lg pl-9"
            />
          </div>
          <div className="text-xs text-muted-foreground">
            <span className="font-semibold text-foreground tabular-nums">
              {summaryMoney(totals.committed, totals.ready)}
            </span>{" "}
            committed ·{" "}
            <span className="font-semibold text-foreground tabular-nums">
              {summaryMoney(totals.actual, totals.ready)}
            </span>{" "}
            actual
          </div>
          <Button variant="outline" className="h-9 rounded-lg" onClick={exportCsv}>
            <Download className="mr-1.5 h-4 w-4" />
            Export
          </Button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-5 pb-5 pt-3">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No sites match this search.
            </div>
          ) : (
            <div className="space-y-2">
              {paged.pageRows.map((r) => {
                const m = pick(r);
                const isOpen = !!expanded[r.unit_id];
                const st = strengthOf?.(r);
                return (
                  <div
                    key={r.unit_id}
                    className="overflow-hidden rounded-xl border border-border bg-background/50"
                  >
                    <button
                      type="button"
                      onClick={() => setExpanded((p) => ({ ...p, [r.unit_id]: !p[r.unit_id] }))}
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50"
                    >
                      <ChevronDown
                        className={cn(
                          "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                          isOpen && "rotate-180",
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold">{r.unit_name}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {r.customer_name} · {r.unit_code}
                          {r.internal ? " · Internal" : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-sm tabular-nums">
                        <div className="text-right">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            Committed
                          </div>
                          <div className="whitespace-nowrap font-semibold">
                            {r.totals_pending ? "—" : fmtINR(m.committed)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            Actual MTD
                          </div>
                          <div
                            className={cn(
                              "whitespace-nowrap font-semibold",
                              moneyTone(m.committed, m.actual) === "destructive" &&
                                "text-destructive",
                              moneyTone(m.committed, m.actual) === "warning" && "text-amber-600",
                            )}
                          >
                            {r.totals_pending
                              ? r.totals_error
                                ? "Source unavailable"
                                : "Pending"
                              : fmtINR(m.actual)}
                          </div>
                        </div>
                        {!r.totals_pending && <VarianceChip diff={m.actual - m.committed} money />}
                      </div>
                    </button>

                    {isOpen && !r.totals_pending && (
                      <div className="grid gap-2 border-t border-border bg-muted/30 px-3 py-2 text-xs sm:grid-cols-3">
                        {st && (
                          <div>
                            <div className="text-muted-foreground">Strength</div>
                            <div className="font-semibold tabular-nums">
                              {st.actual} / {st.committed}
                            </div>
                          </div>
                        )}
                        <div>
                          <div className="text-muted-foreground">Coverage</div>
                          <div className="font-semibold tabular-nums">
                            {m.committed > 0 ? Math.round((m.actual / m.committed) * 100) : 0}%
                          </div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Variance</div>
                          <div className="font-semibold tabular-nums">
                            {fmtINR(m.actual - m.committed)}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <Pager
            page={paged.page}
            pageCount={paged.pageCount}
            from={paged.from}
            to={paged.to}
            total={paged.total}
            onPage={paged.setPage}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Payroll committed vs actual (MTD). */
export function PayrollCoverageCard({ rows }: { rows: UnitFinanceRow[] }) {
  // Compare like-for-like with invoice: customer-billable units only.
  // Internal payroll belongs in overhead reporting, not this coverage charter.
  const billable = rows.filter((r) => !r.internal);
  return (
    <CoverageCard
      help="payroll_coverage"
      eyebrow="Payroll"
      title="Committed vs Actual Payroll"
      description="Contracted payroll cost against payroll earned so far this month."
      rows={billable}
      pick={(r) => ({ committed: r.committed_payroll, actual: r.actual_payroll })}
      buttonLabel="View full payroll charter"
      labels={{ committed: "Committed payroll", actual: "Actual payroll MTD" }}
      icons={{ committed: Wallet, actual: Banknote }}
      strengthOf={(r) => ({ committed: r.committed_strength, actual: r.actual_strength })}
    />
  );
}

/** Invoice committed vs actual (MTD). */
export function InvoiceCoverageCard({ rows }: { rows: UnitFinanceRow[] }) {
  const billable = rows.filter((r) => !r.internal);
  return (
    <CoverageCard
      help="invoice_coverage"
      eyebrow="Invoice"
      title="Committed vs Actual Invoice"
      description="Contracted billing value against invoice earned so far this month."
      rows={billable}
      pick={(r) => ({ committed: r.committed_invoice, actual: r.actual_invoice })}
      buttonLabel="View full invoice charter"
      series="blue"
      labels={{ committed: "Committed invoice", actual: "Actual invoice MTD" }}
      icons={{ committed: Receipt, actual: Banknote }}
      strengthOf={(r) => ({ committed: r.committed_strength, actual: r.actual_strength })}
    />
  );
}

function initialsOf(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "—";
}

/** Donut of where the invoice goes; the margin sits in the centre. */
function InvoiceDonut({
  parts,
  margin,
  ready,
}: {
  parts: Array<{ label: string; value: number; color: string }>;
  margin: number | null;
  ready: boolean;
}) {
  const total = parts.reduce((t, p) => t + Math.max(0, p.value), 0);
  const r = 52;
  const c = 2 * Math.PI * r;
  const gap = total > 0 ? 3 : 0;
  let offset = 0;
  return (
    <div
      className="relative h-[148px] w-[148px] shrink-0"
      role="img"
      aria-label={parts
        .map((p) => `${p.label} ${Math.round(total ? (p.value / total) * 100 : 0)}%`)
        .join(", ")}
    >
      <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
        <circle cx="64" cy="64" r={r} fill="none" stroke="var(--card)" strokeWidth="16" />
        {ready &&
          total > 0 &&
          parts.map((p) => {
            const len = Math.max(0, (p.value / total) * c - gap);
            const el = (
              <circle
                key={p.label}
                cx="64"
                cy="64"
                r={r}
                fill="none"
                stroke={p.color}
                strokeWidth="16"
                strokeLinecap="round"
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
              />
            );
            offset += (p.value / total) * c;
            return el;
          })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="display-num text-[26px] leading-none text-foreground">
            {ready ? fmtMargin(margin) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">margin</div>
        </div>
      </div>
    </div>
  );
}

/** Unit-wise P&L from live attendance: invoice, earned gross, employer cost and profitability. */
export function ProfitabilityCard({ rows: allRows }: { rows: UnitFinanceRow[] }) {
  const [query, setQuery] = useState("");
  const [orgFilter, setOrgFilter] = useState<string[]>([]);
  const [stateFilter, setStateFilter] = useState<string[]>([]);
  // null = default order (highest profitability first). Clicking Margin sorts
  // by margin, highest first, and each further click flips max ↔ min.
  const [marginSort, setMarginSort] = useState<"desc" | "asc" | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const toggleMarginSort = (scroll: boolean) => {
    setMarginSort((s) => (s === "desc" ? "asc" : "desc"));
    if (scroll) tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Internal / non-billable units carry cost with no customer revenue by
  // design — including them would make P&L negative by construction. Only clients
  // that are ready (attendance approved, invoiced or not) are listed, so every bill is final.
  const rows = useMemo(() => allRows.filter((r) => !r.internal && r.invoice_ready), [allRows]);

  const orgOptions = useMemo(
    () =>
      Array.from(
        new Map(
          rows.map((r) => [
            r.customer_id || r.customer_name,
            { value: r.customer_id || r.customer_name, label: r.customer_name },
          ]),
        ).values(),
      ).sort((a, b) => a.label.localeCompare(b.label)),
    [rows],
  );
  // States cascade from the selected organizations — picking an org narrows
  // the state list to only the states that org actually operates in.
  const orgScopedRows = useMemo(
    () =>
      orgFilter.length === 0
        ? rows
        : rows.filter((r) => !r.internal && orgFilter.includes(r.customer_id || r.customer_name)),
    [rows, orgFilter],
  );
  const stateOptions = useMemo(
    () =>
      Array.from(
        new Set(
          orgScopedRows
            .map((r) => r.client_state || r.billing_state)
            .filter((s): s is string => !!s),
        ),
      )
        .sort()
        .map((s) => ({ value: s, label: s })),
    [orgScopedRows],
  );

  const scopedRows = useMemo(
    () =>
      orgScopedRows.filter((r) => {
        if (
          stateFilter.length > 0 &&
          !(
            (r.client_state || r.billing_state) &&
            stateFilter.includes((r.client_state || r.billing_state) as string)
          )
        )
          return false;
        return true;
      }),
    [orgScopedRows, stateFilter],
  );

  const totals = useMemo(() => {
    const ready = scopedRows.filter((r) => !r.totals_pending);
    const invoice = ready.reduce((s, r) => s + r.actual_invoice, 0);
    const earnedGross = ready.reduce((s, r) => s + r.actual_payroll, 0);
    const employerContribution = ready.reduce((s, r) => s + r.actual_employer_contribution, 0);
    const profit = ready.reduce((sum, r) => sum + unitProfit(r), 0);
    return {
      invoice,
      earnedGross,
      employerContribution,
      profit,
      margin: marginOnBill(invoice, profit),
      ready: ready.length,
      open: scopedRows.length - ready.length,
    };
  }, [scopedRows]);

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = q
      ? rankBySearch(scopedRows, q, (r) => [r.unit_name, r.customer_name, r.unit_code])
      : scopedRows;
    // Same margin the row displays (0 when there is no invoice).
    const marginOf = (r: UnitFinanceRow) =>
      marginOnBill(r.actual_invoice, unitProfit(r)) ?? 0;
    const val = (r: UnitFinanceRow) => (marginSort ? marginOf(r) : unitProfit(r));
    const dir = marginSort === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      // Rows awaiting totals have no figures yet: always keep them last.
      if (a.totals_pending !== b.totals_pending) return a.totals_pending ? 1 : -1;
      if (a.totals_pending) return 0;
      return dir * (val(a) - val(b)) || unitProfit(b) - unitProfit(a);
    });
  }, [scopedRows, deferredQuery, marginSort]);

  const paged = usePaged(
    filtered,
    `${query}|${orgFilter.join(",")}|${stateFilter.join(",")}|${rows.length}|${marginSort ?? ""}`,
  );
  const marginSortLabel =
    marginSort === "desc"
      ? "Sorted by margin, highest first. Click to show lowest first."
      : marginSort === "asc"
        ? "Sorted by margin, lowest first. Click to show highest first."
        : "Sort clients by margin, highest first";

  const exportCsv = () =>
    downloadCsv(
      "unit-profitability",
      filtered.map((r) => ({
        Unit: r.unit_name,
        "Client ID": r.unit_code,
        Organisation: r.customer_name,
        Invoice: r.totals_pending ? "Pending" : r.actual_invoice.toFixed(2),
        "Earned Gross": r.totals_pending ? "Pending" : r.actual_payroll.toFixed(2),
        "Employer Contribution": r.totals_pending
          ? "Pending"
          : r.actual_employer_contribution.toFixed(2),
        Profitability: r.totals_pending ? "Pending" : unitProfit(r).toFixed(2),
        Margin:
          r.totals_pending || r.actual_invoice <= 0
            ? "—"
            : fmtMargin(marginOnBill(r.actual_invoice, unitProfit(r))),
        Status: r.totals_pending ? "Awaiting updated totals" : "Included",
      })),
    );

  return (
    <div className="rounded-[var(--r-card)] bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium leading-tight text-foreground">
            Client Profitability<CardInfo k="profitability" />
          </h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {scopedRows.length} ready clients (attendance approved){totals.open > 0 ? ` · ${totals.open} awaiting updated totals` : ""}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={exportCsv}>
          <Download className="mr-1.5 h-4 w-4" />
          Export
        </Button>
      </div>

      {/* Overview: where the invoice goes (donut, margin in the centre) beside the four totals. */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col items-center gap-5 rounded-[var(--r-card)] bg-muted p-5 sm:flex-row xl:flex-col 2xl:flex-row">
          <InvoiceDonut
            ready={totals.ready > 0}
            margin={totals.margin}
            parts={[
              {
                label: "Earned gross",
                value: totals.earnedGross,
                color: "var(--accent-secondary)",
              },
              {
                label: "Employer contribution",
                value: totals.employerContribution,
                color: "var(--sky)",
              },
              {
                label: totals.profit >= 0 ? "Profit" : "Loss",
                value: Math.abs(totals.profit),
                color: totals.profit >= 0 ? "var(--accent)" : "var(--destructive)",
              },
            ]}
          />
          <div className="w-full min-w-0 flex-1">
            <div className="text-[13px] font-medium text-foreground">Where the invoice goes</div>
            <ul className="mt-3 space-y-3">
              {[
                { label: "Earned gross", value: totals.earnedGross, dot: "bg-accent-secondary" },
                {
                  label: "Employer contribution",
                  value: totals.employerContribution,
                  dot: "bg-sky",
                },
                {
                  label: totals.profit >= 0 ? "Profit" : "Loss",
                  value: totals.profit,
                  dot: totals.profit >= 0 ? "bg-accent" : "bg-destructive",
                },
              ].map((p) => (
                <li
                  key={p.label}
                  className="flex items-center justify-between gap-3"
                  title={fmtINR(p.value)}
                >
                  <span className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
                    <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", p.dot)} />
                    <span className="truncate">{p.label}</span>
                  </span>
                  <span className="flex shrink-0 items-baseline gap-2">
                    <span className="display-num text-[15px] text-foreground">
                      {totals.ready > 0 ? fmtINRCompact(p.value) : "—"}
                    </span>
                    <span className="w-10 text-right text-[12px] tabular-nums text-muted-foreground">
                      {totals.invoice > 0
                        ? `${Math.round((Math.abs(p.value) / totals.invoice) * 100)}%`
                        : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[
            {
              label: "Invoice",
              value: totals.invoice,
              sub: `${totals.ready.toLocaleString("en-IN")} sites ready`,
              icon: Receipt,
              cls: "text-foreground",
            },
            {
              label: "Profit",
              value: totals.profit,
              sub: `${totals.ready > 0 ? fmtMargin(totals.margin) : "—"} margin`,
              icon: PiggyBank,
              cls: totals.profit < 0 ? "text-destructive" : "text-success",
            },
            {
              label: "Earned gross",
              value: totals.earnedGross,
              sub: "From attendance",
              icon: Wallet,
              cls: "text-foreground",
            },
            {
              label: "Employer contribution",
              value: totals.employerContribution,
              sub: "Employer-side cost",
              icon: Banknote,
              cls: "text-foreground",
            },
          ].map((k) => (
            <div
              key={k.label}
              className="flex min-w-0 flex-col rounded-[var(--r-card)] p-4 ring-1 ring-border"
              title={summaryExact(k.value, totals.ready)}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] text-muted-foreground">{k.label}</span>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary text-foreground">
                  <k.icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div
                className={cn("display-num mt-3 whitespace-nowrap text-[26px] leading-none", k.cls)}
              >
                {summaryMoney(k.value, totals.ready)}
              </div>
              <div className="mt-1.5 truncate text-[12px] text-muted-foreground">{k.sub}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Toolbar: search + filters in one row. */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search client or organisation…"
            className="pl-10"
            aria-label="Search clients"
          />
        </div>
        <MultiSelectFilter
          selected={orgFilter}
          onChange={(v) => {
            setOrgFilter(v);
            // Drop selected states the newly chosen orgs don't operate in.
            setStateFilter((prev) =>
              prev.filter((st) =>
                rows.some(
                  (r) =>
                    (r.client_state || r.billing_state) === st &&
                    (v.length === 0 || v.includes(r.customer_id || r.customer_name)),
                ),
              ),
            );
          }}
          options={orgOptions}
          allLabel={`All organizations (${orgOptions.length.toLocaleString("en-IN")})`}
        />
        <MultiSelectFilter
          selected={stateFilter}
          onChange={setStateFilter}
          options={stateOptions}
          allLabel={`All states (${stateOptions.length.toLocaleString("en-IN")})`}
        />
        <span className="ml-auto text-[13px] text-muted-foreground">
          {filtered.length.toLocaleString("en-IN")} client{filtered.length === 1 ? "" : "s"}
        </span>
      </div>

      <div
        ref={tableRef}
        className="pnl-table mt-4 scroll-mt-4 overflow-x-auto rounded-[var(--r-card)] border border-border"
      >
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="text-[12px] text-muted-foreground">
              <th className="px-5 py-3.5 text-left font-medium">Client</th>
              <th className="px-4 py-3.5 text-right font-medium">Invoice</th>
              <th className="px-4 py-3.5 text-right font-medium">Earned gross</th>
              <th className="px-4 py-3.5 text-right font-medium">Employer cost</th>
              <th className="px-4 py-3.5 text-right font-medium">Profit</th>
              <th
                className="px-5 py-3.5 text-right font-medium"
                aria-sort={
                  marginSort === "desc" ? "descending" : marginSort === "asc" ? "ascending" : "none"
                }
              >
                <button
                  type="button"
                  onClick={() => toggleMarginSort(false)}
                  title={marginSortLabel}
                  aria-label={marginSortLabel}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    marginSort && "bg-secondary text-foreground",
                  )}
                >
                  Margin
                  {marginSort === "desc" ? (
                    <ArrowDown className="h-3.5 w-3.5" />
                  ) : marginSort === "asc" ? (
                    <ArrowUp className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowUpDown className="h-3.5 w-3.5 opacity-60" />
                  )}
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">
                  No client is ready for this cycle yet. A client shows here once its attendance is approved.
                </td>
              </tr>
            )}
            {paged.pageRows.map((r) => {
              const profit = unitProfit(r);
              const margin = marginOnBill(r.actual_invoice, profit) ?? 0;
              const client = (
                <td className="px-5 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft text-[11px] font-medium text-accent">
                      {initialsOf(r.customer_name || r.unit_name)}
                    </span>
                    <div className="min-w-0">
                      <div
                        className="max-w-[220px] xl:max-w-[300px] 2xl:max-w-[440px] truncate font-medium text-foreground"
                        title={r.unit_name}
                      >
                        {r.unit_name}
                      </div>
                      <div className="max-w-[260px] truncate text-[12px] text-muted-foreground xl:max-w-[340px] 2xl:max-w-[440px]">
                        {r.unit_code} · {r.customer_name}
                        {r.internal ? " · Internal" : ""}
                      </div>
                    </div>
                  </div>
                </td>
              );
              if (r.totals_pending) {
                return (
                  <tr key={r.unit_id}>
                    {client}
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">—</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">—</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">—</td>
                    <td colSpan={2} className="px-5 py-3 text-right">
                      {r.totals_error && r.totals_reason && r.totals_reason.startsWith("Payroll blocked") ? (
                        <span className="ml-auto block max-w-[28rem] whitespace-normal text-left text-[12px] text-destructive" >
                          {r.totals_reason} · not in totals<WhyHint why={whyNoTotal(r.totals_reason, true)} />
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-secondary px-2.5 py-1 text-[12px] text-muted-foreground">
                          {r.totals_error
                            ? "Source unavailable · not in totals"
                            : "Awaiting updated totals"}
                          <WhyHint why={whyNoTotal(r.totals_reason, !!r.totals_error)} />
                        </span>
                      )}
                    </td>
                  </tr>
                );
              }
              return (
                <tr key={r.unit_id}>
                  {client}
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-foreground">
                    {fmtINR(r.actual_invoice)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground">
                    {fmtINR(r.actual_payroll)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground">
                    {fmtINR(r.actual_employer_contribution)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    <span
                      className={cn(
                        "inline-flex rounded-full px-2.5 py-1 text-[13px] font-medium tabular-nums",
                        profit < 0
                          ? "bg-destructive/10 text-destructive"
                          : "bg-success/10 text-success",
                      )}
                    >
                      {fmtINR(profit)}
                    </span>
                    {profit < 0 && (
                      <div className="ml-auto mt-1 max-w-72 whitespace-normal text-xs font-normal text-destructive">
                        {financeLossReason({
                          invoice: r.actual_invoice,
                          gross: r.actual_payroll,
                          employer: r.actual_employer_contribution,
                        })}
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3">
                    <div className="flex items-center justify-end gap-2.5">
                      <span
                        className="h-1.5 w-10 overflow-hidden rounded-full bg-secondary"
                        aria-hidden
                      >
                        <span
                          className={cn(
                            "block h-full rounded-full",
                            margin < 0 ? "bg-destructive" : "bg-accent",
                          )}
                          style={{ width: `${Math.min(100, (Math.abs(margin) / 30) * 100)}%` }}
                        />
                      </span>
                      <span
                        className={cn(
                          "w-14 text-right text-[13px] tabular-nums",
                          margin < 0 ? "text-destructive" : "text-foreground",
                        )}
                      >
                        {fmtMargin(margin)}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pager
          page={paged.page}
          pageCount={paged.pageCount}
          from={paged.from}
          to={paged.to}
          total={paged.total}
          onPage={paged.setPage}
        />
      </div>
    </div>
  );
}
