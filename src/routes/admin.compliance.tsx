import { OldRecordsButton } from "@/components/OldRecordsButton";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Car,
  ClipboardList,
  CreditCard,
  Download,
  Files,
  Home,
  Boxes,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { SlitDial, StepBars, NEGATIVE } from "@/components/viz/Viz";
import { ComplianceAccessGate } from "@/components/ComplianceAccessGate";
import { ComplianceMonthGuide } from "@/components/ComplianceMonthGuide";
import { ComplianceClients } from "@/components/ComplianceClients";
import { ComplianceChallans } from "@/components/ComplianceChallans";
import { ComplianceMonthlyClients } from "@/components/ComplianceMonthlyClients";
import { useSessionState } from "@/lib/use-session-state";
import { SiteRegistersLauncher } from "@/components/SiteRegistersLauncher";
import { ComplianceFormLibrary } from "@/components/ComplianceFormLibrary";
import { InsuranceHeadTiles } from "@/components/InsuranceHeadTiles";
import { MonthYearPicker } from "@/components/MonthYearPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadCsv } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import {
  DOMAIN_META,
  SEVERITY_ORDER,
  complianceScore,
  fetchComplianceIssues,
  type ComplianceIssue,
  type DomainKey,
  type Severity,
} from "@/lib/compliance";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";

function CompliancePageGated() {
  return (
    <ComplianceAccessGate>
      <CompliancePage />
    </ComplianceAccessGate>
  );
}

export const Route = createFileRoute("/admin/compliance")({
  validateSearch: (q: Record<string, unknown>): { month?: string; section?: "challan" | "monthly" } => ({
    month: typeof q.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : undefined,
    section: q.section === "challan" || q.section === "monthly" ? q.section : undefined,
  }),
  component: CompliancePageGated,
  head: () => ({
    meta: [
      { title: "Compliance — Radiant Guard" },
      {
        name: "description",
        content:
          "Every exception across organizations, contracts, employees, attendance, uniform, vehicles, assets, payroll, invoice and the control center — scored, ranked and exportable.",
      },
      { property: "og:title", content: "Compliance Command Center" },
      {
        property: "og:description",
        content: "One governance surface for every red flag across the operation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

const DOMAIN_ICON: Record<DomainKey, React.ComponentType<{ className?: string }>> = {
  organizations: Building2,
  contracts: Files,
  employees: UserPlus,
  attendance: ClipboardList,
  uniform: Boxes,
  vehicles: Car,
  assets: Home,
  payroll: Wallet,
  invoice: CreditCard,
  control_center: SlidersHorizontal,
};

const SEVERITY_STYLE: Record<Severity, { chip: string; dot: string; label: string; ring: string }> =
  {
    critical: {
      chip: "bg-destructive/12 text-destructive ring-destructive/25",
      dot: "bg-destructive",
      label: "Critical",
      ring: "ring-destructive/25",
    },
    high: {
      chip: "bg-orange-500/12 text-orange-600 ring-orange-500/25 dark:text-orange-400",
      dot: "bg-orange-500",
      label: "High",
      ring: "ring-orange-500/25",
    },
    medium: {
      chip: "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-400",
      dot: "bg-amber-500",
      label: "Medium",
      ring: "ring-amber-500/25",
    },
    low: {
      chip: "bg-sky-500/12 text-sky-600 ring-sky-500/25 dark:text-sky-400",
      dot: "bg-sky-500",
      label: "Low",
      ring: "ring-sky-500/25",
    },
  };

/** Exceptions listed per module at first, and added by each "Show more". */
const LIST_STEP = 100;

function scoreVerdict(score: number) {
  return score >= 90 ? "Healthy" : score >= 75 ? "Watchlist" : score >= 55 ? "At risk" : "Critical";
}

function showRegister() {
  if (typeof document === "undefined") return;
  requestAnimationFrame(() =>
    document.getElementById("compliance-register")?.scrollIntoView({ behavior: "smooth", block: "start" }),
  );
}

function CompliancePage() {
  const foScope = useOperationalUnitScope();
  const now = new Date();
  // Challans are paid in the month after the wages, so the page opens on last month.
  const paying = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const asked = Route.useSearch();
  const [ym, setYm] = useSessionState("admin.compliance:month", `${paying.getFullYear()}-${String(paying.getMonth() + 1).padStart(2, "0")}`);
  const [section, setSection] = useSessionState<"challan" | "monthly" | "full" | "tools">("admin.compliance:section", "challan");
  // The dashboard card opens its own month and step.
  useEffect(() => {
    if (asked.month) setYm(asked.month);
    if (asked.section) setSection(asked.section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked.month, asked.section]);
  const [view, setView] = useSessionState<"month" | "client">("admin.compliance:view", "month");
  const [showExceptions, setShowExceptions] = useState(false);
  const [domain, setDomain] = useState<DomainKey | "all">("all");
  const [severity, setSeverity] = useState<Severity | "all">("all");
  const [q, setQ] = useState("");

  const {
    data: issues = [] as ComplianceIssue[],
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      "compliance-command-center",
      ym,
      foScope.isScoped,
      Array.from(foScope.unitIds).join(","),
    ],
    queryFn: () => fetchComplianceIssues(ym),
    staleTime: 60_000,
    enabled: showExceptions,
  });

  // A failed sweep has no result: never a perfect score.
  const noResult = isLoading || (!!error && issues.length === 0);
  /** Rows listed per module; the counts and the export always cover all of them. */
  const [listed, setListed] = useState<Partial<Record<DomainKey, number>>>({});

  const score = useMemo(() => complianceScore(issues), [issues]);

  const bySeverity = useMemo(() => {
    const map: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const i of issues) map[i.severity] += 1;
    return map;
  }, [issues]);

  const byDomain = useMemo(() => {
    const map = new Map<DomainKey, { total: number; sev: Record<Severity, number> }>();
    for (const key of Object.keys(DOMAIN_META) as DomainKey[]) {
      map.set(key, { total: 0, sev: { critical: 0, high: 0, medium: 0, low: 0 } });
    }
    for (const i of issues) {
      const bucket = map.get(i.domain)!;
      bucket.total += 1;
      bucket.sev[i.severity] += 1;
    }
    return map;
  }, [issues]);

  const deferredQ = useDeferredValue(q);
  const rows = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return issues.filter((i) => {
      if (domain !== "all" && i.domain !== domain) return false;
      if (severity !== "all" && i.severity !== severity) return false;
      if (!needle) return true;
      return matchesSearch(needle, [i.subject, i.check, i.detail]);
    });
  }, [issues, domain, severity, deferredQ]);

  const grouped = useMemo(() => {
    const map = new Map<DomainKey, ComplianceIssue[]>();
    for (const i of rows) {
      const list = map.get(i.domain) ?? [];
      list.push(i);
      map.set(i.domain, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [rows]);

  return (
    <div className="page-shell">
      <PageHeader
        icon={ShieldCheck}
        title="Compliance"
        description="Monthly challans, and one compliance file for each client."
        crumbs={[{ label: "Compliance" }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OldRecordsButton label="Old compliance sheets" kinds={["register_file", "challan", "tax_slab", "labour_fund_rule", "esic_code"]} />
            <MonthYearPicker value={ym} onChange={setYm} />
            {section === "tools" && showExceptions && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", isFetching && "animate-spin")} />{" "}
                Refresh
              </Button>
            )}
            {section === "tools" && showExceptions && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  downloadCsv(
                    "compliance-register",
                    rows.map((r) => ({
                      domain: DOMAIN_META[r.domain].label,
                      severity: r.severity,
                      check: r.check,
                      subject: r.subject,
                      detail: r.detail,
                      due: r.dueDate ?? "",
                    })),
                    [
                      { key: "domain", header: "Domain" },
                      { key: "severity", header: "Severity" },
                      { key: "check", header: "Check" },
                      { key: "subject", header: "Subject" },
                      { key: "detail", header: "Detail" },
                      { key: "due", header: "Due date" },
                    ],
                  )
                }
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> Export
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Compliance section" className="scrollbar-hide inline-flex max-w-full overflow-x-auto rounded-full bg-card p-1 ring-1 ring-border">
          {([["challan", "Monthly Challan"], ["monthly", "Monthly Compliances"], ["full", "Full Compliances"]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={section === k} onClick={() => setSection(k)}
              className={cn("shrink-0 rounded-full px-5 py-2 text-sm transition-colors", section === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {label}
            </button>
          ))}
        </div>
        <Button variant={section === "tools" ? "secondary" : "ghost"} size="sm" aria-pressed={section === "tools"} className="ml-auto" onClick={() => setSection(section === "tools" ? "challan" : "tools")}>
          <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" /> Checklist, registers and forms
        </Button>
      </div>

      {section === "challan" && <ComplianceChallans ym={ym} />}
      {section === "monthly" && <ComplianceMonthlyClients ym={ym} />}
      {section === "full" && (
        <div className="rounded-[var(--r-card)] bg-card px-6 py-16 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-brand-soft text-accent"><Files className="h-5 w-5" /></span>
          <p className="mt-3 text-[15px] font-medium text-foreground">Full Compliances is not set up yet</p>
          <p className="mt-1 text-[13px] text-muted-foreground">Its documents will be added here once they are decided.</p>
        </div>
      )}
      {section === "tools" && (
      <>
      {/* Two ways in: the whole month, or one client at a time (only clients with processed payroll). */}
      <div role="tablist" aria-label="Compliance view" className="mb-4 inline-flex rounded-full bg-card p-1 ring-1 ring-border">
        {([["month", "Month checklist"], ["client", "By client"]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
            className={cn("rounded-full px-4 py-1.5 text-sm transition-colors", view === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
            {label}
          </button>
        ))}
      </div>

      {view === "client" ? (
        <ComplianceClients ym={ym} />
      ) : (
        <>
          {/* 1. The month's statutory checklist: what to pay, by when, and the upload files. */}
          <ComplianceMonthGuide ym={ym} />

          {/* 2–3. Insurance registers beside the per-site monthly registers. */}
          <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2 [&>*]:!mb-0 [&>*]:min-w-0">
            <InsuranceHeadTiles ym={ym} scope="posted" stacked />
            <SiteRegistersLauncher ym={ym} />
          </div>

          {/* 4. Employee forms (EPF Form 11, PF Form 2, ESIC 37, registers) — one employee at a time. */}
          <ComplianceFormLibrary month={ym} />
        </>
      )}

      {/* 5. Not statutory: operational exceptions across modules, on demand. */}
      <div className="mb-3 mt-8 flex items-center gap-3">
        <h2 className="text-lg font-normal text-foreground">Operations health check</h2>
        <span className="rounded-full bg-secondary px-3 py-1 text-[11px] text-muted-foreground">Not statutory</span>
      </div>
      {/* Most important first: the compliance score (on demand) and where the exceptions sit. */}
      <div className="mb-4 space-y-3 sm:space-y-4">
      {!showExceptions && (
          <Button
            data-panel="true"
            variant="outline"
            onClick={() => setShowExceptions(true)}
            className="flex h-auto min-h-[88px] w-full items-center justify-start gap-4 whitespace-normal rounded-[var(--r-card)] border-transparent bg-card p-4 text-left transition-all hover:-translate-y-0.5 hover:border-border sm:p-6"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-warning/12 text-warning ring-1 ring-inset ring-warning/25">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-normal text-foreground">Run the health check</span>
              <span className="block text-[11px] text-muted-foreground">
                Optional. Looks for open problems in other modules (documents, vehicles, contracts, attendance). It does not affect PF, ESIC, PT or LWF.
              </span>
            </span>
            <span className="ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ring-border"><ArrowUpRight className="h-4 w-4" /></span>
          </Button>
        )}
        {showExceptions && (
          <>
          <section data-panel="true" className="page-hero p-4 sm:p-5 lg:p-6">
            <div className="relative grid grid-cols-1 items-center gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-6">
              <div className="flex min-w-0 flex-col items-center">
                <SlitDial
                  value={noResult ? 0 : score}
                  max={100}
                  label="Health score"
                  color={!noResult && score < 50 ? NEGATIVE : undefined}
                  className="max-w-[260px]"
                >
                  <div className="font-display text-[36px] font-medium leading-none tabular-nums text-foreground">
                    {noResult ? "—" : score}
                  </div>
                </SlitDial>
                <div className="mt-2.5 text-center">
                  <div className="text-[13px] font-medium text-foreground">Health score</div>
                  <div className="mt-0.5 text-[12px] text-muted-foreground">
                    {isLoading ? "Sweeping…" : noResult ? "Not checked" : scoreVerdict(score)}
                  </div>
                </div>
              </div>
              <div className="w-full min-w-0">
                <p className="text-[13px] text-muted-foreground">
                  {isLoading
                    ? "Sweeping every module for exceptions…"
                    : noResult
                      ? "The health check could not be completed. Press Refresh to try again."
                    : issues.length === 0
                      ? "No open exceptions anywhere. The operation is fully compliant."
                      : `${issues.length} open exceptions across ${
                          Array.from(byDomain.values()).filter((d) => d.total > 0).length
                        } modules. Clear criticals first — they block billing, legality or safety.`}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {SEVERITY_ORDER.map((s) => {
                    const style = SEVERITY_STYLE[s];
                    const active = severity === s;
                    return (
                      <Button
                        data-panel="true"
                        variant="outline"
                        aria-pressed={active}
                        key={s}
                        onClick={() => {
                          setSeverity(active ? "all" : s);
                          if (!active) showRegister();
                        }}
                        className={cn(
                          "h-auto min-h-[72px] w-full flex-col items-start justify-between gap-0 rounded-[var(--r-inner)] border-transparent px-3 py-2.5 text-left text-foreground transition-all",
                          active
                            ? "bg-white/[0.2] ring-2 ring-white/60 hover:bg-white/[0.24]"
                            : "bg-white/[0.09] ring-1 ring-inset ring-white/[0.08] hover:bg-white/[0.15]",
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} />
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {style.label}
                          </span>
                        </span>
                        <span className="mt-0.5 block font-display text-2xl font-medium whitespace-nowrap tabular-nums text-foreground">
                          {noResult ? "—" : bySeverity[s]}
                        </span>
                      </Button>
                    );
                  })}
                </div>
                {/* Signature: exceptions per module as stepped bars. */}
                {!isLoading && issues.length > 0 && (
                  <div className="mt-4">
                    <StepBars
                      series={(Object.keys(DOMAIN_META) as DomainKey[]).map((key) => ({
                        label: DOMAIN_META[key].label,
                        value: byDomain.get(key)?.total ?? 0,
                      }))}
                      className="mx-auto max-h-[96px]"
                    />
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Domain grid */}

          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
            {(Object.keys(DOMAIN_META) as DomainKey[]).map((key) => {
              const meta = DOMAIN_META[key];
              const stats = byDomain.get(key)!;
              const Icon = DOMAIN_ICON[key];
              const active = domain === key;
              const worst = SEVERITY_ORDER.find((s) => stats.sev[s] > 0);
              return (
                <Button
                  data-panel="true"
                  variant="outline"
                  aria-pressed={active}
                  key={key}
                  onClick={() => {
                    setDomain(active ? "all" : key);
                    if (!active) showRegister();
                  }}
                  className={cn(
                    "group relative flex h-auto w-full flex-col items-stretch gap-0 overflow-hidden rounded-[var(--r-card)] border p-3.5 text-left transition-all",
                    active
                      ? "border-accent/40 bg-accent/5 shadow-sm"
                      : "border-transparent bg-card hover:border-border",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={cn(
                        "grid h-8 w-8 place-items-center rounded-full ring-1 ring-inset",
                        worst
                          ? SEVERITY_STYLE[worst].chip
                          : "bg-emerald-500/10 text-emerald-600 ring-emerald-500/20",
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="font-display text-2xl font-medium leading-none whitespace-nowrap tabular-nums text-foreground">
                      {stats.total}
                    </span>
                  </div>
                  <p className="mt-2 truncate text-[12px] font-medium text-foreground">{meta.label}</p>
                  <div className="mt-2 flex h-2 gap-[2px] overflow-hidden rounded-full bg-secondary">
                    {stats.total === 0 ? (
                      <span className="stripes h-full w-full rounded-full bg-success" />
                    ) : (
                      SEVERITY_ORDER.map((s) =>
                        stats.sev[s] ? (
                          <span
                            key={s}
                            className={cn("stripes h-full rounded-full", SEVERITY_STYLE[s].dot)}
                            style={{ width: `${(stats.sev[s] / stats.total) * 100}%` }}
                          />
                        ) : null,
                      )
                    )}
                  </div>
                </Button>
              );
            })}
          </div>
          </>
        )}
      </div>


      {showExceptions && (
        <div id="compliance-register" className="scroll-mt-24">
          {/* Filters */}
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => {
                  setDomain("all");
                  setSeverity("all");
                }}
                className={cn(
                  "rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors",
                  domain === "all" && severity === "all"
                    ? "border-accent/30 bg-accent/10 text-accent"
                    : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                All exceptions
              </button>
              {domain !== "all" && (
                <span className="rounded-full border border-border/60 bg-card px-3 py-1 text-[11px] font-semibold">
                  {DOMAIN_META[domain].label}
                </span>
              )}
              {severity !== "all" && (
                <span
                  className={cn(
                    "rounded-full px-3 py-1 text-[11px] font-semibold ring-1 ring-inset",
                    SEVERITY_STYLE[severity].chip,
                  )}
                >
                  {SEVERITY_STYLE[severity].label}
                </span>
              )}
            </div>
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search employee, client, vehicle, contract…"
              className="h-9 w-full text-xs sm:w-72"
            />
          </div>

          {/* Issue register */}
          {isLoading ? (
            <div className="rounded-[var(--r-card)] bg-card p-10 text-center text-xs text-muted-foreground">
              Running compliance sweep across all modules…
            </div>
          ) : noResult ? (
            <div className="rounded-[22px] bg-card p-10 text-center text-xs text-muted-foreground">
              The health check could not be completed. Press Refresh to try again.
            </div>
          ) : rows.length === 0 ? (
            <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-10 text-center">
              <ShieldCheck className="mx-auto h-7 w-7 text-emerald-600" />
              <p className="mt-2 text-sm font-semibold">Nothing red here</p>
              <p className="mt-1 text-xs text-muted-foreground">
                No exceptions match the current filters.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {grouped.map(([key, list]) => {
                const Icon = DOMAIN_ICON[key];
                return (
                  <section
                    key={key}
                    className="overflow-hidden rounded-[var(--r-card)] bg-card"
                  >
                    <header className="flex items-center gap-2 border-b border-border/60 bg-background/40 px-3 py-2 sm:px-4">
                      <Icon className="h-4 w-4 text-muted-foreground" />
                      <h2 className="text-[13px] font-semibold">{DOMAIN_META[key].label}</h2>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">
                        {list.length}
                      </span>
                      <Link
                        to={DOMAIN_META[key].href}
                        className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
                      >
                        Open module <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    </header>
                    <ul className="divide-y divide-border/60">
                      {list.slice(0, listed[key] ?? LIST_STEP).map((i) => {
                        const style = SEVERITY_STYLE[i.severity];
                        return (
                          <li key={i.id} className="flex items-start gap-3 px-3 py-2.5 sm:px-4">
                            <span
                              className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", style.dot)}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <p className="truncate text-[13px] font-semibold">{i.subject}</p>
                                <span
                                  className={cn(
                                    "rounded-full px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ring-1 ring-inset",
                                    style.chip,
                                  )}
                                >
                                  {style.label}
                                </span>
                                <span className="text-[11px] font-medium text-muted-foreground">
                                  {i.check}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                                {i.detail}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              {i.dueDate ? (
                                <p className="text-[11px] font-semibold tabular-nums">
                                  {new Date(i.dueDate + "T00:00:00").toLocaleDateString("en-IN", {
                                    day: "2-digit",
                                    month: "short",
                                    year: "2-digit",
                                  })}
                                </p>
                              ) : null}
                              {i.href ? (
                                <Link
                                  to={i.href}
                                  className="text-[11px] font-semibold text-accent hover:underline"
                                >
                                  Fix
                                </Link>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    {list.length > (listed[key] ?? LIST_STEP) && (
                      <button
                        type="button"
                        className="w-full border-t border-border/60 px-4 py-2.5 text-[12px] font-semibold text-accent hover:bg-secondary/40"
                        onClick={() => setListed((v) => ({ ...v, [key]: (v[key] ?? LIST_STEP) + LIST_STEP }))}
                      >
                        Show more ({(list.length - (listed[key] ?? LIST_STEP)).toLocaleString("en-IN")} left)
                      </button>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {issues.length > 0 && (
            <p className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
              <AlertTriangle className="h-3 w-3" /> Score falls as exceptions accumulate, weighted
              by severity. Criticals cost 8× a low-severity item.
            </p>
          )}
        </div>
      )}
      </>
      )}
    </div>
  );
}
