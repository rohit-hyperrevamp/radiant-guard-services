import { WhyHint } from "@/components/WhyHint";
import { whyComplianceWaiting } from "@/lib/why";
import { todayIST } from "@/lib/contract-renewals";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, CheckCircle2, Download, FileText, HandCoins, HeartPulse, Landmark, Loader2, ReceiptText, ShieldCheck, type LucideIcon } from "lucide-react";
import { CardGeometry, RingDial } from "@/components/Gauge";
import { DotMatrix, PAGE, PAGE_SOFT, SlitRing } from "@/components/viz/Viz";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { complianceMonthQuery } from "@/lib/compliance-month";
import { complianceMoney, ledgerAmount, ledgerStage, statutoryHead } from "@/lib/statutory-heads";
import {
  buildEcrRows,
  buildEsicRows,
  ecrText,
  filingDueDate,
  roundEcrRows,
  type FilingHead,
  type FilingPerson,
  type FilingSnapshot,
} from "@/lib/compliance-filing";
import { useMonthBoard } from "@/components/ComplianceChallans";
import { downloadBytes, downloadCsv } from "@/lib/csv-export";
import { useCurrentPermissions } from "@/lib/rbac";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const HEADS: Array<{ key: FilingHead; title: string; short: string; long: string; icon: LucideIcon; what: string; to: string; search: (ym: string) => Record<string, string> }> = [
  { key: "epf", title: "Provident Fund (EPF)", short: "Provident Fund", long: "EPF · EPFO portal", icon: Landmark, what: "12% from the employee + employer share. Upload the ECR file on the EPFO portal, then pay the challan.", to: "/admin/compliance-ledger", search: (ym) => ({ ym, scope: "posted", head: "epf" }) },
  { key: "esic", title: "ESIC", short: "ESIC", long: "Employees' State Insurance", icon: HeartPulse, what: "0.75% from the employee + 3.25% employer, for people earning up to ₹21,000. Upload the monthly contribution file on the ESIC portal.", to: "/admin/compliance-insurance", search: (ym) => ({ ym, scope: "posted", head: "esic" }) },
  { key: "pt", title: "Professional Tax (PT)", short: "Professional Tax", long: "PT · state portal", icon: ReceiptText, what: "A fixed slab per person, by work state. Pay it on the state's PT portal.", to: "/admin/compliance-pt", search: (ym) => ({ ym, scope: "posted" }) },
  { key: "lwf", title: "Labour Welfare Fund (LWF)", short: "Labour Welfare", long: "LWF · June & December", icon: HandCoins, what: "Small employee + employer amount. Maharashtra: only June and December wages.", to: "/admin/compliance-lwf", search: (ym) => ({ ym, scope: "posted" }) },
  { key: "levy", title: "Guard Board Levy", short: "Guard Board Levy", long: "Security Guards Board", icon: ShieldCheck, what: "Security Guards Board levy for registered guards. Pay to the Board.", to: "/admin/compliance-ledger", search: (ym) => ({ ym, scope: "posted", head: "levy" }) },
];

type HeadTotals = { ee: number; er: number; people: number; pendingEe: number; pendingEr: number; pendingPeople: number };

function monthBounds(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` };
}
/** Dashboard card language (DashboardBento): rounded card, round arrow chip. */
const card = "relative overflow-hidden rounded-[var(--r-card)] bg-card p-4 sm:p-6";
function ArrowChip({ to, search, label }: { to: string; search?: Record<string, string>; label: string }) {
  return (
    <Link to={to} search={search as never} aria-label={label} title={label} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-card text-foreground ring-1 ring-border transition-transform hover:-translate-y-0.5">
      <ArrowUpRight className="h-4 w-4" />
    </Link>
  );
}
const fmtDate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Payroll windows ending in the month: how many are processed (only processed payroll posts amounts). */
function usePayrollReadiness(ym: string) {
  return useQuery({
    queryKey: ["compliance-payroll-readiness", ym],
    staleTime: 60_000,
    queryFn: async () => {
      if (!(await supabaseSessionReady())) throw new Error("Log in to Radiant first");
      const { from, to } = monthBounds(ym);
      const runs = await fetchAllPages<{ id: string; payroll_status: string | null }>((a, b) =>
        supabase.from("payroll_runs").select("id,payroll_status").gte("period_end", from).lte("period_end", to).order("id").range(a, b),
      );
      const processed = runs.filter((r) => ["processed", "completed"].includes(String(r.payroll_status ?? "").toLowerCase()));
      return { total: runs.length, processed: processed.length, processedIds: processed.map((r) => r.id) };
    },
  });
}

async function loadFilingData(runIds: string[]) {
  const snaps = await fetchInChunks<FilingSnapshot & { payroll_run_id: string }>(runIds, (ids, a, b) =>
    supabase
      .from("payroll_run_snapshots")
      .select("payroll_run_id,candidate_id,version,paid_days,ed_days,gross,deductions,employer_contributions")
      .in("payroll_run_id", ids)
      .order("id")
      .range(a, b),
  );
  const ids = [...new Set(snaps.map((s) => s.candidate_id))];
  const raw = await fetchInChunks<{ id: string; full_name: string | null; employee_code: string | null; date_of_birth: string | null; compliance: Record<string, unknown> | null }>(
    ids,
    (chunk, a, b) => supabase.from("candidates").select("id,full_name,employee_code,date_of_birth,compliance").in("id", chunk).order("id").range(a, b),
  );
  const people = new Map<string, FilingPerson>(
    raw.map((r) => [
      r.id,
      {
        id: r.id,
        full_name: r.full_name,
        employee_code: r.employee_code,
        uan: String(r.compliance?.uan ?? "") || null,
        esic_number: String(r.compliance?.esic_number ?? "") || null,
        dob: r.date_of_birth,
        epsOff: r.compliance?.eps_enabled === false,
      },
    ]),
  );
  return { snaps, people };
}

export function ComplianceMonthGuide({ ym }: { ym: string }) {
  const readiness = usePayrollReadiness(ym);
  // Same rule as Monthly Challan: the PF / ESIC upload files open when the whole month's payroll is processed.
  const board = useMonthBoard(ym);
  const shut = !board.data || !!board.data.closed;
  const ledger = useQuery({
    ...complianceMonthQuery(ym, "all"),
    select: ({ deds, contribs }) => {
      const t = Object.fromEntries(HEADS.map((h) => [h.key, { ee: 0, er: 0, people: 0, pendingEe: 0, pendingEr: 0, pendingPeople: 0 }])) as Record<FilingHead, HeadTotals>;
      const seen = new Map<string, Set<string>>();
      const add = (name: string | null, row: { candidate_id: string | null; status: string | null }, amount: number, side: "ee" | "er") => {
        const head = statutoryHead(name);
        if (!head || !(head in t)) return;
        const k = head as FilingHead;
        const posted = ledgerStage(row) === "posted";
        if (posted) t[k][side] += amount;
        else t[k][side === "ee" ? "pendingEe" : "pendingEr"] += amount;
        const key = `${k}:${posted ? "p" : "q"}`;
        const set = seen.get(key) ?? new Set<string>();
        if (row.candidate_id) set.add(row.candidate_id);
        seen.set(key, set);
      };
      for (const d of deds) add(d.deduction_name, d, ledgerAmount(d), "ee");
      for (const c of contribs) add(c.contribution_name, c, Number(c.amount ?? 0), "er");
      for (const h of HEADS) {
        t[h.key].people = seen.get(`${h.key}:p`)?.size ?? 0;
        t[h.key].pendingPeople = seen.get(`${h.key}:q`)?.size ?? 0;
      }
      return t;
    },
  });
  const { canExplicit } = useCurrentPermissions();
  const canIds = canExplicit("employees", "view_sensitive");
  const [busy, setBusy] = useState<FilingHead | null>(null);
  // EPFO takes no decimals in the ECR; payslips and totals stay exact (owner 27-Dec).
  const [wholeRupees, setWholeRupees] = useState(true);
  const monthLabel = new Date(ym + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const r = readiness.data;
  const allProcessed = !!r && r.total > 0 && r.processed === r.total;

  async function download(head: "epf" | "esic") {
    if (!r?.processedIds.length) return;
    setBusy(head);
    try {
      const { snaps, people } = await loadFilingData(r.processedIds);
      if (head === "epf") {
        const exact = buildEcrRows(ym, snaps, people);
        const rows = wholeRupees ? roundEcrRows(exact) : exact;
        const exactShare = new Map(exact.map((x) => [x.candidateId, x.eeShare]));
        const ok = rows.filter((x) => x.problems.length === 0);
        if (ok.length) downloadBytes(new TextEncoder().encode(ecrText(rows)), `ECR-${ym}.txt`, "text/plain");
        const bad = rows.length - ok.length;
        toast[bad ? "warning" : "success"](
          bad ? `ECR has ${ok.length} members. ${bad} left out (missing/wrong UAN) — see the check sheet.` : `ECR ready: ${ok.length} members.`,
        );
        downloadCsv(`ECR-check-${ym}`, rows.map((x) => ({ ...x, payslipShare: exactShare.get(x.candidateId) ?? "", problems: x.problems.join("; ") || "OK" })), [
          { key: "employeeCode", header: "Employee ID" },
          { key: "name", header: "Name" },
          { key: "uan", header: "UAN" },
          { key: "grossWages", header: "Gross wages" },
          { key: "epfWages", header: "EPF wages" },
          { key: "epsWages", header: "EPS wages" },
          { key: "edliWages", header: "EDLI wages" },
          { key: "eeShare", header: "EE share 12%" },
          { key: "epsShare", header: "EPS 8.33%" },
          { key: "erShare", header: "ER difference" },
          { key: "ncpDays", header: "NCP days" },
          { key: "payslipShare", header: "EE share on payslip (exact)" },
          { key: "problems", header: "Check" },
        ]);
      } else {
        const rows = buildEsicRows(snaps, people);
        downloadCsv(`ESIC-monthly-${ym}`, rows.map((x) => ({ ...x, reason: x.days === 0 ? "1" : "", last: "", problems: x.problems.join("; ") || "OK" })), [
          { key: "ipNumber", header: "IP Number" },
          { key: "name", header: "IP Name" },
          { key: "days", header: "No of Days for which wages paid/payable during the month" },
          { key: "wages", header: "Total Monthly Wages" },
          { key: "reason", header: "Reason Code for Zero workings days" },
          { key: "last", header: "Last Working Day" },
          { key: "eeShare", header: "EE share (check)" },
          { key: "erShare", header: "ER share (check)" },
          { key: "problems", header: "Check" },
        ]);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not build the file");
    } finally {
      setBusy(null);
    }
  }

  const totals = HEADS.reduce((s, h) => {
    const x = ledger.data?.[h.key];
    return { posted: s.posted + (x ? x.ee + x.er : 0), pending: s.pending + (x ? x.pendingEe + x.pendingEr : 0) };
  }, { posted: 0, pending: 0 });
  const people = Math.max(0, ...HEADS.map((h) => ledger.data?.[h.key]?.people ?? 0));
  const due = filingDueDate("epf", ym);
  const today = new Date(todayIST() + "T00:00:00");
  const daysLeft = due ? Math.round((new Date(due + "T00:00:00").getTime() - today.getTime()) / 86_400_000) : null;
  const pct = r && r.total ? Math.round((100 * r.processed) / r.total) : 0;
  const fileTitle = (head: "epf" | "esic") => (!canIds ? "Needs Employees › View hidden details (UAN / IP numbers)" : shut ? (board.data?.closed ?? "Reading the payroll status") : !r?.processed ? "Process payroll first" : head === "epf" ? "EPFO ECR upload file + check sheet" : "ESIC monthly contribution file");
  const steps: Array<{ title: string; state: string; done: boolean }> = [
    { title: "Process payroll", state: readiness.isLoading ? "Checking…" : !r?.total ? "No periods this month" : `${r.processed.toLocaleString("en-IN")} of ${r.total.toLocaleString("en-IN")} sites`, done: allProcessed },
    { title: "Check amounts", state: ledger.isLoading ? "—" : `${complianceMoney(totals.posted)} counted`, done: allProcessed && totals.posted > 0 },
    { title: "Pay the challans", state: due ? `By ${fmtDate(due)}` : "As per calendar", done: false },
    { title: "Keep the proof", state: "Challan / TRRN", done: false },
  ];

  return (
    <div className="mb-4 space-y-4" aria-label="Monthly compliance checklist">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Dues for the month + how much payroll is processed (amounts exist only after Process). */}
        <section className={cn(card, "flex min-h-[320px] flex-col lg:col-span-7")}>
          <CardGeometry className="-right-14 -top-14" />
          <div className="relative flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-normal text-foreground">Statutory dues</h2>
              <div className="display-num mt-2 text-[34px] leading-none text-foreground">
                {ledger.isLoading ? "—" : complianceMoney(totals.posted)}
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground">
                PF · ESIC · PT · LWF · Levy for {people.toLocaleString("en-IN")} people — employee + employer share
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-10 items-center rounded-full px-4 text-sm text-foreground ring-1 ring-border">{monthLabel}</span>
              <ArrowChip to="/admin/compliance-ledger" search={{ ym, scope: "posted" }} label="Open the statutory ledger" />
            </div>
          </div>
          {/* Per head: counted (processed payroll) vs still waiting on unprocessed payroll. */}
          <div className="relative mt-5 space-y-2" aria-label="Counted and waiting by head">
            {HEADS.map((h) => {
              const x = ledger.data?.[h.key];
              const counted = x ? x.ee + x.er : 0;
              const waiting = x ? x.pendingEe + x.pendingEr : 0;
              const scale = Math.max(1, ...HEADS.map((k) => { const y = ledger.data?.[k.key]; return y ? y.ee + y.er + y.pendingEe + y.pendingEr : 0; }));
              return (
                <div key={h.key} className="grid grid-cols-[112px_minmax(0,1fr)_auto] items-center gap-3 text-[12px]" title={`${h.title}: ${complianceMoney(counted)} counted · ${complianceMoney(waiting)} waiting`}>
                  <span className="truncate text-muted-foreground">{h.short}</span>
                  <span className="flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-secondary">
                    {counted > 0 && <span className="h-full rounded-full" style={{ width: `${(100 * counted) / scale}%`, background: PAGE }} />}
                    {waiting > 0 && <span className="stripes h-full rounded-full bg-warning" style={{ width: `${(100 * waiting) / scale}%` }} />}
                  </span>
                  <span className="w-[92px] text-right tabular-nums text-foreground">{ledger.isLoading ? "—" : complianceMoney(counted)}</span>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: PAGE }} />Counted (processed payroll)</span>
              <span className="inline-flex items-center gap-1.5"><span className="stripes h-2.5 w-2.5 rounded-full bg-warning" />Waiting on payroll</span>
            </div>
          </div>
          <div className="relative mt-auto space-y-3 pt-5">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[var(--r-inner)] bg-secondary/60 p-3 sm:grid-cols-[120px_minmax(0,1fr)_auto] sm:gap-4">
              <div className="min-w-0">
                <div className="text-sm text-foreground">Payroll processed</div>
                <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                  {r ? `${r.processed.toLocaleString("en-IN")} / ${r.total.toLocaleString("en-IN")} sites` : "—"}
                </div>
              </div>
              <DotMatrix
                cols={34}
                rows={2}
                className="order-last col-span-2 sm:order-none sm:col-span-1"
                series={[
                  { label: "Processed", value: r?.processed ?? 0, color: PAGE },
                  { label: "Not processed", value: Math.max(0, (r?.total ?? 0) - (r?.processed ?? 0)), color: `color-mix(in oklab, ${PAGE_SOFT} 85%, var(--foreground) 6%)` },
                ]}
              />
              <SlitRing value={r?.processed ?? 0} max={Math.max(1, r?.total ?? 0)} size={46} segments={24}>
                <span className="text-[11px] font-medium tabular-nums text-foreground">{pct}%</span>
              </SlitRing>
            </div>
            <p className={cn("flex items-start gap-2 text-[12px]", allProcessed ? "text-muted-foreground" : "text-foreground")}>
              {allProcessed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />}
              <span>
                {readiness.isLoading
                  ? "Checking payroll status…"
                  : readiness.isError
                    ? "Payroll status could not be loaded (needs Payroll view)."
                    : !r || r.total === 0
                      ? `No payroll periods end in ${monthLabel}.`
                      : allProcessed
                        ? "Every site's payroll is processed — these amounts are complete."
                        : totals.pending > 0
                          ? `${complianceMoney(totals.pending)} more is waiting on payroll that isn't processed yet. Process it in Payroll, or the challans will be short.`
                          : `Payroll of ${r.total - r.processed} ${r.total - r.processed === 1 ? "site is" : "sites are"} not processed yet, so the PF and ESIC are not counted here. Process it in Payroll, or the challans will be short.`}
              </span>
            </p>
          </div>
        </section>

        <div className="flex min-w-0 flex-col gap-4 lg:col-span-5">
          {/* Next challan: due date + the two upload files. */}
          <section className="page-hero flex min-h-[176px] flex-col justify-between p-4 sm:p-6">
            <CardGeometry tone="light" className="-right-12 -top-12 h-48 w-48" />
            <div className="relative flex items-start justify-between gap-3">
              <div className="text-[20px] leading-tight sm:text-[22px]">
                <span className="font-normal text-white/80">PF &amp; ESIC </span>
                <span className="font-medium">challans</span>
                <br />
                <span className="font-normal text-white/80">due </span>
                <span className="font-medium">{due ? fmtDate(due) : "—"}</span>
              </div>
              <RingDial
                value={daysLeft == null ? 0 : daysLeft < 0 ? 30 : Math.min(30, daysLeft)}
                max={30}
                tone={daysLeft != null && daysLeft < 0 ? "bad" : daysLeft != null && daysLeft <= 5 ? "warn" : "good"}
                size={68}
                thickness={8}
                track="rgb(255 255 255 / 0.14)"
                display={daysLeft == null ? "—" : daysLeft < 0 ? "Late" : `${daysLeft}d`}
                valueClassName="text-white text-[16px]"
                className="shrink-0"
              />
            </div>
            <div className="relative mt-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-white/80">
                {daysLeft == null ? "Wage month " + monthLabel : daysLeft < 0 ? `${Math.abs(daysLeft)} days overdue` : daysLeft === 0 ? "Due today" : `${daysLeft} days left`}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!canIds || !r?.processed || busy !== null || shut}
                  title={fileTitle("epf")}
                  onClick={() => void download("epf")}
                  className="inline-flex items-center gap-2 rounded-full bg-accent py-1.5 pl-4 pr-1.5 text-sm text-white disabled:opacity-50"
                >
                  ECR file
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-white/20">
                    {busy === "epf" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!canIds || !r?.processed || busy !== null || shut}
                  title={fileTitle("esic")}
                  onClick={() => void download("esic")}
                  className="inline-flex items-center gap-2 rounded-full bg-white py-1.5 pl-4 pr-1.5 text-sm text-neutral-900 disabled:opacity-50"
                >
                  ESIC file
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-neutral-900/10">
                    {busy === "esic" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  </span>
                </button>
              </div>
            </div>
            <label className="relative mt-3 flex cursor-pointer items-center justify-between gap-3 border-t border-white/20 pt-3 text-sm text-white">
              <span className="min-w-0">
                Whole rupees in the PF (ECR) file
                <span className="block text-xs text-white/80">
                  {wholeRupees ? "Rounded in this file only. Payslips stay exact." : "The file has paise. The EPFO portal may refuse it."}
                </span>
              </span>
              <Switch checked={wholeRupees} onCheckedChange={setWholeRupees} className="border-white/50 data-[state=unchecked]:bg-white/20 [&>span]:!bg-white" aria-label="Whole rupees in the PF (ECR) file" />
            </label>
          </section>

          {/* The month in four steps, each with its live state. */}
          <section className={cn(card, "flex-1")} aria-label="How to file this month">
            <h2 className="text-lg font-normal text-foreground">This month in 4 steps</h2>
            <ol className="mt-3 grid grid-cols-2 gap-2">
              {steps.map((s, i) => (
                <li key={s.title} className="flex min-w-0 items-start gap-2.5 rounded-[var(--r-inner)] bg-secondary/60 p-2.5">
                  <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-medium", s.done ? "bg-success text-white" : "bg-foreground text-background")}>
                    {s.done ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] text-foreground">{s.title}</span>
                    <span className="block truncate text-[11px] tabular-nums text-muted-foreground">{s.state}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>

      {/* One tile per head: what to pay, for whom, by when, and its register. */}
      <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-5 max-lg:min-[480px]:[&>*:last-child:nth-child(odd)]:col-span-2">
        {HEADS.map((h) => {
          const x = ledger.data?.[h.key];
          const hdue = filingDueDate(h.key, ym);
          const Icon = h.icon;
          return (
            <section key={h.key} className={cn(card, "flex min-h-[200px] flex-col !p-4 sm:!p-5")} title={h.what}>
              <div className="flex items-start justify-between gap-2">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ring-border">
                  <Icon className="h-4 w-4" />
                </span>
                <ArrowChip to={h.to} search={h.search(ym)} label={`Open the ${h.short} register`} />
              </div>
              <div className="mt-3 text-sm text-foreground">{h.short}</div>
              <div className="text-[11px] text-muted-foreground">{h.long}</div>
              <div className="display-num mt-auto pt-3 text-[24px] leading-none text-foreground">
                {ledger.isLoading ? "—" : complianceMoney((x?.ee ?? 0) + (x?.er ?? 0))}
              </div>
              <div className="mt-1.5 truncate text-[11px] tabular-nums text-muted-foreground" title={`EE ${complianceMoney(x?.ee ?? 0)} · ER ${complianceMoney(x?.er ?? 0)} · ${x?.people ?? 0} people`}>
                EE {complianceMoney(x?.ee ?? 0)} · ER {complianceMoney(x?.er ?? 0)} · {x?.people ?? 0} people
              </div>
              <div className="mt-3 flex min-h-[56px] flex-wrap content-start items-start gap-1.5">
                <span className="rounded-full bg-secondary px-2.5 py-1 text-[11px] text-foreground">
                  {h.key === "lwf" && !hdue ? "Not due this month" : hdue ? `Pay by ${fmtDate(hdue)}` : "State calendar"}
                </span>
                {x && x.pendingPeople > 0 && (
                  <span className="rounded-full bg-warning/15 px-2.5 py-1 text-[11px] text-warning">
                    {x.pendingEe + x.pendingEr < 0 ? "−" : "+"}{complianceMoney(Math.abs(x.pendingEe + x.pendingEr))} waiting<WhyHint why={whyComplianceWaiting(x.pendingPeople)} />
                  </span>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
